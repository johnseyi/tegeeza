import "server-only";

import { databaseConnectionConfig } from "@/lib/db-tls";
import { Pool, type PoolClient } from "pg";

import { env } from "@/lib/env";
import { guestReportingAllowed, isHostedEnvironment } from "@/lib/env-schema";
import { redactText } from "@/lib/security/redact";

/** TLS for this pool (src/lib/db-tls.ts). A bad configuration fails closed, without details. */
function tlsConfig(url: string) {
  try {
    return databaseConnectionConfig({
      url,
      caCert: env.DATABASE_CA_CERT,
      hosted: isHostedEnvironment(env),
    });
  } catch {
    throw new IntakeUnavailableError("Database TLS is not configured");
  }
}

/**
 * Server-only connection for guest intake (DEC-004 Option A, GEN-007 §3).
 *
 * - Connects as a per-environment LOGIN role whose ONLY membership is `intake_gateway`
 *   (EXECUTE on intake.resolve_location / submit_report / track; no table privileges,
 *   no BYPASSRLS, cannot SET ROLE). Never the service role; there is no fallback.
 * - The identity is verified on first use; anything else fails closed.
 * - Bounded pool, connect/idle timeouts, per-query timeout (the role also has
 *   statement_timeout / idle_in_transaction_session_timeout set server-side).
 * - Parameterised queries only, no named prepared statements, no session state: compatible
 *   with transaction-mode poolers (PgBouncer/Supavisor) — still to be verified on the hosted
 *   pooler before production (docs/M2_GUEST_INTAKE.md §1).
 * - Errors never include the connection string or parameters.
 */

export class IntakeUnavailableError extends Error {
  override readonly name = "IntakeUnavailableError";
}

let pool: Pool | null = null;
let verified: Promise<void> | null = null;

/** Guest reporting is on: its flag is set AND this is not an ordinary preview (WP4). */
export function intakeEnabled(): boolean {
  return guestReportingAllowed(env);
}

function getPool(): Pool {
  if (!env.INTAKE_DATABASE_URL) throw new IntakeUnavailableError("Intake is not configured");
  if (!pool) {
    pool = new Pool({
      ...tlsConfig(env.INTAKE_DATABASE_URL),
      max: env.INTAKE_DB_POOL_MAX,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 10_000,
      query_timeout: 8_000,
      application_name: "guest-intake",
      allowExitOnIdle: true,
    });
    pool.on("error", () => {
      // Idle-client errors (e.g. server restart). Never log the error object: it can carry
      // connection details. The next checkout reconnects.
    });
  }
  return pool;
}

export type IdentityReport = {
  role: string;
  superuser: boolean;
  bypassRls: boolean;
  memberOf: string[];
  canReadTickets: boolean;
};

/** Reads what the database thinks this connection is allowed to be. */
export async function inspectIdentity(client: PoolClient): Promise<IdentityReport> {
  const { rows } = await client.query<{
    role: string;
    superuser: boolean;
    bypass_rls: boolean;
    member_of: string[];
    can_read_tickets: boolean;
  }>(`
    select current_user::text as role,
           r.rolsuper as superuser,
           r.rolbypassrls as bypass_rls,
           coalesce(array(select g.rolname::text from pg_auth_members m join pg_roles g on g.oid = m.roleid
                          where m.member = r.oid order by 1), '{}') as member_of,
           has_table_privilege(current_user, 'public.tickets', 'SELECT') as can_read_tickets
    from pg_roles r where r.rolname = current_user`);
  const row = rows[0];
  if (!row) throw new IntakeUnavailableError("Intake identity could not be read");
  return {
    role: row.role,
    superuser: row.superuser,
    bypassRls: row.bypass_rls,
    memberOf: row.member_of,
    canReadTickets: row.can_read_tickets,
  };
}

/** The only acceptable identity: no superuser/BYPASSRLS, member of intake_gateway only, no reads. */
export function isRestrictedIdentity(report: IdentityReport): boolean {
  return (
    !report.superuser &&
    !report.bypassRls &&
    report.memberOf.length === 1 &&
    report.memberOf[0] === "intake_gateway" &&
    !report.canReadTickets &&
    report.role !== "postgres" &&
    report.role !== "intake_gateway"
  );
}

async function verifyOnce(): Promise<void> {
  if (!verified) {
    verified = (async () => {
      const client = await getPool().connect();
      try {
        const report = await inspectIdentity(client);
        if (!isRestrictedIdentity(report)) {
          throw new IntakeUnavailableError("Intake connection is not the restricted gateway role");
        }
      } finally {
        client.release();
      }
    })().catch((error: unknown) => {
      verified = null; // retry verification next time; never proceed unverified
      throw error instanceof IntakeUnavailableError
        ? error
        : new IntakeUnavailableError("Intake database is unavailable");
    });
  }
  return verified;
}

/** Runs one intake function call on a verified, restricted connection. */
export async function intakeQuery<Row extends Record<string, unknown>>(
  sql: string,
  params: unknown[],
): Promise<Row[]> {
  await verifyOnce();
  const result = await getPool().query<Row>(sql, params);
  return result.rows;
}

/** Postgres SQLSTATE of an intake error, if any (never the message — it may contain values). */
export function sqlState(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/** Safe diagnostic line (development only); strips tokens and never includes params. */
export function intakeDiagnostic(context: string, error: unknown): void {
  if (isHostedEnvironment(env)) {
    console.error("[intake-error]", JSON.stringify({ context, code: sqlState(error) ?? "none" }));
    return;
  }
  const message = error instanceof Error ? redactText(error.message).slice(0, 200) : "";
  const safe = message.replace(/postgres(ql)?:\/\/\S+/g, "[connection-string]");
  console.error(
    "[intake-error]",
    JSON.stringify({ context, code: sqlState(error) ?? "none", detail: safe }),
  );
}
