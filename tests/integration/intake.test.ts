/**
 * DEC-004 Option A against the LOCAL stack through the real driver (`pg`) and the real
 * per-environment login credential: identity, privilege boundaries, timeouts, concurrency.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { inspectIdentity, isRestrictedIdentity } from "@/lib/intake/db";

import { provisionLocalIntakeLogin } from "../../scripts/lib/intake-credential";
import { localSql } from "../../scripts/lib/local-supabase";

const sha = (s: string) => createHash("sha256").update(s).digest();
let gateway: Pool;
let rawLocation: string;

beforeAll(() => {
  const { url } = provisionLocalIntakeLogin();
  gateway = new Pool({ connectionString: url, max: 4, connectionTimeoutMillis: 5000 });
  rawLocation = `loc_${randomBytes(32).toString("base64url")}`;
  localSql(`insert into public.location_tokens (organization_id, building_id, space_id, token_hash)
    select s.organization_id, s.building_id, s.id, '\\x${sha(rawLocation).toString("hex")}'::bytea
    from public.spaces s join public.organizations o on o.id = s.organization_id
    where o.slug = 'alpha-properties' and s.name = 'Ground Restroom'`);
});
afterAll(async () => {
  await gateway.end();
});

const submit = (key: string, source: string, description: string) =>
  gateway.query(
    "select reference, replayed from intake.submit_report($1, $2, $3::uuid, $4, $5, $6)",
    [
      sha(rawLocation),
      sha(`trk_${randomBytes(32).toString("base64url")}`),
      key,
      sha(source),
      "other",
      description,
    ],
  );

describe("gateway identity (fail closed)", () => {
  it("the app's intake connection is the restricted role", async () => {
    const client = await gateway.connect();
    try {
      const report = await inspectIdentity(client);
      expect(report).toMatchObject({
        role: process.env.INTAKE_LOCAL_LOGIN ?? "intake_app_local",
        superuser: false,
        bypassRls: false,
        memberOf: ["intake_gateway"],
        canReadTickets: false,
      });
      expect(isRestrictedIdentity(report)).toBe(true);
    } finally {
      client.release();
    }
  });

  it("a privileged connection is rejected by the same check", async () => {
    const admin = new Pool({
      connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
      max: 1,
    });
    const client = await admin.connect();
    try {
      expect(isRestrictedIdentity(await inspectIdentity(client))).toBe(false);
    } finally {
      client.release();
      await admin.end();
    }
  });
});

describe("gateway boundaries", () => {
  it.each([
    ["set role postgres", "42501"],
    ["set role authenticated", "42501"],
    ["set role service_role", "42501"],
    ["select 1 from public.tickets", "42501"],
    ["select 1 from public.tracking_tokens", "42501"],
    ["select 1 from auth.users", "42501"],
    ["select intake.cleanup()", "42501"],
    ["select private.is_org_admin(gen_random_uuid())", "42501"],
    ["create table public.x (id int)", "42501"],
  ])("refuses: %s", async (sql, code) => {
    await expect(gateway.query(sql)).rejects.toMatchObject({ code });
  });

  it("runs with server-side timeouts", async () => {
    const { rows } = await gateway.query(
      "select current_setting('statement_timeout') as st, current_setting('idle_in_transaction_session_timeout') as it",
    );
    expect(rows[0]).toEqual({ st: "5s", it: "10s" });
    await expect(gateway.query("select pg_sleep(6)")).rejects.toMatchObject({ code: "57014" });
  });
});

describe("atomic rate limit and idempotency under concurrency", () => {
  it("15 concurrent submissions from one source at one location: exactly 10 accepted", async () => {
    const source = `src-${randomUUID()}`;
    const results = await Promise.allSettled(
      Array.from({ length: 15 }, (_, i) =>
        submit(randomUUID(), source, `Concurrent ${source} ${i}`),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const limited = results.filter(
      (r) => r.status === "rejected" && (r.reason as { code?: string }).code === "IN002",
    ).length;
    const codes = results.map((r) =>
      r.status === "rejected" ? (r.reason as { code?: string }).code : "ok",
    );
    expect(codes.filter((c) => c !== "ok" && c !== "IN002")).toEqual([]);
    expect({ ok, limited }).toEqual({ ok: 10, limited: 5 });
  });

  it("10 concurrent submissions with one idempotency key: one ticket", async () => {
    const key = randomUUID();
    const description = `Idempotent ${key}`;
    const results = await Promise.all(
      Array.from({ length: 10 }, () => submit(key, `src-${key}`, description)),
    );
    expect(new Set(results.map((r) => r.rows[0].reference)).size).toBe(1);
    expect(results.filter((r) => r.rows[0].replayed === false)).toHaveLength(1);
    expect(
      localSql<{ n: number }>(
        `select count(*)::int as n from public.tickets where description = '${description}'`,
      )[0]!.n,
    ).toBe(1);
  });
});
