/**
 * ACTIVATION-001 restricted platform activation CLI (LOCAL ONLY in this phase; hosted use is part
 * of the unauthorised staging work).
 *
 *   pnpm activation --as <name> <command> [args]    platform activation operator (act_local_<name>)
 *   pnpm activation admin <command> [args]          database owner (local)
 *
 * Operator commands run on a connection authenticated as that person's own login; the database
 * takes the audit identity from that authentication and no command accepts an actor. Commercial
 * operators (op_) and customer administrators cannot run these functions. Passwords are generated
 * per run, held in memory and never printed.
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

function usage(): never {
  console.log(`Usage:
  pnpm activation admin operator-add <name> "<Display name>"
  pnpm activation admin operator-revoke <name> --reason "<why>"
  pnpm activation admin deployment-set <local|staging|production> <enforce|observe> --reason "<why>"
  pnpm activation admin deployment

  pnpm activation --as <name> whoami | buildings
  pnpm activation --as <name> status <building>
  pnpm activation --as <name> history <building>
  pnpm activation --as <name> activate <building> --reason "..."
  pnpm activation --as <name> deactivate <building> --planned --reason "..." --customer-authorization "<ref>" --offboarding "<ref>"
  pnpm activation --as <name> deactivate <building> --emergency --reason "..." --incident "<ref>"

  <building> is "<org-slug>/<building name>" or "<org-id>/<building-id>".
  Production never accepts observe. Deactivation never revokes location codes or deletes data.`);
  process.exit(2);
}

function loginState(login: string): "missing" | "revoked" | "ok" {
  const [r] = localSql<{ can: boolean }>(
    `select rolcanlogin as can from pg_catalog.pg_roles where rolname = ${sqlLiteral(login)}`,
  );
  return !r ? "missing" : r.can ? "ok" : "revoked";
}

// ---------------------------------------------------------------------------
// Database owner (local administration)
// ---------------------------------------------------------------------------
function admin(pos: string[], flags: Flags) {
  assertNotProduction();
  const [cmd, a, b] = pos;
  const out = (rows: unknown) => console.log(JSON.stringify(rows, null, 2));
  if (cmd === "deployment") {
    return out(localSql("select * from activation.deployment_current()")[0]);
  }
  if (cmd === "deployment-set") {
    if (!a || !b || !flags.reason) usage();
    localSql(
      `select activation.deployment_configure(${sqlLiteral(a)}, ${sqlLiteral(b)}, ${sqlLiteral(flags.reason)})`,
    );
    return out(localSql("select * from activation.deployment_current()")[0]);
  }
  if (!a || !NAME.test(a)) usage();
  const login = `act_local_${a}`;
  if (cmd === "operator-add") {
    const state = loginState(login);
    if (state === "revoked") throw new Error(`${login} was revoked; register a new name`);
    provisionLocalPersonalLogin(login, "activation_gateway");
    try {
      localSql(`select activation.operator_register(${sqlLiteral(login)}, ${sqlLiteral(b ?? a)})`);
    } catch (error) {
      if (state === "missing") throw error; // already registered: add only rotates the password
    }
    console.log(`${login}: personal login provisioned and registered (password not stored)`);
    return;
  }
  if (cmd === "operator-revoke") {
    localSql(
      `select activation.operator_deactivate(${sqlLiteral(login)}, ${sqlLiteral(flags.reason ?? "access revoked")})`,
    );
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
// Operator commands, on the person's own authenticated connection
// ---------------------------------------------------------------------------
async function q<T extends pg.QueryResultRow = pg.QueryResultRow>(
  c: pg.Client,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await c.query<T>(sql, params)).rows;
}

async function building(c: pg.Client, ref: string | undefined): Promise<[string, string]> {
  if (!ref) usage();
  const [first, ...rest] = ref.split("/");
  const second = rest.join("/");
  if (first && UUID.test(first) && UUID.test(second)) return [first, second];
  const [b] = await q<{ organization_id: string; building_id: string }>(
    c,
    "select organization_id, building_id from activation.buildings() where organization_slug = $1 and building_name = $2",
    [first, second],
  );
  if (!b) throw new Error(`unknown building ${ref}`);
  return [b.organization_id, b.building_id];
}

async function operator(c: pg.Client, pos: string[], f: Flags) {
  const [cmd, ref] = pos;
  const out = (rows: unknown) => console.log(JSON.stringify(rows, null, 2));
  switch (cmd) {
    case "whoami":
      return out(await q(c, "select activation.whoami() as login_name"));
    case "buildings":
      return out(await q(c, "select * from activation.buildings()"));
    case "status":
      return out(
        (await q(c, "select activation.status($1, $2) as s", await building(c, ref)))[0]!.s,
      );
    case "history":
      return out(await q(c, "select * from activation.history($1, $2)", await building(c, ref)));
    case "activate":
      return out(
        (
          await q(c, "select activation.activate($1, $2, $3) as r", [
            ...(await building(c, ref)),
            f.reason ?? null,
          ])
        )[0]!.r,
      );
    case "deactivate": {
      const kind = f.planned ? "planned" : f.emergency ? "emergency_security" : null;
      if (!kind || (f.planned && f.emergency)) usage();
      return out(
        (
          await q(c, "select activation.deactivate($1, $2, $3, $4, $5, $6, $7) as r", [
            ...(await building(c, ref)),
            kind,
            f.reason ?? null,
            f["customer-authorization"] ?? null,
            f.offboarding ?? null,
            f.incident ?? null,
          ])
        )[0]!.r,
      );
    }
    default:
      usage();
  }
}

async function main() {
  const { pos, flags } = parse(process.argv.slice(2));
  if (pos[0] === "admin") return admin(pos.slice(1), flags);
  const as = flags.as;
  if (!as || !NAME.test(as)) usage();
  assertNotProduction();
  const login = `act_local_${as}`;
  const state = loginState(login);
  if (state !== "ok") {
    throw new Error(
      state === "revoked"
        ? `${login} was revoked`
        : `${login} does not exist (pnpm activation admin operator-add)`,
    );
  }
  const client = new pg.Client({
    connectionString: provisionLocalPersonalLogin(login, "activation_gateway"),
  });
  await client.connect();
  try {
    await operator(client, pos, flags);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  const e = error as { code?: string; message?: string; detail?: string };
  console.error(`activation: ${e.code ? `[${e.code}] ` : ""}${e.message ?? String(error)}`);
  if (e.code === "AC001" && e.detail) console.error(JSON.stringify(JSON.parse(e.detail), null, 2));
  process.exit(1);
});
