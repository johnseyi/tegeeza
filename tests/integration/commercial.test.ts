/**
 * COMM-001 with REAL personal logins on separate authenticated connections: operator identity
 * from database authentication, SET ROLE refusal, privilege isolation (including everything
 * inherited through PUBLIC), audit attribution, concurrent subscription creation, concurrent plan
 * retirement, revocation with an open connection, reviewer verified-vs-attested records,
 * termination and plan changes. Synthetic organisations only; `pnpm db:reset` removes them.
 */
import { randomBytes } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { provisionLocalPersonalLogin } from "../../scripts/lib/intake-credential";
import { localSql, sqlLiteral } from "../../scripts/lib/local-supabase";

const run = randomBytes(3).toString("hex");

interface GoLiveStatus {
  enforced: boolean;
  all_three_recorded: boolean;
  customer_acceptance: { present: boolean };
  technical_readiness: {
    recorded_by: string;
    attestations: Record<string, string>;
    verified_checks: Record<string, unknown>;
  };
}
const ALPHA = "op_it_alpha";
const BETA = "op_it_beta";
const REVIEWER = "rd_it_alpha";
const REVOKED = `op_it_rev_${run}`;
const ids: Record<string, string> = {};
let today = "";
let alpha: pg.Client;
let beta: pg.Client;
let reviewer: pg.Client;

const plusDays = (n: number) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: { code?: string }) => e.code ?? "error",
  );

function register(login: string, kind: "operator" | "reviewer") {
  const fn = kind === "operator" ? "commercial.operator_register" : "readiness.reviewer_register";
  try {
    localSql(`select ${fn}(${sqlLiteral(login)}, ${sqlLiteral(`${login} (synthetic)`)})`);
  } catch {
    /* already registered by an earlier run */
  }
}

async function connectAs(login: string, gateway: "commercial_gateway" | "readiness_gateway") {
  const client = new pg.Client({ connectionString: provisionLocalPersonalLogin(login, gateway) });
  await client.connect();
  return client;
}

beforeAll(async () => {
  today = localSql<{ d: string }>(
    "select to_char((now() at time zone 'Africa/Kampala')::date, 'YYYY-MM-DD') as d",
  )[0]!.d;
  for (const slug of ["x", "y"]) {
    const [o] = localSql<{ id: string }>(
      `insert into public.organizations (slug, name) values ('itc-${slug}-${run}', 'Commercial IT ${slug} (synthetic)') returning id`,
    );
    ids[`org${slug}`] = o!.id;
  }
  for (const [key, org, name] of [
    ["b1", "orgx", "X One"],
    ["b2", "orgx", "X Two"],
    ["b3", "orgx", "X Three"],
    ["by", "orgy", "Y One"],
  ] as const) {
    const [b] = localSql<{ id: string }>(
      `insert into public.buildings (organization_id, name) values ('${ids[org]}', '${name}') returning id`,
    );
    ids[key] = b!.id;
    const [f] = localSql<{ id: string }>(
      `insert into public.floors (organization_id, building_id, label) values ('${ids[org]}', '${b!.id}', 'L1') returning id`,
    );
    localSql(`insert into public.spaces (organization_id, building_id, floor_id, name, kind)
      select '${ids[org]}', '${b!.id}', '${f!.id}', 'Office ' || g, 'office' from generate_series(1, 3) g`);
  }
  for (const login of [ALPHA, BETA]) {
    provisionLocalPersonalLogin(login, "commercial_gateway");
    register(login, "operator");
  }
  provisionLocalPersonalLogin(REVIEWER, "readiness_gateway");
  register(REVIEWER, "reviewer");
  alpha = await connectAs(ALPHA, "commercial_gateway");
  beta = await connectAs(BETA, "commercial_gateway");
  reviewer = await connectAs(REVIEWER, "readiness_gateway");
});

afterAll(async () => {
  await Promise.allSettled([alpha?.end(), beta?.end(), reviewer?.end()]);
  // Only the per-run revocation login this file created is removed (its audit rows stay).
  try {
    localSql(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${REVOKED}'`);
    localSql(`drop role if exists ${REVOKED}`);
  } catch {
    /* reported by the revocation test itself */
  }
});

describe("personal operator identity", () => {
  it("authenticates as the person's own login, a member of commercial_gateway only, without SET", async () => {
    const { rows } = await alpha.query<Record<string, unknown>>(
      `select session_user::text as s, current_user::text as c,
              pg_has_role(current_user, 'commercial_gateway', 'USAGE') as gw,
              pg_has_role(current_user, 'commercial_gateway', 'SET') as gw_set,
              pg_has_role(current_user, 'commercial_owner', 'USAGE') as owner,
              pg_has_role(current_user, 'intake_gateway', 'USAGE') as intake,
              pg_has_role(current_user, 'readiness_gateway', 'USAGE') as readiness,
              r.rolbypassrls as bypass, r.rolsuper as super
         from pg_roles r where r.rolname = current_user`,
    );
    expect(rows[0]).toEqual({
      s: ALPHA,
      c: ALPHA,
      gw: true,
      gw_set: false,
      owner: false,
      intake: false,
      readiness: false,
      bypass: false,
      super: false,
    });
    const who = await alpha.query("select * from commercial.whoami()");
    expect(who.rows[0]).toMatchObject({ login_name: ALPHA });
  });

  it("cannot SET ROLE to the gateway, the owner or another operator", async () => {
    for (const role of ["commercial_gateway", "commercial_owner", BETA, "postgres"]) {
      expect(await code(alpha.query(`set role ${role}`))).toBe("42501");
    }
  });

  it("can call exactly the operator functions, counting everything inherited through PUBLIC", async () => {
    const { rows } = await alpha.query<{ f: string }>(
      `select p.oid::regprocedure::text as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname not in ('pg_catalog', 'information_schema')
          and has_schema_privilege(current_user, n.oid, 'USAGE')
          and has_function_privilege(current_user, p.oid, 'EXECUTE') order by 1`,
    );
    expect(rows).toHaveLength(23);
    expect(rows.every((r) => r.f.startsWith("commercial."))).toBe(true);
  });

  it("is refused every operational, tracking, contact and commercial-table read", async () => {
    const probes = [
      "select count(*) from public.tickets",
      "select count(*) from public.organizations",
      "select count(*) from public.maintenance_personnel",
      "select count(*) from public.tracking_tokens",
      "select count(*) from public.location_tokens",
      "select count(*) from public.ticket_events",
      "select count(*) from notify.outbox",
      "select count(*) from commercial.agreements",
      "select count(*) from commercial.changes",
      "select intake.cleanup()",
      `select private.capability_allowed('${ids.orgx}', null, 'core.guest_reporting')`,
      `select readiness.status('${ids.b1}')`,
      `select commercial.entitlement_lookup('${ids.orgx}', null, 'core.guest_reporting')`,
      `select commercial.operator_register('op_it_self', 'self')`,
    ];
    for (const sql of probes) {
      expect([sql, await code(alpha.query(sql))]).toEqual([sql, "42501"]);
    }
  });
});

describe("commercial records through real logins", () => {
  it("one organisation with mixed plans, each mutation attributed to the authenticated operator", async () => {
    const a = await alpha.query<{ id: string }>(
      "select commercial.agreement_create($1, 'monthly', $2, null, 30, 90, 'pilot', 'integration') as id",
      [ids.orgx, plusDays(-10)],
    );
    ids.agreement = a.rows[0]!.id;
    const plan = async (key: string) =>
      (
        await beta.query<{ id: string }>(
          "select id from commercial.plans_list() where key = $1 and version = 1",
          [key],
        )
      ).rows[0]!.id;
    const s1 = await beta.query<{ id: string }>(
      "select commercial.subscription_create($1, $2, $3, 10, $4) as id",
      [ids.agreement, ids.b1, await plan("essential"), plusDays(-10)],
    );
    ids.sub1 = s1.rows[0]!.id;
    await beta.query("select commercial.subscription_create($1, $2, $3, 35, $4)", [
      ids.agreement,
      ids.b2,
      await plan("professional"),
      plusDays(-10),
    ]);
    const list = await alpha.query<{ plan_key: string; effective_today: boolean }>(
      "select plan_key, effective_today from commercial.subscriptions_list($1) order by building_name",
      [ids.orgx],
    );
    expect(list.rows).toEqual([
      { plan_key: "essential", effective_today: true },
      { plan_key: "professional", effective_today: true },
    ]);
    const changes = await alpha.query<{
      operator_login: string;
      entity: string;
      entity_key: string;
    }>(
      "select operator_login, entity, entity_key from commercial.changes_list(500) where entity_key in ($1, $2)",
      [ids.agreement, ids.sub1],
    );
    expect(changes.rows).toEqual(
      expect.arrayContaining([
        { operator_login: ALPHA, entity: "agreements", entity_key: ids.agreement },
        { operator_login: BETA, entity: "building_subscriptions", entity_key: ids.sub1 },
      ]),
    );
  });

  it("a cross-organisation subscription is rejected by the database", async () => {
    const essential = (
      await alpha.query<{ id: string }>(
        "select id from commercial.plans_list() where key = 'essential' and version = 1",
      )
    ).rows[0]!.id;
    expect(
      await code(
        alpha.query("select commercial.subscription_create($1, $2, $3, 5, $4)", [
          ids.agreement,
          ids.by,
          essential,
          today,
        ]),
      ),
    ).toBe("23503");
  });

  it("concurrent creation of overlapping subscriptions: exactly one commits", async () => {
    const essential = (
      await alpha.query<{ id: string }>(
        "select id from commercial.plans_list() where key = 'essential' and version = 1",
      )
    ).rows[0]!.id;
    await alpha.query("begin");
    await beta.query("begin");
    await alpha.query("select commercial.subscription_create($1, $2, $3, 5, $4)", [
      ids.agreement,
      ids.b3,
      essential,
      today,
    ]);
    const second = code(
      beta.query("select commercial.subscription_create($1, $2, $3, 6, $4)", [
        ids.agreement,
        ids.b3,
        essential,
        plusDays(1),
      ]),
    );
    expect(await Promise.race([second, sleep(400).then(() => "waiting")])).toBe("waiting");
    await alpha.query("commit");
    expect(await second).toBe("23P01");
    await beta.query("rollback");
    const mine = await alpha.query(
      "select * from commercial.subscriptions_list($1) where building_id = $2",
      [ids.orgx, ids.b3],
    );
    expect(mine.rows).toHaveLength(1);
  });

  it("retiring a plan while a subscription is being created can never yield a new subscription on a retired plan", async () => {
    const planId = (
      await alpha.query<{ id: string }>(
        "select commercial.plan_version_create('business', 'Business', 51, 150, 700000, 5, '{}', 'integration probe') as id",
      )
    ).rows[0]!.id;
    await alpha.query("begin");
    await alpha.query("select commercial.plan_retire($1, 'integration retirement')", [planId]);
    await beta.query("begin");
    const subscribing = code(
      beta.query("select commercial.subscription_create($1, $2, $3, 60, $4, $5)", [
        ids.agreement,
        ids.b3,
        planId,
        plusDays(400),
        plusDays(500),
      ]),
    );
    expect(await Promise.race([subscribing, sleep(400).then(() => "waiting")])).toBe("waiting");
    await alpha.query("commit");
    expect(await subscribing).toBe("22023");
    await beta.query("rollback");
  });

  it("upgrade on a date: old [from, D), new [D, ...), atomically, through the operator function", async () => {
    const professional = (
      await alpha.query<{ id: string }>(
        "select id from commercial.plans_list() where key = 'professional' and version = 1",
      )
    ).rows[0]!.id;
    await alpha.query(
      "select commercial.subscription_change($1, $2, 16, $3, null, null, 'grew to 16 units')",
      [ids.sub1, professional, plusDays(5)],
    );
    const rows = await alpha.query<{
      plan_key: string;
      effective_from: Date;
      effective_until: Date | null;
    }>(
      "select plan_key, to_char(effective_from, 'YYYY-MM-DD') as effective_from, to_char(effective_until, 'YYYY-MM-DD') as effective_until from commercial.subscriptions_list($1) where building_id = $2 order by effective_from",
      [ids.orgx, ids.b1],
    );
    expect(rows.rows).toEqual([
      { plan_key: "essential", effective_from: plusDays(-10), effective_until: plusDays(5) },
      { plan_key: "professional", effective_from: plusDays(5), effective_until: null },
    ]);
  });

  it("early termination ends running subscriptions, cancels future ones and deletes nothing", async () => {
    const agreement = (
      await alpha.query<{ id: string }>(
        "select commercial.agreement_create($1, 'annual', $2, $3, 30, 90, 'active', null) as id",
        [ids.orgy, plusDays(-30), plusDays(300)],
      )
    ).rows[0]!.id;
    const enterprise = (
      await alpha.query<{ id: string }>(
        "select id from commercial.plans_list() where key = 'enterprise'",
      )
    ).rows[0]!.id;
    const running = (
      await alpha.query<{ id: string }>(
        "select commercial.subscription_create($1, $2, $3, 12, $4, $5, 800000) as id",
        [agreement, ids.by, enterprise, plusDays(-30), plusDays(100)],
      )
    ).rows[0]!.id;
    const future = (
      await alpha.query<{ id: string }>(
        "select commercial.subscription_create($1, $2, $3, 12, $4, $5, 820000) as id",
        [agreement, ids.by, enterprise, plusDays(100), plusDays(300)],
      )
    ).rows[0]!.id;
    await alpha.query(
      "select commercial.agreement_terminate($1, $2, 'customer relocating (synthetic)')",
      [agreement, plusDays(20)],
    );
    const subs = await alpha.query<{ id: string; until: string | null; cancelled: boolean }>(
      "select id, to_char(effective_until, 'YYYY-MM-DD') as until, cancelled from commercial.subscriptions_list($1) order by effective_from",
      [ids.orgy],
    );
    expect(subs.rows).toEqual([
      { id: running, until: plusDays(20), cancelled: false },
      { id: future, until: plusDays(300), cancelled: true },
    ]);
    expect(
      await code(
        alpha.query("select commercial.agreement_terminate($1, $2, 'again')", [
          agreement,
          plusDays(10),
        ]),
      ),
    ).toBe("22023");
    await alpha.query(
      "select commercial.agreement_set_status($1, 'ended', 'terminated and ended')",
      [agreement],
    );
    const [a] = (
      await alpha.query<{ status: string; export_until: string }>(
        "select status, to_char(export_until, 'YYYY-MM-DD') as export_until from commercial.agreements_list($1)",
        [ids.orgy],
      )
    ).rows;
    expect(a!.status).toBe("ended");
    expect(a!.export_until).toBeTruthy();
  });

  it("capacity above the contracted units is informational and reported as such", async () => {
    const cap = (
      await alpha.query<{ c: Record<string, unknown> }>("select commercial.capacity($1) as c", [
        ids.b2,
      ])
    ).rows[0]!.c;
    expect(cap).toMatchObject({
      calculated_units: 3,
      contracted_units: 35,
      position: "below_contracted",
      informational_only: true,
    });
  });
});

describe("revocation", () => {
  it("deactivation refuses the next call on an open connection; disabling login ends sessions and new logins", async () => {
    const url = provisionLocalPersonalLogin(REVOKED, "commercial_gateway");
    register(REVOKED, "operator");
    const open = new pg.Client({ connectionString: url });
    open.on("error", () => undefined);
    await open.connect();
    expect((await open.query("select * from commercial.whoami()")).rows[0]).toMatchObject({
      login_name: REVOKED,
    });
    localSql(`select commercial.operator_deactivate('${REVOKED}', 'integration revocation')`);
    expect(await code(open.query("select * from commercial.whoami()"))).toBe("42501");
    localSql(`alter role ${REVOKED} nologin`);
    const [t] = localSql<{ n: number }>(
      `select count(pg_terminate_backend(pid))::int as n from pg_stat_activity where usename = '${REVOKED}'`,
    );
    expect(t!.n).toBe(1);
    expect(await code(open.query("select 1"))).not.toBe("ok");
    const again = new pg.Client({ connectionString: url });
    expect(await code(again.connect())).toBe("28000");
    await again.end().catch(() => undefined);
  });
});

describe("technical readiness through a real reviewer login", () => {
  it("records computed checks separately from attestations, which always read 'attested, not verified'", async () => {
    await reviewer.query(
      `select readiness.record($1, '{"hosted_validation": {"attested": true, "evidence": "staging run 1 (synthetic)"}, "legal_review": {"attested": false}}')`,
      [ids.b1],
    );
    const s = (
      await reviewer.query<{ s: GoLiveStatus }>("select readiness.status($1) as s", [ids.b1])
    ).rows[0]!.s;
    expect(s.enforced).toBe(false);
    expect(s.technical_readiness.recorded_by).toBe(REVIEWER);
    expect(s.technical_readiness.attestations).toEqual({
      hosted_validation: "attested, not verified",
      legal_review: "not attested",
    });
    expect(Object.keys(s.technical_readiness.verified_checks).sort()).toEqual([
      "active_location_codes",
      "database_schema",
      "notification_queue",
      "reportable_spaces",
    ]);
  });

  it("refuses unknown attestations and attestations without evidence", async () => {
    expect(
      await code(
        reviewer.query(
          `select readiness.record($1, '{"penetration_test": {"attested": true, "evidence": "x"}}')`,
          [ids.b1],
        ),
      ),
    ).toBe("22023");
    expect(
      await code(
        reviewer.query(`select readiness.record($1, '{"recovery_drill": {"attested": true}}')`, [
          ids.b1,
        ]),
      ),
    ).toBe("22023");
  });

  it("keeps the two platform identities apart", async () => {
    expect(await code(reviewer.query("select * from commercial.whoami()"))).toBe("42501");
    expect(await code(alpha.query("select readiness.whoami()"))).toBe("42501");
    const s = (
      await alpha.query<{ s: GoLiveStatus }>("select commercial.building_status($1) as s", [ids.b1])
    ).rows[0]!.s;
    expect(s.customer_acceptance.present).toBe(false);
    expect(s.all_three_recorded).toBe(false);
  });
});
