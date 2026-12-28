/**
 * M3 maintenance operations through the real Data API (GEN-008 §10, §11, §17): concurrent
 * assignment and status changes from separate signed-in sessions, eligibility races, revoked
 * sessions, contact protection and organisation isolation. pgTAP covers the single-session
 * rules; this file covers what only real concurrent connections can show.
 * Synthetic data only; `pnpm db:reset` removes it.
 */
import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "@/lib/supabase/database.types";

import { localSql, readLocalStatus, sqlLiteral } from "../../scripts/lib/local-supabase";
import { deleteAccount, provisionStaff } from "../../scripts/lib/staff-core";

const run = randomBytes(3).toString("hex");
const password = randomBytes(24).toString("base64url"); // in memory only
const status = readLocalStatus();
const orgA = `opa-${run}`;
const orgB = `opb-${run}`;
const email = (who: string) => `${who.toLowerCase()}.${run}@ops-integration.test`;

const people = {
  adminA: { org: orgA, role: "org_admin", bootstrap: "Ops A (synthetic)" },
  bmA: { org: orgA, role: "building_manager" },
  bmA2: { org: orgA, role: "building_manager" },
  techA: { org: orgA, role: "technician" },
  techB: { org: orgA, role: "technician" },
  adminB: { org: orgB, role: "org_admin", bootstrap: "Ops B (synthetic)" },
} as const;
type Person = keyof typeof people;

const ids: Record<string, string> = {};
const clients = new Map<Person, SupabaseClient<Database>>();
const newClient = () =>
  createClient<Database>(status.apiUrl, status.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
async function signIn(who: Person) {
  const client = newClient();
  const { error } = await client.auth.signInWithPassword({ email: email(who), password });
  if (error) throw new Error(`sign-in failed for ${who}: ${error.message}`);
  clients.set(who, client);
  return client;
}
const as = (who: Person) => clients.get(who)!;

const REF_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function newTicket(): string {
  const ref = `R-${Array.from(randomBytes(6), (b) => REF_ALPHABET[b % 32]).join("")}`;
  const [row] = localSql<{ id: string }>(`
    insert into public.tickets (organization_id, building_id, space_id, category_id, reference, source, description,
                                reporter_email)
    values ('${ids.orgA}', '${ids.a1}', '${ids.s1}', '${ids.cat}', '${ref}', 'staff', 'Synthetic AC fault',
            'reporter@example.test')
    returning id`);
  return row!.id;
}
const activeAssignments = (ticket: string) =>
  Number(
    localSql<{ n: number }>(
      `select count(*)::int as n from public.ticket_assignments where ticket_id = '${ticket}' and ended_at is null`,
    )[0]!.n,
  );
const statusOf = (ticket: string) =>
  localSql<{ status: string }>(`select status from public.tickets where id = '${ticket}'`)[0]!
    .status;

beforeAll(async () => {
  for (const who of ["adminA", "adminB"] as const) {
    await provisionStaff(
      {
        email: email(who),
        org: people[who].org,
        role: "org_admin",
        bootstrapOrgName: people[who].bootstrap,
        password,
      },
      status,
    );
  }
  for (const who of ["bmA", "bmA2", "techA", "techB"] as const) {
    await provisionStaff(
      { email: email(who), org: orgA, role: people[who].role, password },
      status,
    );
  }
  ids.orgA = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(orgA)}`,
  )[0]!.id;
  ids.orgB = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(orgB)}`,
  )[0]!.id;
  const structure = localSql<{ key: string; id: string }>(`
    with b as (insert into public.buildings (organization_id, name) values ('${ids.orgA}', 'Ops A1') returning id),
         f as (insert into public.floors (organization_id, building_id, label) select '${ids.orgA}', id, 'L1' from b returning id, building_id),
         s as (insert into public.spaces (organization_id, building_id, floor_id, name, kind) select '${ids.orgA}', building_id, id, 'Ops Office', 'office' from f returning id),
         c as (insert into public.issue_categories (organization_id, key, label) values ('${ids.orgA}', 'ops_hvac', 'Air conditioning') returning id)
    select 'a1' as key, id from b union all select 's1', id from s union all select 'cat', id from c`);
  for (const r of structure) ids[r.key] = r.id;
  const memberships = localSql<{ email: string; id: string }>(
    `select u.email, m.id from public.organization_memberships m join auth.users u on u.id = m.user_id where m.organization_id = '${ids.orgA}'`,
  );
  for (const r of memberships) ids[`m:${r.email}`] = r.id;
  localSql(`insert into public.building_assignments (organization_id, membership_id, building_id) values
    ('${ids.orgA}', '${ids[`m:${email("bmA")}`]}', '${ids.a1}'),
    ('${ids.orgA}', '${ids[`m:${email("bmA2")}`]}', '${ids.a1}')`);
  const personnel = localSql<{ key: string; id: string }>(`
    with p1 as (insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name)
                values ('${ids.orgA}', 'staff', '${ids[`m:${email("techA")}`]}', 'Ops Tech A') returning id),
         p2 as (insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name)
                values ('${ids.orgA}', 'staff', '${ids[`m:${email("techB")}`]}', 'Ops Tech B') returning id)
    select 'pA' as key, id from p1 union all select 'pB', id from p2`);
  for (const r of personnel) ids[r.key] = r.id;
  localSql(`insert into public.personnel_building_scopes (organization_id, personnel_id, building_id) values
    ('${ids.orgA}', '${ids.pA}', '${ids.a1}'), ('${ids.orgA}', '${ids.pB}', '${ids.a1}')`);
  for (const who of Object.keys(people) as Person[]) await signIn(who);
});

afterAll(async () => {
  for (const who of ["bmA", "bmA2", "techA", "techB"] as const) {
    await deleteAccount(email(who), status).catch(() => undefined);
  }
});

describe("concurrent assignment (GEN-008 §10)", () => {
  it("two managers assigning the same unassigned ticket at once: exactly one wins, the other is told it's stale", async () => {
    for (let i = 0; i < 5; i++) {
      const ticket = newTicket();
      const [a, b] = await Promise.all([
        as("bmA").rpc("ticket_assign", { p_ticket_id: ticket, p_personnel_id: ids.pA! }),
        as("bmA2").rpc("ticket_assign", { p_ticket_id: ticket, p_personnel_id: ids.pB! }),
      ]);
      const errors = [a.error?.code, b.error?.code].filter(Boolean);
      expect(errors).toEqual(["TK004"]);
      expect(activeAssignments(ticket)).toBe(1);
      expect(statusOf(ticket)).toBe("assigned");
    }
  });

  it("assignment racing a deactivation never leaves work with an inactive person", async () => {
    for (let i = 0; i < 5; i++) {
      const ticket = newTicket();
      localSql(`update public.maintenance_personnel set is_active = true where id = '${ids.pB}'`);
      const [assign, deactivate] = await Promise.all([
        as("bmA").rpc("ticket_assign", { p_ticket_id: ticket, p_personnel_id: ids.pB! }),
        as("adminA")
          .from("maintenance_personnel")
          .update({ is_active: false })
          .eq("id", ids.pB!)
          .select("id"),
      ]);
      const [state] = localSql<{ active: boolean; open: number }>(`
        select p.is_active as active,
               (select count(*)::int from public.ticket_assignments a where a.personnel_id = p.id and a.ended_at is null) as open
        from public.maintenance_personnel p where p.id = '${ids.pB}'`);
      // Either the assignment won (deactivation refused) or the deactivation won (assignment refused).
      expect(state!.active === false && state!.open > 0).toBe(false);
      expect([assign.error?.code ?? "ok", deactivate.error?.code ?? "ok"].sort()).toEqual(
        assign.error ? ["TK003", "ok"] : ["TK006", "ok"],
      );
      // Clean up so the next round starts from an active person with no work.
      if (!assign.error)
        localSql(
          `update public.ticket_assignments set ended_at = now(), end_reason = 'cancelled' where ticket_id = '${ticket}'`,
        );
    }
    localSql(`update public.maintenance_personnel set is_active = true where id = '${ids.pB}'`);
  });
});

describe("concurrent status changes (GEN-008 §11)", () => {
  it("two acknowledgements at once: one succeeds, one is an invalid transition", async () => {
    const ticket = newTicket();
    const results = await Promise.all([
      as("bmA").rpc("ticket_acknowledge", { p_ticket_id: ticket }),
      as("bmA2").rpc("ticket_acknowledge", { p_ticket_id: ticket }),
    ]);
    expect(results.map((r) => r.error?.code ?? "ok").sort()).toEqual(["TK001", "ok"]);
    const [n] = localSql<{ n: number }>(
      `select count(*)::int as n from public.ticket_events where ticket_id = '${ticket}' and event_type = 'ticket.status_changed'`,
    );
    expect(n!.n).toBe(1); // exactly one audit event, never two
  });

  it("technician resolving while a manager cancels: exactly one outcome, consistently audited", async () => {
    for (let i = 0; i < 5; i++) {
      const ticket = newTicket();
      expect(
        (await as("bmA").rpc("ticket_assign", { p_ticket_id: ticket, p_personnel_id: ids.pA! }))
          .error,
      ).toBeNull();
      expect(
        (await as("techA").rpc("ticket_start_work", { p_ticket_id: ticket })).error,
      ).toBeNull();
      const [resolve, cancel] = await Promise.all([
        as("techA").rpc("ticket_resolve", {
          p_ticket_id: ticket,
          p_note: "Replaced the capacitor.",
        }),
        as("bmA").rpc("ticket_cancel", { p_ticket_id: ticket, p_reason: "duplicate" }),
      ]);
      expect([resolve.error?.code ?? "ok", cancel.error?.code ?? "ok"].sort()).toEqual([
        "TK001",
        "ok",
      ]);
      const final = statusOf(ticket);
      expect(final).toBe(resolve.error ? "cancelled" : "resolved");
      const [events] = localSql<{ resolved: number; cancelled: number }>(`
        select count(*) filter (where event_type = 'ticket.resolved')::int as resolved,
               count(*) filter (where event_type = 'ticket.cancelled')::int as cancelled
        from public.ticket_events where ticket_id = '${ticket}'`);
      expect(events!.resolved + events!.cancelled).toBe(1);
    }
  });
});

describe("technician restrictions through the API (GEN-008 §12)", () => {
  it("cannot read reporter contact columns or call the contact function usefully", async () => {
    const ticket = newTicket();
    await as("bmA").rpc("ticket_assign", { p_ticket_id: ticket, p_personnel_id: ids.pA! });
    const columns = await as("techA").from("tickets").select("reporter_email").eq("id", ticket);
    expect(columns.error?.code).toBe("42501");
    const fn = await as("techA").rpc("ticket_reporter_contact", { p_ticket_id: ticket });
    expect(fn.error).toBeNull();
    expect(fn.data).toEqual([]);
    const mgr = await as("bmA").rpc("ticket_reporter_contact", { p_ticket_id: ticket });
    expect(mgr.data?.[0]?.reporter_email).toBe("reporter@example.test");
  });

  it("sees only their own assignments, never another technician's", async () => {
    const mine = newTicket();
    const theirs = newTicket();
    await as("bmA").rpc("ticket_assign", { p_ticket_id: mine, p_personnel_id: ids.pA! });
    await as("bmA").rpc("ticket_assign", { p_ticket_id: theirs, p_personnel_id: ids.pB! });
    const visible = await as("techA").from("tickets").select("id").in("id", [mine, theirs]);
    expect(visible.data?.map((r) => r.id)).toEqual([mine]);
    const note = await as("techA").rpc("ticket_add_note", {
      p_ticket_id: theirs,
      p_body: "not mine",
    });
    expect(note.error?.code).toBe("42501");
    const steal = await as("techA").rpc("ticket_assign", {
      p_ticket_id: theirs,
      p_personnel_id: ids.pA!,
      p_expected_personnel_id: ids.pB!,
    });
    expect(steal.error?.code).toBe("42501");
  });

  it("a revoked session can no longer act on tickets (DEC-038)", async () => {
    const ticket = newTicket();
    await as("bmA").rpc("ticket_assign", { p_ticket_id: ticket, p_personnel_id: ids.pA! });
    const client = await signIn("techA");
    const token = (await client.auth.getSession()).data.session!.access_token;
    const withToken = createClient<Database>(status.apiUrl, status.publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    expect(
      (await withToken.rpc("ticket_add_note", { p_ticket_id: ticket, p_body: "before" })).error,
    ).toBeNull();
    await client.auth.signOut({ scope: "local" });
    const after = await withToken.rpc("ticket_add_note", {
      p_ticket_id: ticket,
      p_body: "after sign-out",
    });
    expect(after.error?.code).toBe("PT401");
    await signIn("techA"); // restore a live session for later tests
  });
});

describe("organisation isolation (GEN-008 §17)", () => {
  it("another organisation's admin sees no inbox rows and cannot act with a forged ticket id", async () => {
    const ticket = newTicket();
    const inbox = await as("adminB")
      .from("ticket_inbox")
      .select("id")
      .eq("organization_id", ids.orgA!);
    expect(inbox.data).toEqual([]);
    const ack = await as("adminB").rpc("ticket_acknowledge", { p_ticket_id: ticket });
    expect(ack.error?.code).toBe("42501");
    const header = await as("adminB").rpc("ticket_header", { p_ticket_id: ticket });
    expect(header.data).toEqual([]);
  });

  it("anonymous callers cannot reach ticket operations at all", async () => {
    const ticket = newTicket();
    const res = await newClient().rpc("ticket_acknowledge", { p_ticket_id: ticket });
    expect(res.error?.code).toBe("42501");
  });
});
