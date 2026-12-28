/**
 * Lifecycle and notification delivery through real processes (GEN-009 §6–§12): guest actions
 * via the intake login, manager actions via the Data API, the notification worker via its own
 * restricted login, and Mailpit as the local mail catcher. Synthetic data only.
 */
import { createHash, randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Database } from "@/lib/supabase/database.types";
import {
  MailpitProvider,
  assertLoopbackUrl,
  isSyntheticAddress,
} from "@/lib/notifications/provider";

import { processDue as processOutbox } from "@/lib/notifications/process";

import { processDue } from "../../scripts/notify-worker";
import {
  provisionLocalIntakeLogin,
  provisionLocalNotifyLogin,
} from "../../scripts/lib/intake-credential";
import { localSql, readLocalStatus, sqlLiteral } from "../../scripts/lib/local-supabase";
import { deleteAccount, provisionStaff } from "../../scripts/lib/staff-core";

const MAILPIT = "http://127.0.0.1:54324";
const run = randomBytes(3).toString("hex");
const password = randomBytes(24).toString("base64url");
const status = readLocalStatus();
const org = `ntf-${run}`;
const email = (who: string) => `${who}.${run}@notify-integration.test`;
const ids: Record<string, string> = {};
let manager: SupabaseClient<Database>;
let intake: pg.Pool;
let worker: pg.Pool;
const mailpit = new MailpitProvider(MAILPIT, "notifications@example.test");

const REF = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A resolved ticket with a tracking capability; returns { id, token }. */
function resolvedTicket(withEmail = true) {
  const ref = `R-${Array.from(randomBytes(6), (b) => REF[b % 32]).join("")}`;
  const token = `trk_${randomBytes(32).toString("base64url")}`;
  const hash = createHash("sha256").update(token).digest("hex");
  const [t] = localSql<{
    id: string;
  }>(`insert into public.tickets (organization_id, building_id, space_id, category_id, reference, source, description, status, reporter_email, resolved_at)
    values ('${ids.org}', '${ids.b1}', '${ids.s1}', '${ids.cat}', '${ref}', 'staff', 'Synthetic fault', 'resolved', ${withEmail ? `'reporter.${run}@example.test'` : "null"}, now()) returning id`);
  localSql(
    `insert into public.tracking_tokens (organization_id, ticket_id, token_hash) values ('${ids.org}', '${t!.id}', '\\x${hash}'::bytea)`,
  );
  return { id: t!.id, ref, hash: Buffer.from(hash, "hex") };
}
const guestAction = async (
  hash: Buffer,
  action: string,
  expected: string,
  reason: string | null = null,
) =>
  (
    await intake.query<{ o: string }>("select intake.tracking_action($1, $2, $3, $4) as o", [
      hash,
      action,
      expected,
      reason,
    ])
  ).rows[0]!.o;

async function mailpitSearch(query: string) {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(query)}`);
  return ((await res.json()) as { messages: { Subject: string; To: { Address: string }[] }[] })
    .messages;
}

beforeAll(async () => {
  await provisionStaff(
    {
      email: email("admin"),
      org,
      role: "org_admin",
      bootstrapOrgName: "Notify Org (synthetic)",
      password,
    },
    status,
  );
  await provisionStaff(
    { email: email("manager"), org, role: "building_manager", password },
    status,
  );
  ids.org = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(org)}`,
  )[0]!.id;
  for (const r of localSql<{ key: string; id: string }>(`
    with b as (insert into public.buildings (organization_id, name) values ('${ids.org}', 'Notify B1') returning id),
         f as (insert into public.floors (organization_id, building_id, label) select '${ids.org}', id, 'L1' from b returning id, building_id),
         s as (insert into public.spaces (organization_id, building_id, floor_id, name, kind) select '${ids.org}', building_id, id, 'Notify Office', 'office' from f returning id),
         c as (insert into public.issue_categories (organization_id, key, label) values ('${ids.org}', 'ntf_hvac', 'Air conditioning') returning id)
    select 'b1' as key, id from b union all select 's1', id from s union all select 'cat', id from c`))
    ids[r.key] = r.id;
  localSql(`insert into public.building_assignments (organization_id, membership_id, building_id)
    select '${ids.org}', m.id, '${ids.b1}' from public.organization_memberships m join auth.users u on u.id = m.user_id
    where m.organization_id = '${ids.org}' and u.email = '${email("manager")}'`);
  manager = createClient<Database>(status.apiUrl, status.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await manager.auth.signInWithPassword({ email: email("manager"), password });
  if (error) throw new Error(error.message);
  intake = new pg.Pool({ connectionString: provisionLocalIntakeLogin().url, max: 4 });
  worker = new pg.Pool({ connectionString: provisionLocalNotifyLogin(), max: 4 });
  // Start each run with nothing else queued so delivery counts are exact.
  localSql(
    `update notify.outbox set status = 'skipped', processed_at = now() where status in ('queued', 'retry', 'sending')`,
  );
});

afterAll(async () => {
  await Promise.all([intake?.end(), worker?.end()]);
  await deleteAccount(email("manager"), status).catch(() => undefined);
});

describe("lifecycle races through real connections (GEN-009 §6–§8)", () => {
  it("guest confirmation racing a manager's rejection: exactly one outcome, consistently audited", async () => {
    for (let i = 0; i < 5; i++) {
      const t = resolvedTicket();
      const [guest, mgr] = await Promise.all([
        guestAction(t.hash, "confirm", "resolved"),
        manager.rpc("ticket_reject_resolution", {
          p_ticket_id: t.id,
          p_reason: "Photo shows a leak",
        }),
      ]);
      const [row] = localSql<{ status: string; closures: number; rejections: number }>(`
        select k.status::text as status,
               (select count(*)::int from public.ticket_events e where e.ticket_id = k.id and e.event_type = 'ticket.closed') as closures,
               (select count(*)::int from public.ticket_events e where e.ticket_id = k.id and e.event_type = 'ticket.resolution_rejected') as rejections
        from public.tickets k where k.id = '${t.id}'`);
      if (guest === "done") {
        expect(mgr.error?.code).toBe("TK001");
        expect(row).toMatchObject({ status: "closed", closures: 1, rejections: 0 });
      } else {
        expect(guest).toBe("stale");
        expect(mgr.error).toBeNull();
        expect(row).toMatchObject({ status: "reopened", closures: 0, rejections: 1 });
      }
    }
  });

  it("two simultaneous confirmations from the same link close the ticket once", async () => {
    const t = resolvedTicket();
    const outcomes = await Promise.all([
      guestAction(t.hash, "confirm", "resolved"),
      guestAction(t.hash, "confirm", "resolved"),
    ]);
    expect(outcomes.sort()).toEqual(["done", "stale"]);
    const [n] = localSql<{ n: number }>(
      `select count(*)::int as n from public.ticket_events where ticket_id = '${t.id}' and event_type = 'ticket.closed'`,
    );
    expect(n!.n).toBe(1);
  });

  it("management closure and a guest reopen request do not both apply to a resolved ticket", async () => {
    const t = resolvedTicket();
    const [mgr, guest] = await Promise.all([
      manager.rpc("ticket_close_reviewed", { p_ticket_id: t.id, p_reason: "Checked on site" }),
      guestAction(t.hash, "reject", "resolved", "Still broken"),
    ]);
    const [row] = localSql<{ status: string; closure: string | null }>(
      `select status::text as status, closure_type::text as closure from public.tickets where id = '${t.id}'`,
    );
    if (mgr.error) {
      expect(guest).toBe("done");
      expect(row).toMatchObject({ status: "reopened", closure: null });
    } else {
      expect(guest).toBe("stale");
      expect(row).toMatchObject({ status: "closed", closure: "management_reviewed" });
    }
  });
});

describe("notification delivery to the local mail catcher (GEN-009 §12)", () => {
  // Each delivery test starts from an empty queue (earlier tests legitimately queue manager
  // notifications), so the counts below refer only to the test's own ticket.
  beforeEach(() => {
    localSql(
      `update notify.outbox set status = 'skipped', processed_at = now() where status in ('queued', 'retry', 'sending')`,
    );
  });

  it("refuses non-loopback endpoints and non-synthetic recipients", () => {
    expect(() => assertLoopbackUrl("https://smtp.example.com")).toThrow();
    expect(() => assertLoopbackUrl("http://10.0.0.5:8025")).toThrow();
    expect(() => new MailpitProvider("http://mail.example.com", "x@example.test")).toThrow();
    expect(isSyntheticAddress("someone@gmail.com")).toBe(false);
    expect(isSyntheticAddress("tenant@company.co.ug")).toBe(false);
    expect(isSyntheticAddress("reporter@example.test")).toBe(true);
  });

  it("delivers queued notifications once each, with two workers running concurrently", async () => {
    const t = resolvedTicket();
    expect(
      (
        await manager.rpc("ticket_publish_update", {
          p_ticket_id: t.id,
          p_body: `Parts ordered ${run}`,
        })
      ).error,
    ).toBeNull();
    expect(
      (await manager.rpc("ticket_close_reviewed", { p_ticket_id: t.id, p_reason: "Checked" }))
        .error,
    ).toBeNull();
    const [a, b] = await Promise.all([processDue(worker, mailpit), processDue(worker, mailpit)]);
    expect(a.sent + b.sent).toBe(2); // public update + management closure, both to the reporter
    expect(a.claimed + b.claimed).toBe(2); // SKIP LOCKED: nothing claimed twice
    const messages = await mailpitSearch(`subject:${t.ref}`);
    expect(messages.map((m) => m.Subject).sort()).toEqual([
      `Report ${t.ref} has been closed`,
      `Update on your report ${t.ref}`,
    ]);
    expect(messages.every((m) => m.To[0]?.Address === `reporter.${run}@example.test`)).toBe(true);
    const [states] = localSql<{ sent: number }>(
      `select count(*) filter (where status = 'sent')::int as sent from notify.outbox where ticket_id = '${t.id}'`,
    );
    expect(states!.sent).toBe(2);
  });

  it("an occupant email never contains internal notes, reasons or staff names", async () => {
    const t = resolvedTicket();
    expect(
      (await manager.rpc("ticket_add_note", { p_ticket_id: t.id, p_body: `INTERNAL-${run}` }))
        .error,
    ).toBeNull();
    expect(
      (await manager.rpc("ticket_close_reviewed", { p_ticket_id: t.id, p_reason: `REASON-${run}` }))
        .error,
    ).toBeNull();
    await processDue(worker, mailpit);
    const [msg] = await mailpitSearch(`subject:${t.ref}`);
    const res = await fetch(`${MAILPIT}/api/v1/message/${(msg as unknown as { ID: string }).ID}`);
    const body = (await res.json()) as { Text: string };
    expect(body.Text).toContain(t.ref);
    expect(body.Text).not.toContain(`INTERNAL-${run}`);
    expect(body.Text).not.toContain(`REASON-${run}`);
    expect(body.Text).not.toMatch(/trk_[A-Za-z0-9_-]{43}/);
  });

  it("no occupant notification without an email; nothing is sent twice after completion", async () => {
    const t = resolvedTicket(false);
    expect(
      (await manager.rpc("ticket_publish_update", { p_ticket_id: t.id, p_body: "No contact" }))
        .error,
    ).toBeNull();
    const [n] = localSql<{ n: number }>(
      `select count(*)::int as n from notify.outbox where ticket_id = '${t.id}'`,
    );
    expect(n!.n).toBe(0);
    const again = await processDue(worker, mailpit);
    expect(again.claimed).toBe(0);
  });

  it("recovers a delivery interrupted by a stopped worker (expired lease)", async () => {
    const t = resolvedTicket();
    expect(
      (
        await manager.rpc("ticket_publish_update", {
          p_ticket_id: t.id,
          p_body: `Recovered ${run}`,
        })
      ).error,
    ).toBeNull();
    // Simulate a worker that claimed the row and stopped before delivering.
    await worker.query("select * from notify.claim(50, 10)");
    localSql(
      `update notify.outbox set locked_until = now() - interval '1 second' where ticket_id = '${t.id}'`,
    );
    const s = await processDue(worker, mailpit);
    expect(s.sent).toBe(1);
    const [row] = localSql<{ status: string; attempts: number }>(
      `select status, attempts from notify.outbox where ticket_id = '${t.id}'`,
    );
    expect(row).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("an unreachable provider leads to a bounded retry with a safe error, not a false 'sent'", async () => {
    const t = resolvedTicket();
    expect(
      (await manager.rpc("ticket_publish_update", { p_ticket_id: t.id, p_body: "Down" })).error,
    ).toBeNull();
    const down = new MailpitProvider("http://127.0.0.1:9", "notifications@example.test", 2_000);
    const s = await processDue(worker, down);
    expect(s.retry).toBe(1);
    const [row] = localSql<{
      status: string;
      attempts: number;
      last_error: string;
      due_later: boolean;
    }>(
      `select status, attempts, last_error, next_attempt_at > now() as due_later from notify.outbox where ticket_id = '${t.id}'`,
    );
    expect(row).toMatchObject({
      status: "retry",
      attempts: 1,
      last_error: "provider unreachable",
      due_later: true,
    });
    expect((await mailpitSearch(`subject:${t.ref}`)).length).toBe(0);
  });
});

/** READINESS-001 WP1: lease fencing and bounded retries through real, concurrent connections. */
describe("outbox fencing and bounded retries (WP1)", () => {
  const down = new MailpitProvider("http://127.0.0.1:9", "notifications@example.test", 2_000);
  /** A resolved ticket with one queued reporter notification; returns ticket and outbox row. */
  async function queued() {
    const t = resolvedTicket();
    const { error } = await manager.rpc("ticket_publish_update", {
      p_ticket_id: t.id,
      p_body: `Fencing ${run}`,
    });
    expect(error).toBeNull();
    const [row] = localSql<{ id: string }>(
      `select id from notify.outbox where ticket_id = '${t.id}' and status = 'queued'`,
    );
    return { ...t, outboxId: row!.id };
  }
  const outbox = (id: string) =>
    localSql<{ status: string; attempts: number; last_error: string | null }>(
      `select status, attempts, last_error from notify.outbox where id = '${id}'`,
    )[0]!;

  it("a worker whose lease was taken over can neither send nor record; the message goes out once", async () => {
    const n = await queued();
    // Worker A claims on its own connection, then stalls past its lease.
    const a = await worker.connect();
    try {
      const claimed = await a.query<{ id: string; attempts: number }>(
        "select * from notify.claim(50, 10)",
      );
      const mine = claimed.rows.find((r) => r.id === n.outboxId);
      expect(mine?.attempts).toBe(1);
      localSql(
        `update notify.outbox set locked_until = now() - interval '1 second' where id = '${n.outboxId}'`,
      );
      // Worker B takes over and delivers.
      const b = await processDue(worker, mailpit);
      expect(b.sent).toBe(1);
      // A wakes up: its token (1) is stale.
      expect((await a.query("select * from notify.render($1, 1)", [n.outboxId])).rows).toHaveLength(
        0,
      );
      expect(
        (
          await a.query<{ ok: boolean | null }>("select notify.mark_sent($1, 1) as ok", [
            n.outboxId,
          ])
        ).rows[0]!.ok,
      ).toBeNull();
      expect(
        (
          await a.query<{ s: string | null }>(
            "select notify.mark_failed($1, 1, 'late', false) as s",
            [n.outboxId],
          )
        ).rows[0]!.s,
      ).toBeNull();
    } finally {
      a.release();
    }
    expect(outbox(n.outboxId)).toMatchObject({ status: "sent", attempts: 2, last_error: null });
    expect(await mailpitSearch(`subject:${n.ref}`)).toHaveLength(1);
  });

  it("three concurrent workers deliver six notifications once each (no crash)", async () => {
    const rows = await Promise.all(Array.from({ length: 6 }, () => queued()));
    const results = await Promise.all([
      processDue(worker, mailpit),
      processDue(worker, mailpit),
      processDue(worker, mailpit),
    ]);
    expect(results.reduce((s, r) => s + r.claimed, 0)).toBe(6);
    expect(results.reduce((s, r) => s + r.sent, 0)).toBe(6);
    expect(results.reduce((s, r) => s + r.lost, 0)).toBe(0);
    for (const r of rows) {
      expect(outbox(r.outboxId)).toMatchObject({ status: "sent", attempts: 1 });
      expect(await mailpitSearch(`subject:${r.ref}`)).toHaveLength(1);
    }
  });

  it("a notification that crashes every worker stops after the maximum attempts and is shown as failed", async () => {
    const n = await queued();
    for (let i = 0; i < 9; i++) {
      await worker.query("select * from notify.claim(50, 10)"); // claim, then "crash"
      localSql(
        `update notify.outbox set locked_until = now() - interval '1 second' where id = '${n.outboxId}' and status = 'sending'`,
      );
    }
    expect(outbox(n.outboxId)).toMatchObject({
      status: "failed",
      attempts: 8, // max_attempts (READINESS-001 amendment)
      last_error: "delivery not confirmed: the lease expired on the final attempt",
    });
    const { data, error } = await manager.rpc("ticket_notifications", { p_ticket_id: n.id });
    expect(error).toBeNull();
    expect(data?.map((d) => d.status)).toContain("failed");
    const health = await worker.query<{ failed_total: number; due: number }>(
      "select * from notify.queue_health()",
    );
    expect(health.rows[0]!.failed_total).toBeGreaterThanOrEqual(1);
    expect(await mailpitSearch(`subject:${n.ref}`)).toHaveLength(0);
  });

  it("past its deadline a run claims nothing, so no attempt is consumed", async () => {
    const n = await queued();
    const s = await processOutbox(worker, mailpit, {
      deadline: Date.now() - 1,
      recipientAllowed: isSyntheticAddress,
    });
    expect(s).toMatchObject({ claimed: 0, stopped: "deadline" });
    expect(outbox(n.outboxId)).toMatchObject({ status: "queued", attempts: 0 });
    // A batch is sized to the time left: 2.5 message budgets left -> at most 2 claimed.
    const t0 = Date.now();
    const sized = await processOutbox(worker, mailpit, {
      deadline: t0 + 25_000,
      perMessageMs: 10_000,
      now: () => t0 + 1_000, // frozen clock: room for 2 per claim, repeated until drained
      recipientAllowed: isSyntheticAddress,
    });
    expect(sized.sent).toBeGreaterThanOrEqual(1);
    expect(outbox(n.outboxId).status).toBe("sent");
  });

  it("a provider outage stops the run and defers the rest of the batch with a truthful reason", async () => {
    const [a, b] = [await queued(), await queued()];
    const s = await processOutbox(worker, down, { recipientAllowed: isSyntheticAddress });
    expect(s).toMatchObject({ sent: 0, retry: 2, deferred: 2, stopped: "provider-unavailable" });
    const reasons = [outbox(a.outboxId), outbox(b.outboxId)].map((r) => r.last_error).sort();
    expect(reasons).toEqual([
      "deferred: provider unavailable during this run",
      "provider unreachable",
    ]);
    for (const r of [a, b]) {
      expect(outbox(r.outboxId)).toMatchObject({ status: "retry", attempts: 1 });
      // A provider-wide outage uses no delivery attempt (deferred, not failed).
      const [d] = localSql<{ used: number; deferrals: number }>(
        `select attempts - deferrals as used, deferrals from notify.outbox where id = '${r.outboxId}'`,
      );
      expect(d).toMatchObject({ used: 0, deferrals: 1 });
    }
  });
});
