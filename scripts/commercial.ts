/**
 * COMM-001 restricted commercial operator CLI (LOCAL ONLY in this phase; hosted use is part of the
 * unauthorised staging work).
 *
 *   pnpm commercial --as <name> <command> [args] [--reason "..."]     commercial operator
 *   pnpm commercial --reviewer <name> <command> [args]                platform readiness reviewer
 *   pnpm commercial admin <command> [args]                            database owner (local)
 *
 * Every operator and reviewer command runs on a connection authenticated as that person's own
 * login (op_local_<name> / rd_local_<name>). The database derives the audit identity from that
 * authentication; no command accepts an actor. Passwords are generated per run, held in memory
 * and never printed. Output contains identifiers, commercial records and counts only.
 */
import pg from "pg";

import { provisionLocalPersonalLogin } from "./lib/intake-credential.ts";
import { assertNotProduction, localSql, sqlLiteral } from "./lib/local-supabase.ts";

type Flags = Record<string, string>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME = /^[a-z0-9_]{2,30}$/;

function parse(argv: string[]): { pos: string[]; flags: Flags } {
  const pos: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) flags[a.slice(2)] = "true";
      else {
        flags[a.slice(2)] = next;
        i++;
      }
    } else pos.push(a);
  }
  return { pos, flags };
}

const dash = (v: string | undefined) => (v === undefined || v === "-" ? null : v);

function usage(): never {
  console.log(`Usage:
  pnpm commercial admin operator-add <name> "<Display name>"
  pnpm commercial admin operator-revoke <name> --reason "<why>"
  pnpm commercial admin reviewer-add <name> "<Display name>"
  pnpm commercial admin reviewer-revoke <name>

  pnpm commercial --as <name> whoami | orgs | plans | capabilities | changes [limit]
  pnpm commercial --as <name> buildings <org-slug>
  pnpm commercial --as <name> spaces <building>
  pnpm commercial --as <name> plan-version <key> <name> <unit_min|-> <unit_max|-> <list_ugx|-> <discount_pct> [--capabilities a,b] --reason "..."
  pnpm commercial --as <name> plan-publish <plan> <true|false> --reason "..."
  pnpm commercial --as <name> plan-retire <plan> --reason "..."
  pnpm commercial --as <name> agreement-create <org-slug> <monthly|annual> <starts_on> <ends_on|-> [--status setup|pilot|active] [--grace 30] [--export 90] [--notes "..."]
  pnpm commercial --as <name> agreement-status <agreement-id> <status> --reason "..."
  pnpm commercial --as <name> agreement-terminate <agreement-id> <date> --reason "..."
  pnpm commercial --as <name> agreements [org-slug]
  pnpm commercial --as <name> subscribe <agreement-id> <building> <plan> <units> <from> [until|-] [--price UGX] [--discount PCT] [--reason "..."]
  pnpm commercial --as <name> subscription-change <subscription-id> <plan> <units> <date> [--price UGX] [--discount PCT] --reason "..."
  pnpm commercial --as <name> subscription-end <subscription-id> <until> --reason "..."
  pnpm commercial --as <name> subscription-cancel <subscription-id> --reason "..."
  pnpm commercial --as <name> subscriptions <org-slug>
  pnpm commercial --as <name> classify <building> <space-id> <default|managed_unit|excluded|suite> [suite-key|-] --reason "..."
  pnpm commercial --as <name> capacity <building>
  pnpm commercial --as <name> capability-set <agreement-id> <key> <true|false> --reason "..."
  pnpm commercial --as <name> status <building>

  pnpm commercial --reviewer <name> buildings | status <building> | withdraw <building> --reason "..."
  pnpm commercial --reviewer <name> record <building> [--attest key="evidence reference" ...]

  <building> is a building id or "<org-slug>/<building name>". <plan> is a plan id or "<key>@<version>".`);
  process.exit(2);
}

function loginExists(login: string): boolean {
  return (
    localSql<{ n: number }>(
      `select count(*)::int as n from pg_catalog.pg_roles where rolname = ${sqlLiteral(login)}`,
    )[0]!.n > 0
  );
}

/** A revoked login has LOGIN disabled; provisioning must never silently re-enable it. */
function refuseRevoked(login: string) {
  const [r] = localSql<{ can: boolean }>(
    `select rolcanlogin as can from pg_catalog.pg_roles where rolname = ${sqlLiteral(login)}`,
  );
  if (r && !r.can) throw new Error(`${login} was revoked; register a new name`);
}

// ---------------------------------------------------------------------------
// Database owner (local administration): register and revoke personal logins.
// ---------------------------------------------------------------------------
function admin(pos: string[], flags: Flags) {
  assertNotProduction();
  const [cmd, name, display] = pos;
  if (!name || !NAME.test(name)) usage();
  if (cmd === "operator-add" || cmd === "reviewer-add") {
    const operator = cmd === "operator-add";
    const login = `${operator ? "op" : "rd"}_local_${name}`;
    refuseRevoked(login);
    const existed = loginExists(login);
    provisionLocalPersonalLogin(login, operator ? "commercial_gateway" : "readiness_gateway");
    const fn = operator ? "commercial.operator_register" : "readiness.reviewer_register";
    try {
      localSql(`select ${fn}(${sqlLiteral(login)}, ${sqlLiteral(display ?? name)})`);
    } catch (error) {
      // Already registered (re-running add only rotates the local password).
      if (!existed) throw error;
    }
    console.log(`${login}: personal login provisioned and registered (password not stored)`);
    return;
  }
  if (cmd === "operator-revoke" || cmd === "reviewer-revoke") {
    const operator = cmd === "operator-revoke";
    const login = `${operator ? "op" : "rd"}_local_${name}`;
    if (operator) {
      localSql(
        `select commercial.operator_deactivate(${sqlLiteral(login)}, ${sqlLiteral(flags.reason ?? "access revoked")})`,
      );
    } else {
      localSql(`select readiness.reviewer_deactivate(${sqlLiteral(login)})`);
    }
    // Refuse new connections, then end this login's existing sessions (only this login's).
    localSql(`alter role ${login} nologin`);
    const [t] = localSql<{ n: number }>(
      `select count(pg_catalog.pg_terminate_backend(pid))::int as n from pg_catalog.pg_stat_activity
        where usename = ${sqlLiteral(login)}`,
    );
    console.log(`${login}: deactivated, login disabled, ${t!.n} open session(s) ended`);
    return;
  }
  usage();
}

// ---------------------------------------------------------------------------
// Operator and reviewer commands, on the person's own authenticated connection.
// ---------------------------------------------------------------------------
async function connect(login: string, gateway: "commercial_gateway" | "readiness_gateway") {
  assertNotProduction();
  refuseRevoked(login);
  if (!loginExists(login)) {
    throw new Error(`${login} does not exist (pnpm commercial admin operator-add / reviewer-add)`);
  }
  const client = new pg.Client({ connectionString: provisionLocalPersonalLogin(login, gateway) });
  await client.connect();
  return client;
}

async function q<T extends pg.QueryResultRow = pg.QueryResultRow>(
  c: pg.Client,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await c.query<T>(sql, params)).rows;
}

async function orgId(c: pg.Client, slug: string): Promise<string> {
  const [o] = await q<{ id: string }>(
    c,
    "select id from commercial.organizations() where slug = $1",
    [slug],
  );
  if (!o) throw new Error(`unknown organisation ${slug}`);
  return o.id;
}

async function buildingId(c: pg.Client, ref: string): Promise<string> {
  if (UUID.test(ref)) return ref;
  const [slug, ...rest] = ref.split("/");
  const name = rest.join("/");
  const [b] = await q<{ id: string }>(
    c,
    "select id from commercial.buildings($1) where name = $2",
    [await orgId(c, slug ?? ""), name],
  );
  if (!b) throw new Error(`unknown building ${ref}`);
  return b.id;
}

async function planId(c: pg.Client, ref: string): Promise<string> {
  if (UUID.test(ref)) return ref;
  const [key, version] = ref.split("@");
  const [p] = await q<{ id: string }>(
    c,
    "select id from commercial.plans_list() where key = $1 and version = $2",
    [key, Number(version ?? "1")],
  );
  if (!p) throw new Error(`unknown plan ${ref}`);
  return p.id;
}

const num = (v: string | null | undefined) => (v == null ? null : Number(v));

async function operator(c: pg.Client, pos: string[], f: Flags) {
  const [cmd, a, b, d, e, g, h] = pos;
  const out = (rows: unknown) => console.log(JSON.stringify(rows, null, 2));
  switch (cmd) {
    case "whoami":
      return out(await q(c, "select * from commercial.whoami()"));
    case "orgs":
      return out(await q(c, "select * from commercial.organizations()"));
    case "buildings":
      return out(await q(c, "select * from commercial.buildings($1)", [await orgId(c, a!)]));
    case "spaces":
      return out(await q(c, "select * from commercial.spaces($1)", [await buildingId(c, a!)]));
    case "plans":
      return out(await q(c, "select * from commercial.plans_list()"));
    case "capabilities":
      return out(await q(c, "select * from commercial.capabilities_list()"));
    case "changes":
      return out(await q(c, "select * from commercial.changes_list($1)", [Number(a ?? 50)]));
    case "plan-version":
      return out(
        await q(c, "select commercial.plan_version_create($1,$2,$3,$4,$5,$6,$7,$8) as plan_id", [
          a,
          b,
          num(dash(d)),
          num(dash(e)),
          num(dash(g)),
          Number(h ?? 0),
          f.capabilities ? f.capabilities.split(",") : [],
          f.reason ?? null,
        ]),
      );
    case "plan-publish":
      await q(c, "select commercial.plan_set_published($1,$2,$3)", [
        await planId(c, a!),
        b === "true",
        f.reason ?? null,
      ]);
      return out({ ok: true });
    case "plan-retire":
      await q(c, "select commercial.plan_retire($1,$2)", [await planId(c, a!), f.reason ?? null]);
      return out({ ok: true });
    case "agreement-create":
      return out(
        await q(c, "select commercial.agreement_create($1,$2,$3,$4,$5,$6,$7,$8) as agreement_id", [
          await orgId(c, a!),
          b,
          d,
          dash(e),
          Number(f.grace ?? 30),
          Number(f.export ?? 90),
          f.status ?? "setup",
          f.notes ?? null,
        ]),
      );
    case "agreement-status":
      await q(c, "select commercial.agreement_set_status($1,$2,$3)", [a, b, f.reason ?? null]);
      return out({ ok: true });
    case "agreement-terminate":
      await q(c, "select commercial.agreement_terminate($1,$2,$3)", [a, b, f.reason ?? null]);
      return out({ ok: true });
    case "agreements":
      return out(
        await q(c, "select * from commercial.agreements_list($1)", [a ? await orgId(c, a) : null]),
      );
    case "subscribe":
      return out(
        await q(
          c,
          "select commercial.subscription_create($1,$2,$3,$4,$5,$6,$7,$8,$9) as subscription_id",
          [
            a,
            await buildingId(c, b!),
            await planId(c, d!),
            Number(e),
            g,
            dash(h),
            num(f.price),
            num(f.discount),
            f.reason ?? "subscription created",
          ],
        ),
      );
    case "subscription-change":
      return out(
        await q(
          c,
          "select commercial.subscription_change($1,$2,$3,$4,$5,$6,$7) as subscription_id",
          [a, await planId(c, b!), Number(d), e, num(f.price), num(f.discount), f.reason ?? null],
        ),
      );
    case "subscription-end":
      await q(c, "select commercial.subscription_end($1,$2,$3)", [a, b, f.reason ?? null]);
      return out({ ok: true });
    case "subscription-cancel":
      await q(c, "select commercial.subscription_cancel($1,$2)", [a, f.reason ?? null]);
      return out({ ok: true });
    case "subscriptions":
      return out(
        await q(c, "select * from commercial.subscriptions_list($1)", [await orgId(c, a!)]),
      );
    case "classify":
      await q(c, "select commercial.units_classify($1,$2,$3,$4,$5)", [
        await buildingId(c, a!),
        b,
        d,
        dash(e),
        f.reason ?? null,
      ]);
      return out({ ok: true });
    case "capacity":
      return out(
        (await q(c, "select commercial.capacity($1) as c", [await buildingId(c, a!)]))[0]!.c,
      );
    case "capability-set":
      await q(c, "select commercial.capability_set($1,$2,$3,$4)", [
        a,
        b,
        d === "true",
        f.reason ?? null,
      ]);
      return out({ ok: true });
    case "status":
      return out(
        (await q(c, "select commercial.building_status($1) as s", [await buildingId(c, a!)]))[0]!.s,
      );
    default:
      usage();
  }
}

async function reviewer(c: pg.Client, pos: string[], f: Flags, attest: string[]) {
  const [cmd, a] = pos;
  const out = (rows: unknown) => console.log(JSON.stringify(rows, null, 2));
  const building = async (ref: string) => {
    if (UUID.test(ref)) return ref;
    const [slug, ...rest] = ref.split("/");
    const [b] = await q<{ building_id: string }>(
      c,
      "select building_id from readiness.buildings() where organization_slug = $1 and building_name = $2",
      [slug, rest.join("/")],
    );
    if (!b) throw new Error(`unknown building ${ref}`);
    return b.building_id;
  };
  switch (cmd) {
    case "whoami":
      return out(await q(c, "select readiness.whoami() as login_name"));
    case "buildings":
      return out(await q(c, "select * from readiness.buildings()"));
    case "status":
      return out((await q(c, "select readiness.status($1) as s", [await building(a!)]))[0]!.s);
    case "withdraw":
      await q(c, "select readiness.withdraw($1,$2)", [await building(a!), f.reason ?? null]);
      return out({ ok: true });
    case "record": {
      const attestations: Record<string, { attested: boolean; evidence: string }> = {};
      for (const item of attest) {
        const i = item.indexOf("=");
        attestations[item.slice(0, i)] = { attested: true, evidence: item.slice(i + 1) };
      }
      return out(
        await q(c, "select readiness.record($1,$2::jsonb) as readiness_id", [
          await building(a!),
          JSON.stringify(attestations),
        ]),
      );
    }
    default:
      usage();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  // --attest may repeat; collect it before generic flag parsing.
  const attest: string[] = [];
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--attest" && argv[i + 1]) attest.push(argv[++i]!);
    else rest.push(argv[i]!);
  }
  const { pos, flags } = parse(rest);
  if (pos[0] === "admin") return admin(pos.slice(1), flags);
  const as = flags.as;
  const rv = flags.reviewer;
  if ((!as && !rv) || (as && !NAME.test(as)) || (rv && !NAME.test(rv))) usage();
  const client = as
    ? await connect(`op_local_${as}`, "commercial_gateway")
    : await connect(`rd_local_${rv}`, "readiness_gateway");
  try {
    if (as) await operator(client, pos, flags);
    else await reviewer(client, pos, flags, attest);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  const e = error as { code?: string; message?: string };
  console.error(`commercial: ${e.code ? `[${e.code}] ` : ""}${e.message ?? String(error)}`);
  process.exit(1);
});
