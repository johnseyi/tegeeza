import "server-only";

import { databaseConnectionConfig } from "@/lib/db-tls";
import { Pool } from "pg";

import { env } from "@/lib/env";
import { isHostedEnvironment, maintenanceJobsAllowed } from "@/lib/env-schema";

/** TLS for this pool (src/lib/db-tls.ts). A bad configuration fails closed, without details. */
function tlsConfig(url: string) {
  try {
    return databaseConnectionConfig({
      url,
      caCert: env.DATABASE_CA_CERT,
      hosted: isHostedEnvironment(env),
    });
  } catch {
    throw new MaintenanceUnavailableError("Database TLS is not configured");
  }
}

/**
 * Scheduled housekeeping (READINESS-001 amendment). Connects as a LOGIN role whose ONLY
 * membership is maintenance_gateway (EXECUTE on intake.cleanup(interval), nothing else). The
 * identity is verified once per instance and anything else fails closed. Never the service role.
 */
export class MaintenanceUnavailableError extends Error {
  override readonly name = "MaintenanceUnavailableError";
}

let pool: Pool | null = null;
let verified: Promise<void> | null = null;

export function maintenanceEnabled(): boolean {
  return maintenanceJobsAllowed(env);
}

export async function maintenancePool(): Promise<Pool> {
  if (!env.MAINTENANCE_DATABASE_URL) throw new MaintenanceUnavailableError("Not configured");
  if (!pool) {
    pool = new Pool({
      ...tlsConfig(env.MAINTENANCE_DATABASE_URL),
      max: 1,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 10_000,
      query_timeout: 30_000,
      application_name: "maintenance-endpoint",
      allowExitOnIdle: true,
    });
    pool.on("error", () => {
      // Never log the error object: it can carry connection details.
    });
  }
  const p = pool;
  verified ??= verifyIdentity(p).catch((error: unknown) => {
    verified = null;
    throw error;
  });
  await verified;
  return p;
}

async function verifyIdentity(p: Pool): Promise<void> {
  const { rows } = await p.query<{
    is_member: boolean;
    other_gateways: boolean;
    superuser: boolean;
    bypass: boolean;
    reads_tickets: boolean;
    reads_buckets: boolean;
  }>(
    `select pg_has_role(current_user, 'maintenance_gateway', 'member') as is_member,
            (pg_has_role(current_user, 'intake_gateway', 'member')
              or pg_has_role(current_user, 'notify_gateway', 'member')) as other_gateways,
            r.rolsuper as superuser, r.rolbypassrls as bypass,
            has_table_privilege(current_user, 'public.tickets', 'select') as reads_tickets,
            has_table_privilege(current_user, 'intake.rate_limit_buckets', 'select') as reads_buckets
       from pg_roles r where r.rolname = current_user`,
  );
  const r = rows[0];
  if (
    !r ||
    !r.is_member ||
    r.other_gateways ||
    r.superuser ||
    r.bypass ||
    r.reads_tickets ||
    r.reads_buckets
  ) {
    throw new MaintenanceUnavailableError("The maintenance connection is not the restricted login");
  }
}

/** Runs the approved housekeeping (default retention: two days). Returns rows removed. */
export async function runCleanup(p: Pool): Promise<number> {
  const { rows } = await p.query<{ n: number }>("select intake.cleanup() as n");
  return rows[0]?.n ?? 0;
}
