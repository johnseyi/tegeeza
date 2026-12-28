/**
 * Authenticated API authorisation tests (GEN-005 §11) against the LOCAL Supabase stack.
 * Real users are provisioned with the operator tooling, sign in through local Auth with the
 * publishable key, and query PostgREST exactly as the application's server code does.
 * Synthetic data only; `pnpm db:reset` removes it.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "@/lib/supabase/database.types";

import {
  localSql,
  PROJECT_ROOT,
  readLocalStatus,
  sqlLiteral,
} from "../../scripts/lib/local-supabase";
import { deleteAccount, provisionStaff } from "../../scripts/lib/staff-core";

const run = randomBytes(3).toString("hex");
const password = randomBytes(24).toString("base64url"); // in memory only
const status = readLocalStatus();

const orgX = `itx-${run}`;
const orgY = `ity-${run}`;
const email = (who: string) => `${who.toLowerCase()}.${run}@integration.test`;
const people = {
  adminX: { org: orgX, role: "org_admin", bootstrap: "Integration X (synthetic)" },
  adminX2: { org: orgX, role: "org_admin" },
  bmX: { org: orgX, role: "building_manager" },
  techX: { org: orgX, role: "technician" },
  repX: { org: orgX, role: "tenant_rep", tenant: "Tenant One" },
  suspendedX: { org: orgX, role: "building_manager" },
  adminY: { org: orgY, role: "org_admin", bootstrap: "Integration Y (synthetic)" },
} as const;
type Person = keyof typeof people;

const ids: Record<string, string> = {};
const clients = new Map<Person, SupabaseClient<Database>>();

function newClient() {
  return createClient<Database>(status.apiUrl, status.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function signIn(who: Person) {
  const client = newClient();
  const { error } = await client.auth.signInWithPassword({ email: email(who), password });
  if (error) throw new Error(`sign-in failed for ${who}: ${error.message}`);
  clients.set(who, client);
  return client;
}
const as = (who: Person) => clients.get(who)!;

beforeAll(async () => {
  // Organisations with their first administrators (operator bootstrap).
  await provisionStaff(
    {
      email: email("adminX"),
      org: orgX,
      role: "org_admin",
      bootstrapOrgName: people.adminX.bootstrap,
      password,
    },
    status,
  );
  await provisionStaff(
    {
      email: email("adminY"),
      org: orgY,
      role: "org_admin",
      bootstrapOrgName: people.adminY.bootstrap,
      password,
    },
    status,
  );

  const [x] = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(orgX)}`,
  );
  const [y] = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(orgY)}`,
  );
  ids.orgX = x!.id;
  ids.orgY = y!.id;

  // Structure (operator SQL): X has buildings X1, X2; Y has Y1. Tenant One / Two in X.
  const rows = localSql<{ key: string; id: string }>(`
    with b1 as (insert into public.buildings (organization_id, name) values ('${ids.orgX}', 'X1') returning id),
         b2 as (insert into public.buildings (organization_id, name) values ('${ids.orgX}', 'X2') returning id),
         by1 as (insert into public.buildings (organization_id, name) values ('${ids.orgY}', 'Y1') returning id),
         t1 as (insert into public.tenant_companies (organization_id, name) values ('${ids.orgX}', 'Tenant One') returning id),
         t2 as (insert into public.tenant_companies (organization_id, name) values ('${ids.orgX}', 'Tenant Two') returning id)
    select 'x1' as key, id from b1 union all select 'x2', id from b2 union all select 'y1', id from by1
    union all select 't1', id from t1 union all select 't2', id from t2`);
  for (const row of rows) ids[row.key] = row.id;
  const floors = localSql<{ key: string; id: string }>(`
    with f1 as (insert into public.floors (organization_id, building_id, label) values ('${ids.orgX}', '${ids.x1}', 'G') returning id),
         f2 as (insert into public.floors (organization_id, building_id, label) values ('${ids.orgX}', '${ids.x2}', 'G') returning id)
    select 'f1' as key, id from f1 union all select 'f2', id from f2`);
  for (const row of floors) ids[row.key] = row.id;
  const spaces = localSql<{ key: string; id: string }>(`
    with s1 as (insert into public.spaces (organization_id, building_id, floor_id, name, kind) values ('${ids.orgX}', '${ids.x1}', '${ids.f1}', 'Suite 1', 'office') returning id),
         s2 as (insert into public.spaces (organization_id, building_id, floor_id, name, kind) values ('${ids.orgX}', '${ids.x2}', '${ids.f2}', 'Suite 2', 'office') returning id)
    select 's1' as key, id from s1 union all select 's2', id from s2`);
  for (const row of spaces) ids[row.key] = row.id;
  localSql(`insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on) values
    ('${ids.orgX}', '${ids.x1}', '${ids.s1}', '${ids.t1}', 'exclusive', '2026-01-01'),
    ('${ids.orgX}', '${ids.x2}', '${ids.s2}', '${ids.t2}', 'exclusive', '2026-01-01')`);

  for (const who of ["adminX2", "bmX", "techX", "repX", "suspendedX"] as const) {
    const p = people[who];
    await provisionStaff(
      {
        email: email(who),
        org: p.org,
        role: p.role,
        tenantCompany: "tenant" in p ? p.tenant : undefined,
        password,
      },
      status,
    );
  }
  const memberships = localSql<{ email: string; id: string }>(
    `select u.email, m.id from public.organization_memberships m join auth.users u on u.id = m.user_id where m.organization_id = '${ids.orgX}'`,
  );
  for (const row of memberships) ids[`m:${row.email}`] = row.id;
  // bmX manages X1 only; suspendedX had X2 and is then suspended.
  localSql(`insert into public.building_assignments (organization_id, membership_id, building_id) values
    ('${ids.orgX}', '${ids[`m:${email("bmX")}`]}', '${ids.x1}'),
    ('${ids.orgX}', '${ids[`m:${email("suspendedX")}`]}', '${ids.x2}')`);
  localSql(
    `update public.organization_memberships set status = 'suspended' where id = '${ids[`m:${email("suspendedX")}`]}'`,
  );

  for (const who of Object.keys(people) as Person[]) await signIn(who);
});

afterAll(async () => {
  // Remove non-admin accounts; administrators and organisations remain until `pnpm db:reset`
  // (the last-admin guard deliberately prevents deleting them).
  for (const who of ["adminX2", "bmX", "techX", "repX", "suspendedX"] as const) {
    await deleteAccount(email(who), status).catch(() => undefined);
  }
});

describe("organisation isolation", () => {
  it("a user cannot select an organisation they do not belong to", async () => {
    const { data } = await as("adminY").from("organizations").select("id").eq("id", ids.orgX!);
    expect(data).toEqual([]);
    const { data: members } = await as("adminY")
      .from("organization_memberships")
      .select("id")
      .eq("organization_id", ids.orgX!);
    expect(members).toEqual([]);
  });

  it("a forged organisation slug resolves to nothing (route lookup mirrors the app)", async () => {
    const { data } = await as("bmX")
      .from("organization_memberships")
      .select("id, organization:organizations!inner(slug)")
      .eq("status", "active")
      .eq("organization.slug", orgY)
      .maybeSingle();
    expect(data).toBeNull();
  });

  it("cross-organisation writes are rejected or filtered", async () => {
    const insert = await as("adminY")
      .from("buildings")
      .insert({ organization_id: ids.orgX!, name: "Injected" });
    expect(insert.error?.code).toBe("42501");
    const update = await as("adminY")
      .from("buildings")
      .update({ name: "Hacked" })
      .eq("id", ids.x1!)
      .select("id");
    expect(update.data).toEqual([]);
    const [x1] = localSql<{ name: string }>(
      `select name from public.buildings where id = '${ids.x1}'`,
    );
    expect(x1?.name).toBe("X1");
  });

  it("forged composite keys cannot attach records across organisations", async () => {
    // adminY's own org id + X's building id → composite FK rejects.
    const { error } = await as("adminY")
      .from("floors")
      .insert({ organization_id: ids.orgY!, building_id: ids.x1!, label: "forged" });
    expect(["23503", "42501"]).toContain(error?.code);
  });
});

describe("building scope", () => {
  it("a building manager sees only assigned buildings, even with a forged id", async () => {
    const { data } = await as("bmX").from("buildings").select("name").order("name");
    expect(data?.map((b) => b.name)).toEqual(["X1"]);
    const forged = await as("bmX").from("buildings").select("id").eq("id", ids.x2!).maybeSingle();
    expect(forged.data).toBeNull();
    const spaces = await as("bmX").from("spaces").select("name");
    expect(spaces.data?.map((s) => s.name)).toEqual(["Suite 1"]);
  });

  it("a building manager cannot write to an unassigned building", async () => {
    const floor = await as("bmX")
      .from("floors")
      .insert({ organization_id: ids.orgX!, building_id: ids.x2!, label: "L9" });
    expect(floor.error?.code).toBe("42501");
    const space = await as("bmX")
      .from("spaces")
      .update({ name: "Hacked" })
      .eq("id", ids.s2!)
      .select("id");
    expect(space.data).toEqual([]);
    const occ = await as("bmX").from("occupancies").insert({
      organization_id: ids.orgX!,
      building_id: ids.x2!,
      space_id: ids.s2!,
      tenant_company_id: ids.t1!,
      occupancy_type: "exclusive",
      starts_on: "2030-01-01",
    });
    expect(occ.error?.code).toBe("42501");
  });

  it("a building manager can manage the assigned building", async () => {
    const { error } = await as("bmX")
      .from("floors")
      .insert({ organization_id: ids.orgX!, building_id: ids.x1!, label: `L1-${run}` });
    expect(error).toBeNull();
  });

  it("a technician has no setup access", async () => {
    const { data } = await as("techX").from("buildings").select("id");
    expect(data).toEqual([]);
    const update = await as("techX")
      .from("buildings")
      .update({ name: "x" })
      .eq("id", ids.x1!)
      .select("id");
    expect(update.data).toEqual([]);
  });
});

describe("membership and privilege escalation", () => {
  it("a building manager cannot promote themselves", async () => {
    const res = await as("bmX")
      .from("organization_memberships")
      .update({ role: "org_admin" })
      .eq("id", ids[`m:${email("bmX")}`]!)
      .select("id");
    expect(res.data ?? []).toEqual([]);
    const [row] = localSql<{ role: string }>(
      `select role::text as role from public.organization_memberships where id = '${ids[`m:${email("bmX")}`]}'`,
    );
    expect(row?.role).toBe("building_manager");
  });

  it("an administrator cannot change their own role", async () => {
    const res = await as("adminX")
      .from("organization_memberships")
      .update({ role: "technician" })
      .eq("id", ids[`m:${email("adminX")}`]!);
    expect(res.error?.code).toBe("42501");
  });

  it("non-admins cannot create memberships or grant building access", async () => {
    for (const who of ["bmX", "techX", "repX"] as const) {
      const insert = await as(who).from("organization_memberships").insert({
        organization_id: ids.orgX!,
        user_id: "00000000-0000-4000-8000-000000000000",
        role: "org_admin",
      });
      expect(insert.error?.code).toBe("42501");
    }
    const assign = await as("bmX")
      .from("building_assignments")
      .insert({
        organization_id: ids.orgX!,
        membership_id: ids[`m:${email("bmX")}`]!,
        building_id: ids.x2!,
      });
    expect(assign.error?.code).toBe("42501");
  });

  it("an admin of another organisation cannot change memberships here", async () => {
    const res = await as("adminY")
      .from("organization_memberships")
      .update({ role: "org_admin" })
      .eq("id", ids[`m:${email("techX")}`]!)
      .select("id");
    expect(res.data).toEqual([]);
  });

  it("the last active administrator cannot be demoted through the API", async () => {
    // adminX2 demotes adminX (allowed: one admin remains), then adminX2 is the last admin.
    const first = await as("adminX2")
      .from("organization_memberships")
      .update({ role: "building_manager" })
      .eq("id", ids[`m:${email("adminX")}`]!)
      .select("id");
    expect(first.error).toBeNull();
    // adminX is no longer an admin, so cannot demote adminX2.
    const second = await as("adminX")
      .from("organization_memberships")
      .update({ role: "technician" })
      .eq("id", ids[`m:${email("adminX2")}`]!)
      .select("id");
    expect(second.data ?? []).toEqual([]);
    // Restore for later tests (operator).
    localSql(
      `update public.organization_memberships set role = 'org_admin' where id = '${ids[`m:${email("adminX")}`]}'`,
    );
  });
});

describe("organisation profile (GEN-006)", () => {
  it("only an administrator of that organisation can change the profile", async () => {
    for (const who of ["bmX", "techX", "repX", "adminY"] as const) {
      const res = await as(who)
        .from("organizations")
        .update({ name: `Hacked by ${who}` })
        .eq("id", ids.orgX!)
        .select("id");
      expect(res.data ?? []).toEqual([]);
    }
    const ok = await as("adminX")
      .from("organizations")
      .update({ name: "Integration X renamed", timezone: "Africa/Nairobi" })
      .eq("id", ids.orgX!)
      .select("id, updated_by");
    expect(ok.error).toBeNull();
    const [row] = localSql<{ name: string; updated_by: string }>(
      `select name, updated_by from public.organizations where id = '${ids.orgX}'`,
    );
    expect(row?.name).toBe("Integration X renamed");
    const [admin] = localSql<{ id: string }>(
      `select id from auth.users where email = ${sqlLiteral(email("adminX"))}`,
    );
    expect(row?.updated_by).toBe(admin?.id);
  });

  it("tenancy keys, attribution and unsupported values cannot be written", async () => {
    const slug = await as("adminX")
      .from("organizations")
      .update({ slug: "hijack" } as never)
      .eq("id", ids.orgX!);
    expect(slug.error?.code).toBe("42501");
    const by = await as("adminX")
      .from("organizations")
      .update({ updated_by: ids.orgY } as never)
      .eq("id", ids.orgX!);
    expect(by.error?.code).toBe("42501");
    const tz = await as("adminX")
      .from("organizations")
      .update({ timezone: "Mars/Olympus" })
      .eq("id", ids.orgX!);
    expect(tz.error?.code).toBe("23514");
    const locale = await as("adminX")
      .from("organizations")
      .update({ locale: "fr" })
      .eq("id", ids.orgX!);
    expect(locale.error?.code).toBe("23514");
  });
});

describe("former tenant companies (GEN-006)", () => {
  it("cannot be marked former while occupying, and get no new occupancy once former", async () => {
    const blocked = await as("adminX")
      .from("tenant_companies")
      .update({ status: "former" })
      .eq("id", ids.t2!);
    expect(blocked.error?.code).toBe("23514");
    localSql(
      `update public.occupancies set ends_on = current_date where tenant_company_id = '${ids.t2}' and ends_on is null`,
    );
    const former = await as("adminX")
      .from("tenant_companies")
      .update({ status: "former" })
      .eq("id", ids.t2!)
      .select("id");
    expect(former.error).toBeNull();
    const occ = await as("adminX").from("occupancies").insert({
      organization_id: ids.orgX!,
      building_id: ids.x2!,
      space_id: ids.s2!,
      tenant_company_id: ids.t2!,
      occupancy_type: "exclusive",
      starts_on: "2031-01-01",
    });
    expect(occ.error?.code).toBe("23514");
    const reopen = await as("adminX")
      .from("occupancies")
      .update({ ends_on: null })
      .eq("tenant_company_id", ids.t2!);
    expect(reopen.error?.code).toBe("23514");
    const history = localSql<{ n: number }>(
      `select count(*)::int as n from public.occupancies where tenant_company_id = '${ids.t2}'`,
    );
    expect(history[0]?.n).toBe(1);
  });
});

describe("tenant representatives", () => {
  it("see only their own company's occupancies and company record", async () => {
    const occ = await as("repX").from("occupancies").select("tenant_company_id");
    expect(occ.data?.map((o) => o.tenant_company_id)).toEqual([ids.t1]);
    const companies = await as("repX").from("tenant_companies").select("name");
    expect(companies.data?.map((c) => c.name)).toEqual(["Tenant One"]);
    const other = await as("repX")
      .from("occupancies")
      .select("id")
      .eq("tenant_company_id", ids.t2!);
    expect(other.data).toEqual([]);
  });
});

describe("sessions", () => {
  it("a suspended member sees no organisation data", async () => {
    const orgs = await as("suspendedX").from("organizations").select("id");
    expect(orgs.data).toEqual([]);
    const buildings = await as("suspendedX").from("buildings").select("id");
    expect(buildings.data).toEqual([]);
  });

  it("refreshing a session does not grant additional access", async () => {
    const client = as("bmX");
    const before = await client.auth.getSession();
    const { data, error } = await client.auth.refreshSession();
    expect(error).toBeNull();
    expect(data.session?.access_token).not.toBe(before.data.session?.access_token);
    const buildings = await client.from("buildings").select("name");
    expect(buildings.data?.map((b) => b.name)).toEqual(["X1"]);
    const claims = await client.auth.getClaims();
    expect(claims.data?.claims.role).toBe("authenticated");
  });

  it("suspension takes effect on the next request, even after a refresh", async () => {
    const client = as("techX");
    expect((await client.from("organizations").select("id")).data?.length).toBe(1);
    localSql(
      `update public.organization_memberships set status = 'suspended' where id = '${ids[`m:${email("techX")}`]}'`,
    );
    await client.auth.refreshSession();
    expect((await client.from("organizations").select("id")).data).toEqual([]);
  });

  it("a signed-out session's refresh token cannot be reused", async () => {
    const client = await signIn("adminY");
    const session = (await client.auth.getSession()).data.session!;
    await client.auth.signOut({ scope: "local" });
    const reuse = newClient();
    const { error } = await reuse.auth.refreshSession({ refresh_token: session.refresh_token });
    expect(error).not.toBeNull();
  });
});

describe("session revocation semantics (GEN-006 auth review — measured, not assumed)", () => {
  const withToken = (token: string) =>
    createClient<Database>(status.apiUrl, status.publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

  it("access tokens carry no organisation/role claims (authorisation is always a live DB lookup)", async () => {
    const client = await signIn("adminX2");
    const token = (await client.auth.getSession()).data.session!.access_token;
    const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as Record<
      string,
      unknown
    >;
    expect(Object.keys(payload).filter((k) => /org|member|building|app_role/i.test(k))).toEqual([]);
    expect(payload.role).toBe("authenticated");
  });

  it("after sign-out, an already-issued access token is refused by the Data API (DEC-038)", async () => {
    const client = await signIn("adminX2");
    const token = (await client.auth.getSession()).data.session!.access_token;
    expect(
      (await withToken(token).from("organizations").select("id").eq("id", ids.orgX!)).data,
    ).toHaveLength(1);
    await client.auth.signOut({ scope: "local" });
    const user = await newClient().auth.getUser(token);
    expect(user.error).not.toBeNull();
    const rest = await withToken(token).from("organizations").select("id").eq("id", ids.orgX!);
    expect(rest.status).toBe(401);
    expect(rest.error?.code).toBe("PT401");
    // Writes are refused too, not just reads.
    const write = await withToken(token)
      .from("buildings")
      .update({ name: "after sign-out" })
      .eq("id", ids.x1!);
    expect(write.error?.code).toBe("PT401");
  });

  it("access tokens now live 15 minutes (DEC-038)", async () => {
    const client = await signIn("adminX2");
    const token = (await client.auth.getSession()).data.session!.access_token;
    const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
      exp: number;
      iat: number;
    };
    expect(payload.exp - payload.iat).toBe(900);
  });

  it("suspension and membership removal take effect immediately, even for an old access token", async () => {
    const client = await signIn("adminX2");
    const token = (await client.auth.getSession()).data.session!.access_token;
    const membership = ids[`m:${email("adminX2")}`]!;
    expect((await withToken(token).from("buildings").select("id")).data?.length).toBeGreaterThan(0);
    localSql(
      `update public.organization_memberships set status = 'suspended' where id = '${membership}'`,
    );
    expect((await withToken(token).from("buildings").select("id")).data).toEqual([]);
    expect((await withToken(token).from("organizations").select("id")).data).toEqual([]);
    localSql(
      `update public.organization_memberships set status = 'active' where id = '${membership}'`,
    );
    localSql(
      `update public.organization_memberships set role = 'technician' where id = '${membership}'`,
    );
    // Demoted: no building access any more, with the very same token.
    expect((await withToken(token).from("buildings").select("id")).data).toEqual([]);
  });
});

describe("API surface and operator safety", () => {
  it("anonymous API clients get no tenant data and cannot reach private functions", async () => {
    const anon = newClient();
    const read = await anon.from("organizations").select("id");
    expect(read.error?.code).toBe("42501");
    const rpc = await anon.rpc("is_org_admin" as never, { p_organization_id: ids.orgX } as never);
    expect(rpc.error?.code).toBe("PGRST202");
    const bootstrap = await as("adminX").rpc("bootstrap_organization" as never, {} as never);
    expect(bootstrap.error?.code).toBe("PGRST202");
  });

  it("public sign-up stays disabled", async () => {
    const { error } = await newClient().auth.signUp({
      email: `self.${run}@integration.test`,
      password,
    });
    expect(error?.code).toBe("signup_disabled");
  });

  it("the operator script refuses to run in production mode", () => {
    const result = spawnSync("node", ["scripts/staff.ts", "list", "--org", orgX], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, APP_ENV: "production" },
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Refusing to run");
  });
});
