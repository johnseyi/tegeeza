/**
 * Shared incidents under real concurrency (GEN-010 §10, §12, §13): simultaneous resolution,
 * duplicate publication requests and competing links, through separate signed-in sessions.
 * Synthetic data only; `pnpm db:reset` removes it.
 */
import { randomBytes, randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "@/lib/supabase/database.types";

import { localSql, readLocalStatus, sqlLiteral } from "../../scripts/lib/local-supabase";
import { deleteAccount, provisionStaff } from "../../scripts/lib/staff-core";

const run = randomBytes(3).toString("hex");
const password = randomBytes(24).toString("base64url");
const status = readLocalStatus();
const org = `inc-${run}`;
const email = (who: string) => `${who}.${run}@incident-integration.test`;
const ids: Record<string, string> = {};
const clients: Record<string, SupabaseClient<Database>> = {};
const REF = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function ticket(statusValue = "in_progress") {
  const ref = `R-${Array.from(randomBytes(6), (b) => REF[b % 32]).join("")}`;
  return localSql<{
    id: string;
  }>(`insert into public.tickets (organization_id, building_id, space_id, category_id, reference, source, description, status, reporter_email)
    values ('${ids.org}', '${ids.b1}', '${ids.s1}', '${ids.cat}', '${ref}', 'staff', 'Synthetic cooling fault', '${statusValue}', 'r.${run}@example.test') returning id`)[0]!
    .id;
}

beforeAll(async () => {
  await provisionStaff(
    {
      email: email("admin"),
      org,
      role: "org_admin",
      bootstrapOrgName: "Incident Org (synthetic)",
      password,
    },
    status,
  );
  await provisionStaff({ email: email("bm"), org, role: "building_manager", password }, status);
  ids.org = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(org)}`,
  )[0]!.id;
  for (const r of localSql<{ key: string; id: string }>(`
    with b as (insert into public.buildings (organization_id, name) values ('${ids.org}', 'Inc B1') returning id),
         f as (insert into public.floors (organization_id, building_id, label) select '${ids.org}', id, 'L2' from b returning id, building_id),
         s as (insert into public.spaces (organization_id, building_id, floor_id, name, kind) select '${ids.org}', building_id, id, 'Inc Office', 'office' from f returning id),
         c as (insert into public.issue_categories (organization_id, key, label) values ('${ids.org}', 'inc_hvac', 'Air conditioning') returning id)
    select 'b1' as key, id from b union all select 's1', id from s union all select 'cat', id from c`))
    ids[r.key] = r.id;
  localSql(`insert into public.building_assignments (organization_id, membership_id, building_id)
    select '${ids.org}', m.id, '${ids.b1}' from public.organization_memberships m join auth.users u on u.id = m.user_id
    where m.organization_id = '${ids.org}' and u.email = '${email("bm")}'`);
  for (const who of ["admin", "bm"]) {
    const c = createClient<Database>(status.apiUrl, status.publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await c.auth.signInWithPassword({ email: email(who), password });
    if (error) throw new Error(error.message);
    clients[who] = c;
  }
});

afterAll(async () => {
  await deleteAccount(email("bm"), status).catch(() => undefined);
});

async function newIncident(tickets: string[]) {
  const { data, error } = await clients.bm!.rpc("incident_create", {
    p_building_id: ids.b1!,
    p_title: `Cooling ${randomUUID().slice(0, 6)}`,
    p_description: "",
    p_ticket_ids: tickets,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

describe("incident concurrency", () => {
  it("two managers resolving the same incident at once: exactly one succeeds; each ticket resolved once", async () => {
    for (let i = 0; i < 5; i++) {
      const t = [ticket(), ticket()];
      const inc = await newIncident(t);
      const [a, b] = await Promise.all([
        clients.bm!.rpc("incident_resolve", {
          p_incident_id: inc,
          p_note: "Fixed (A)",
          p_ticket_ids: t,
        }),
        clients.admin!.rpc("incident_resolve", {
          p_incident_id: inc,
          p_note: "Fixed (B)",
          p_ticket_ids: t,
        }),
      ]);
      expect([a.error?.code ?? "ok", b.error?.code ?? "ok"].sort()).toEqual(["TK001", "ok"]);
      const [row] = localSql<{
        n: number;
        statuses: string;
      }>(`select count(*)::int as n, string_agg(distinct t.status::text, ',') as statuses
        from public.ticket_events e join public.tickets t on t.id = e.ticket_id
        where e.ticket_id in ('${t[0]}', '${t[1]}') and e.event_type = 'ticket.resolved'`);
      expect(row).toEqual({ n: 2, statuses: "resolved" });
    }
  });

  it("repeated publication requests with the same key publish exactly once", async () => {
    const t = [ticket(), ticket(), ticket()];
    const inc = await newIncident(t);
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, n) =>
        (n % 2 ? clients.admin! : clients.bm!).rpc("incident_publish_update", {
          p_incident_id: inc,
          p_body: "Engineer on site",
          p_key: key,
        }),
      ),
    );
    for (const r of results) {
      expect(r.error).toBeNull();
      expect(r.data).toBe(3);
    }
    const [row] = localSql<{ updates: number; outbox: number; events: number }>(`
      select (select count(*)::int from public.ticket_events where ticket_id in ('${t.join("','")}') and event_type = 'ticket.public_update_published') as updates,
             (select count(*)::int from notify.outbox where ticket_id in ('${t.join("','")}') and event_type = 'public_update') as outbox,
             (select count(*)::int from public.incident_events where incident_id = '${inc}' and event_type = 'incident.update_published') as events`);
    expect(row).toEqual({ updates: 3, outbox: 3, events: 1 });
  });

  it("repeated bulk acknowledgments with the same key acknowledge exactly once", async () => {
    const t = [ticket("reported"), ticket("reported"), ticket("reported")];
    const inc = await newIncident(t);
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, n) =>
        (n % 2 ? clients.admin! : clients.bm!).rpc("incident_acknowledge", {
          p_incident_id: inc,
          p_ticket_ids: t,
          p_key: key,
        }),
      ),
    );
    for (const r of results) {
      expect(r.error).toBeNull();
      expect((r.data ?? []).map((x) => x.outcome).sort()).toEqual([
        "acknowledged",
        "acknowledged",
        "acknowledged",
      ]);
    }
    const [row] = localSql<{ changes: number; events: number; statuses: string }>(`
      select (select count(*)::int from public.ticket_events where ticket_id in ('${t.join("','")}') and event_type = 'ticket.status_changed') as changes,
             (select count(*)::int from public.incident_events where incident_id = '${inc}' and event_type = 'incident.reports_acknowledged') as events,
             (select string_agg(distinct status::text, ',') from public.tickets where id in ('${t.join("','")}')) as statuses`);
    expect(row).toEqual({ changes: 3, events: 1, statuses: "acknowledged" });
  });

  it("a bulk acknowledgment racing single acknowledgments never fails and acknowledges each report once", async () => {
    for (let i = 0; i < 5; i++) {
      const t = [ticket("reported"), ticket("reported")];
      const inc = await newIncident(t);
      const [bulk, single] = await Promise.all([
        clients.bm!.rpc("incident_acknowledge", {
          p_incident_id: inc,
          p_ticket_ids: t,
          p_key: randomUUID(),
        }),
        clients.admin!.rpc("ticket_acknowledge", { p_ticket_id: t[1]! }),
      ]);
      expect(bulk.error).toBeNull();
      // The single call either wins (bulk then skips it) or loses (refused as already acknowledged).
      expect(["ok", "TK001"]).toContain(single.error?.code ?? "ok");
      const second = (bulk.data ?? []).find((r) => r.ticket_id === t[1]);
      expect(
        second?.outcome === "acknowledged" ||
          (second?.outcome === "skipped" && second.reason === "already_acknowledged"),
      ).toBe(true);
      const [row] = localSql<{ changes: number; statuses: string }>(`
        select (select count(*)::int from public.ticket_events where ticket_id in ('${t.join("','")}') and event_type = 'ticket.status_changed') as changes,
               (select string_agg(distinct status::text, ',') from public.tickets where id in ('${t.join("','")}')) as statuses`);
      expect(row).toEqual({ changes: 2, statuses: "acknowledged" });
    }
  });

  it("the same ticket linked into two incidents at once ends up in exactly one", async () => {
    const shared = ticket();
    const [i1, i2] = [await newIncident([ticket()]), await newIncident([ticket()])];
    const [a, b] = await Promise.all([
      clients.bm!.rpc("incident_link", { p_incident_id: i1, p_ticket_id: shared }),
      clients.admin!.rpc("incident_link", { p_incident_id: i2, p_ticket_id: shared }),
    ]);
    const codes = [a.error?.code ?? "ok", b.error?.code ?? "ok"].sort();
    expect(codes[1]).toBe("ok");
    expect(["TK003", "23505"]).toContain(codes[0]); // checked under lock, or the unique index
    const [n] = localSql<{ n: number }>(
      `select count(*)::int as n from public.incident_tickets where ticket_id = '${shared}' and unlinked_at is null`,
    );
    expect(n!.n).toBe(1);
  });
});
