/**
 * ACTIVATION-001 with REAL logins on separate authenticated connections: personal activation
 * operators (act_), the real intake gateway, a real commercial operator. Prerequisites, authority,
 * cross-organisation refusal, concurrency (activation vs activation, submission vs deactivation),
 * idempotent retries, tracking, location codes, reactivation, warnings that never deactivate,
 * revocation with an open connection, and the audit history.
 *
 * The local database normally OBSERVES (seed). This file switches it to ENFORCE for its own run
 * and restores observe afterwards; integration runs hold the local-stack lock and run files one at
 * a time, so no other suite sees the change. Synthetic organisations only.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  provisionLocalIntakeLogin,
  provisionLocalPersonalLogin,
} from "../../scripts/lib/intake-credential";
import { localSql, sqlLiteral } from "../../scripts/lib/local-supabase";

const run = randomBytes(3).toString("hex");
const sha = (s: string) => createHash("sha256").update(s).digest();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: { code?: string }) => e.code ?? "error",
  );

const ACT = "act_it_alpha";
const REVOKED = `act_it_rev_${run}`;
const ids: Record<string, string> = {};
const loc: Record<string, string> = {};
let act: pg.Client;
let act2: pg.Client;
let operatorClient: pg.Client;
let gateway: pg.Pool;

function register(login: string) {
  try {
    localSql(
      `select activation.operator_register(${sqlLiteral(login)}, ${sqlLiteral(`${login} (synthetic)`)})`,
    );
  } catch {
    /* already registered by an earlier run */
  }
}

async function connect(url: string) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  return c;
}

/** One building with a complete operational configuration and an active location code. */
function building(key: string, org: string, name: string) {
  const [b] = localSql<{ id: string }>(
    `insert into public.buildings (organization_id, name, emergency_message)
     values ('${ids[org]}', '${name}', 'Use the marked fire exits. (Synthetic)') returning id`,
  );
  ids[key] = b!.id;
  const [f] = localSql<{ id: string }>(
    `insert into public.floors (organization_id, building_id, label) values ('${ids[org]}', '${b!.id}', 'L1') returning id`,
  );
  const [s] = localSql<{ id: string }>(
    `insert into public.spaces (organization_id, building_id, floor_id, name, kind)
     values ('${ids[org]}', '${b!.id}', '${f!.id}', 'Office 1', 'office') returning id`,
  );
  ids[`${key}_floor`] = f!.id;
  loc[key] = `loc_${randomBytes(32).toString("base64url")}`;
  localSql(`insert into public.location_tokens (organization_id, building_id, space_id, token_hash)
            values ('${ids[org]}', '${b!.id}', '${s!.id}', '\\x${sha(loc[key]).toString("hex")}'::bytea)`);
  localSql(`insert into public.building_assignments (organization_id, membership_id, building_id)
            values ('${ids[org]}', '${ids[`${org}_manager`]}', '${b!.id}')`);
  const [p] = localSql<{ id: string }>(
    `insert into public.maintenance_personnel (organization_id, kind, display_name)
     values ('${ids[org]}', 'staff', 'Technician ${name} (synthetic)') returning id`,
  );
  localSql(`insert into public.personnel_building_scopes (organization_id, personnel_id, building_id)
            values ('${ids[org]}', '${p!.id}', '${b!.id}')`);
}

/** The three prerequisite records, written as their owners / the customer administrator. */
function prerequisites(key: string, org: string) {
  localSql(`begin;
    set local role commercial_owner;
    select set_config('commercial.reason', 'ACTIVATION-001 integration fixture', true);
    insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from)
    values ('${ids[`${org}_agreement`]}', '${ids[org]}', '${ids[key]}',
            (select id from commercial.plans where key = 'essential' and version = 1), 5,
            (now() at time zone 'Africa/Kampala')::date);
    commit;`);
  localSql(`begin;
    set local role authenticated;
    set local request.jwt.claims to '{"sub":"${ids[`${org}_admin_user`]}","role":"authenticated"}';
    select public.building_accept_operations('${ids[org]}', '${ids[key]}');
    commit;`);
  localSql(`begin;
    set local role readiness_owner;
    insert into readiness.technical_readiness (organization_id, building_id, verified_checks, verified_passed)
    values ('${ids[org]}', '${ids[key]}', '{"probe": {"value": 1, "passed": true}}', true);
    commit;`);
}

const submit = (key: string, idem: string = randomUUID(), text = `Report ${randomUUID()}`) =>
  gateway.query<{ reference: string; replayed: boolean }>(
    "select reference, replayed from intake.submit_report($1, $2, $3::uuid, $4, $5, $6)",
    [
      sha(loc[key]!),
      sha(`trk_${randomBytes(32).toString("base64url")}`),
      idem,
      sha(`src-${run}`),
      "other",
      text,
    ],
  );
const tickets = (key: string) =>
  localSql<{ n: number }>(
    `select count(*)::int as n from public.tickets where building_id = '${ids[key]}'`,
  )[0]!.n;
const activate = (c: pg.Client, org: string, key: string, reason = "pilot go-live (synthetic)") =>
  c.query("select activation.activate($1, $2, $3) as r", [ids[org], ids[key], reason]);
const deactivate = (
  c: pg.Client,
  org: string,
  key: string,
  kind: string,
  refs: (string | null)[],
) =>
  c.query("select activation.deactivate($1, $2, $3, $4, $5, $6, $7) as r", [
    ids[org],
    ids[key],
    kind,
    "deactivation (synthetic)",
    ...refs,
  ]);

beforeAll(async () => {
  for (const o of ["x", "y"]) {
    const [org] = localSql<{ id: string }>(
      `insert into public.organizations (slug, name) values ('ita-${o}-${run}', 'Activation IT ${o} (synthetic)') returning id`,
    );
    ids[`org${o}`] = org!.id;
    for (const role of ["org_admin", "building_manager"] as const) {
      const user = randomUUID();
      localSql(`insert into auth.users (id, email, aud, role)
                values ('${user}', 'ita.${o}.${role}.${run}@example.test', 'authenticated', 'authenticated')`);
      const [m] = localSql<{ id: string }>(
        `insert into public.organization_memberships (organization_id, user_id, role)
         values ('${org!.id}', '${user}', '${role}') returning id`,
      );
      if (role === "org_admin") ids[`org${o}_admin_user`] = user;
      else ids[`org${o}_manager`] = m!.id;
    }
    localSql(
      `insert into public.issue_categories (organization_id, key, label) values ('${org!.id}', 'other', 'Other')`,
    );
    const agreement = randomUUID();
    ids[`org${o}_agreement`] = agreement;
    localSql(`begin;
      set local role commercial_owner;
      select set_config('commercial.reason', 'ACTIVATION-001 integration fixture', true);
      insert into commercial.agreements (id, organization_id, status, billing_preference, starts_on)
      values ('${agreement}', '${org!.id}', 'active', 'monthly', (now() at time zone 'Africa/Kampala')::date - 10);
      commit;`);
  }
  building("x1", "orgx", "X One");
  building("x2", "orgx", "X Two");
  building("x3", "orgx", "X Three");
  building("y1", "orgy", "Y One");

  const url = provisionLocalPersonalLogin(ACT, "activation_gateway");
  register(ACT);
  act = await connect(url);
  act2 = await connect(url);
  operatorClient = await connect(provisionLocalPersonalLogin("op_it_alpha", "commercial_gateway"));
  gateway = new pg.Pool({ connectionString: provisionLocalIntakeLogin().url, max: 4 });
  localSql(
    "select activation.deployment_configure('local', 'enforce', 'ACTIVATION-001 integration run (restored to observe afterwards)')",
  );
});

afterAll(async () => {
  try {
    localSql(
      "select activation.deployment_configure('local', 'observe', 'ACTIVATION-001 integration run finished: local observe restored')",
    );
  } finally {
    await Promise.allSettled([act?.end(), act2?.end(), operatorClient?.end(), gateway?.end()]);
    try {
      localSql(
        `select pg_terminate_backend(pid) from pg_stat_activity where usename = '${REVOKED}'`,
      );
      localSql(`drop role if exists ${REVOKED}`);
    } catch {
      /* reported by the revocation test itself */
    }
  }
});

describe("an inactive production-style building", () => {
  it("refuses a direct submission without any side effect", async () => {
    const before = localSql<{ n: number }>(
      "select (select count(*) from intake.submissions) + (select count(*) from intake.rate_limit_buckets) as n",
    )[0]!.n;
    expect(await code(submit("x1"))).toBe("IN007");
    expect(tickets("x1")).toBe(0);
    const after = localSql<{ n: number }>(
      "select (select count(*) from intake.submissions) + (select count(*) from intake.rate_limit_buckets) as n",
    )[0]!.n;
    expect(after).toBe(before);
  });

  it("shows building identity and emergency guidance on the guest page, nothing else", async () => {
    const { rows } = await gateway.query(
      "select availability, building_name, categories, emergency_message from intake.resolve_location($1)",
      [sha(loc.x1!)],
    );
    expect(rows[0]).toEqual({
      availability: "reporting_unavailable",
      building_name: "X One",
      categories: null,
      emergency_message: "Use the marked fire exits. (Synthetic)",
    });
  });
});

describe("authority", () => {
  it("a commercial operator cannot activate", async () => {
    expect(await code(activate(operatorClient, "orgx", "x1"))).toBe("42501");
  });

  it("the intake gateway cannot activate", async () => {
    expect(
      await code(gateway.query("select activation.activate($1, $2, 'x')", [ids.orgx, ids.x1])),
    ).toBe("42501");
  });

  it("SET ROLE to the gateway does not make the database owner an operator", async () => {
    const admin = new pg.Client({
      connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    });
    await admin.connect();
    try {
      await admin.query("set role activation_gateway");
      expect(await code(activate(admin, "orgx", "x1"))).toBe("42501");
    } finally {
      await admin.end();
    }
  });

  it("activation is refused until every prerequisite is met, and names what is missing", async () => {
    const err = await activate(act, "orgx", "x1").catch(
      (e: { code?: string; message?: string }) => e,
    );
    expect(err).toMatchObject({ code: "AC001" });
    expect((err as { message: string }).message).toContain("commercial configuration");
    expect((err as { message: string }).message).toContain("customer operational acceptance");
    expect((err as { message: string }).message).toContain("technical readiness");
  });

  it("cross-organisation activation is refused", async () => {
    prerequisites("x1", "orgx");
    expect(await code(activate(act, "orgy", "x1"))).toBe("42501");
    expect(await code(activate(act, "orgx", "y1"))).toBe("42501");
  });
});

describe("activation", () => {
  it("an authorised personal login activates; the basis and identity are recorded", async () => {
    const { rows } = await activate(act, "orgx", "x1");
    expect(rows[0].r).toMatchObject({ state: "active", from_state: "not_activated" });
    const [h] = (await act.query("select * from activation.history($1, $2)", [ids.orgx, ids.x1]))
      .rows;
    expect(h).toMatchObject({
      action: "activate",
      login_name: ACT,
      environment: "local",
      enforcement: "enforce",
    });
    expect(h.basis.commercial.subscription_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(h.basis.customer_acceptance.acceptance_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(h.basis.technical_readiness.readiness_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(h.basis.technical_readiness.verified_checks.probe.passed).toBe(true);
  });

  it("an active building is not activated twice", async () => {
    expect(await code(activate(act, "orgx", "x1"))).toBe("AC002");
  });

  it("the active building accepts reports; other buildings stay closed", async () => {
    expect((await submit("x1")).rows[0]!.replayed).toBe(false);
    expect(await code(submit("x2"))).toBe("IN007");
    expect(await code(submit("y1"))).toBe("IN007");
  });

  it("concurrent activations of one building: exactly one succeeds", async () => {
    prerequisites("x2", "orgx");
    const results = await Promise.all([
      code(activate(act, "orgx", "x2")),
      code(activate(act2, "orgx", "x2")),
    ]);
    expect(results.sort()).toEqual(["AC002", "ok"]);
    const events = localSql<{ n: number }>(
      `select count(*)::int as n from activation.events where building_id = '${ids.x2}'`,
    )[0]!.n;
    expect(events).toBe(1);
  });
});

describe("warnings never deactivate", () => {
  it("capacity overage and a stale acceptance only produce warnings", async () => {
    localSql(`insert into public.spaces (organization_id, building_id, floor_id, name, kind)
      select '${ids.orgx}', '${ids.x1}', '${ids.x1_floor}', 'Added office ' || g, 'office' from generate_series(1, 6) g`);
    const { rows } = await act.query("select activation.status($1, $2) as s", [ids.orgx, ids.x1]);
    expect(rows[0].s.state).toBe("active");
    expect(rows[0].s.reporting_available).toBe(true);
    expect(rows[0].s.warnings).toEqual(
      expect.arrayContaining([
        "capacity_above_contracted",
        "customer_acceptance_stale_renewal_recommended",
      ]),
    );
    expect((await submit("x1")).rows[0]!.replayed).toBe(false);
  });

  it("an agreement moved to grace only produces a warning", async () => {
    localSql(`begin; set local role commercial_owner;
      select set_config('commercial.reason', 'ACTIVATION-001 integration: payment overdue (synthetic)', true);
      update commercial.agreements set status = 'grace' where id = '${ids.orgx_agreement}'; commit;`);
    const { rows } = await act.query("select activation.status($1, $2) as s", [ids.orgx, ids.x1]);
    expect(rows[0].s.state).toBe("active");
    expect(rows[0].s.warnings).toContain("commercial_configuration_not_current");
    expect((await submit("x1")).rows[0]!.replayed).toBe(false);
    localSql(`begin; set local role commercial_owner;
      select set_config('commercial.reason', 'ACTIVATION-001 integration: paid (synthetic)', true);
      update commercial.agreements set status = 'active' where id = '${ids.orgx_agreement}'; commit;`);
  });
});

describe("deactivation", () => {
  let retryKey = "";
  let retryText = "";
  let retryRef = "";
  let trackingRaw = "";

  it("planned deactivation needs the customer authorisation and offboarding references", async () => {
    expect(await code(deactivate(act, "orgx", "x1", "planned", [null, null, null]))).toBe("22023");
    expect(await code(deactivate(act, "orgx", "x1", "planned", ["CUST-AUTH-1", null, null]))).toBe(
      "22023",
    );
    expect(
      await code(deactivate(act, "orgx", "x1", "emergency_security", [null, null, null])),
    ).toBe("22023");
  });

  it("an in-flight submission completes before a concurrent deactivation; later ones are refused", async () => {
    retryKey = randomUUID();
    retryText = `Report before deactivation ${run}`;
    trackingRaw = `trk_${randomBytes(32).toString("base64url")}`;
    const client = await gateway.connect();
    try {
      await client.query("begin");
      const { rows } = await client.query<{ reference: string }>(
        "select reference from intake.submit_report($1, $2, $3::uuid, $4, $5, $6)",
        [sha(loc.x1!), sha(trackingRaw), retryKey, sha(`src-${run}`), "other", retryText],
      );
      retryRef = rows[0]!.reference;
      let settled = false;
      const pending = deactivate(act, "orgx", "x1", "planned", [
        "CUST-AUTH-2026-001 (synthetic)",
        "OFFBOARD-2026-001 (synthetic)",
        null,
      ]).finally(() => {
        settled = true;
      });
      await sleep(600);
      expect(settled).toBe(false); // waits for the submission holding the state row
      await client.query("commit");
      expect((await pending).rows[0].r).toMatchObject({ state: "deactivated" });
    } finally {
      client.release();
    }
    expect(await code(submit("x1"))).toBe("IN007");
  });

  it("an idempotent retry of the earlier report returns the same reference, no duplicate", async () => {
    const before = tickets("x1");
    const { rows } = await submit("x1", retryKey, retryText);
    expect(rows[0]).toEqual({ reference: retryRef, replayed: true });
    expect(tickets("x1")).toBe(before);
  });

  it("existing tracking keeps working and the location code is not revoked", async () => {
    const { rows } = await gateway.query("select reference from intake.track($1)", [
      sha(trackingRaw),
    ]);
    expect(rows[0]!.reference).toBe(retryRef);
    const [t] = localSql<{ status: string }>(
      `select status::text as status from public.location_tokens where token_hash = '\\x${sha(loc.x1!).toString("hex")}'::bytea`,
    );
    expect(t!.status).toBe("active");
  });

  it("reactivation re-checks the prerequisites and restores reporting through the same sign", async () => {
    // The configuration changed (offices added), so the acceptance is stale: refused until renewed.
    expect(await code(activate(act, "orgx", "x1", "reactivation (synthetic)"))).toBe("AC001");
    localSql(`begin; set local role authenticated;
      set local request.jwt.claims to '{"sub":"${ids.orgx_admin_user}","role":"authenticated"}';
      select public.building_accept_operations('${ids.orgx}', '${ids.x1}'); commit;`);
    const { rows } = await activate(act, "orgx", "x1", "reactivation (synthetic)");
    expect(rows[0].r).toMatchObject({ state: "active", from_state: "deactivated" });
    expect((await submit("x1")).rows[0]!.replayed).toBe(false);
  });

  it("emergency security deactivation needs only a reason and an incident reference", async () => {
    const { rows } = await deactivate(act, "orgx", "x1", "emergency_security", [
      null,
      null,
      "INC-2026-007 (synthetic)",
    ]);
    expect(rows[0].r.state).toBe("deactivated");
  });

  it("the history records every change with the personal login, kind and references", async () => {
    const { rows } = await act.query(
      "select action, from_state, to_state, login_name, customer_authorization_ref, offboarding_ref, incident_ref from activation.history($1, $2)",
      [ids.orgx, ids.x1],
    );
    expect(rows).toEqual([
      expect.objectContaining({ action: "activate", from_state: "not_activated", login_name: ACT }),
      expect.objectContaining({
        action: "deactivate_planned",
        customer_authorization_ref: "CUST-AUTH-2026-001 (synthetic)",
        offboarding_ref: "OFFBOARD-2026-001 (synthetic)",
        login_name: ACT,
      }),
      expect.objectContaining({ action: "reactivate", from_state: "deactivated", login_name: ACT }),
      expect.objectContaining({
        action: "deactivate_emergency",
        incident_ref: "INC-2026-007 (synthetic)",
        login_name: ACT,
      }),
    ]);
  });

  it("concurrent activation and deactivation leave a consistent state and history", async () => {
    prerequisites("x3", "orgx");
    await activate(act, "orgx", "x3");
    const results = await Promise.all([
      code(
        deactivate(act, "orgx", "x3", "emergency_security", [null, null, "INC-RACE (synthetic)"]),
      ),
      code(activate(act2, "orgx", "x3", "race (synthetic)")),
    ]);
    expect(results).toContain("ok");
    const [s] = localSql<{ state: string; last: string }>(
      `select s.state, e.to_state as last from activation.building_states s
         join activation.events e on e.id = s.last_event_id where s.building_id = '${ids.x3}'`,
    );
    expect(s!.state).toBe(s!.last);
    const [m] = localSql<{ last: string }>(
      `select to_state as last from activation.events where building_id = '${ids.x3}' order by id desc limit 1`,
    );
    expect(m!.last).toBe(s!.state);
  });
});

describe("revocation", () => {
  it("a revoked activation operator is refused on an already open connection", async () => {
    const c = await connect(provisionLocalPersonalLogin(REVOKED, "activation_gateway"));
    try {
      register(REVOKED);
      expect((await c.query("select activation.whoami() as w")).rows[0].w).toBe(REVOKED);
      localSql(
        `select activation.operator_deactivate('${REVOKED}', 'left the platform team (synthetic)')`,
      );
      expect(await code(c.query("select activation.whoami()"))).toBe("42501");
      expect(await code(activate(c, "orgx", "x2"))).toBe("42501");
    } finally {
      await c.end();
    }
  });
});
