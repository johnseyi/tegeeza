import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

import { databaseConnectionConfig } from "@/lib/db-tls";
import { Pool } from "pg";

import { env } from "@/lib/env";
import { isHostedEnvironment, notificationDeliveryAllowed } from "@/lib/env-schema";

import { isSyntheticAddress, MailpitProvider, type NotificationProvider } from "./provider";
import { ResendProvider } from "./resend";

/** TLS for this pool (src/lib/db-tls.ts). A bad configuration fails closed, without details. */
function tlsConfig(url: string) {
  try {
    return databaseConnectionConfig({
      url,
      caCert: env.DATABASE_CA_CERT,
      hosted: isHostedEnvironment(env),
    });
  } catch {
    throw new DeliveryUnavailableError("Database TLS is not configured");
  }
}

/**
 * Server-only wiring for scheduled notification delivery (READINESS-001 WP2).
 *
 * - Database: a LOGIN role whose only membership is notify_gateway (EXECUTE on the fenced
 *   notify.* interface; no table privileges, no BYPASSRLS). Identity is verified once per
 *   instance and anything else fails closed. Never the service role.
 * - Scheduler authentication: "Authorization: Bearer <CRON_SECRET>", compared in constant time.
 *   Missing configuration fails closed.
 * - Recipients: outside production only synthetic addresses are ever delivered (RFC 2606).
 */

export class DeliveryUnavailableError extends Error {
  override readonly name = "DeliveryUnavailableError";
}

let pool: Pool | null = null;
let verified: Promise<void> | null = null;

/** Delivery is on: configured AND not an ordinary preview (previews never send email). */
export function deliveryEnabled(): boolean {
  return notificationDeliveryAllowed(env);
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** True only for "Bearer <CRON_SECRET>"; constant time; false when no secret is configured. */
export function schedulerAuthorized(header: string | null): boolean {
  const secret = env.CRON_SECRET;
  if (!secret || !header) return false;
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

export function recipientPolicy(): (address: string) => boolean {
  return env.APP_ENV === "production" ? () => true : isSyntheticAddress;
}

export function deliveryProvider(): NotificationProvider {
  switch (env.NOTIFY_DELIVERY) {
    case "mailpit":
      return new MailpitProvider(env.MAILPIT_URL, env.NOTIFY_FROM ?? "notifications@example.test");
    case "resend":
      return new ResendProvider(env.RESEND_API_KEY ?? "", env.NOTIFY_FROM ?? "");
    default:
      throw new DeliveryUnavailableError("Notification delivery is off");
  }
}

export async function deliveryPool(): Promise<Pool> {
  if (!env.NOTIFY_DATABASE_URL) throw new DeliveryUnavailableError("Delivery is not configured");
  if (!pool) {
    pool = new Pool({
      ...tlsConfig(env.NOTIFY_DATABASE_URL),
      max: 2,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 10_000,
      query_timeout: 8_000,
      application_name: "notify-endpoint",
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
    superuser: boolean;
    bypass: boolean;
    reads_tickets: boolean;
    reads_outbox: boolean;
  }>(
    `select pg_has_role(current_user, 'notify_gateway', 'member') as is_member,
            r.rolsuper as superuser, r.rolbypassrls as bypass,
            has_table_privilege(current_user, 'public.tickets', 'select') as reads_tickets,
            has_table_privilege(current_user, 'notify.outbox', 'select') as reads_outbox
       from pg_roles r where r.rolname = current_user`,
  );
  const r = rows[0];
  if (!r || !r.is_member || r.superuser || r.bypass || r.reads_tickets || r.reads_outbox) {
    throw new DeliveryUnavailableError(
      "The delivery connection is not the restricted notify login",
    );
  }
}

export type QueueHealth = {
  due: number;
  oldest_due_seconds: number;
  /** Age of the oldest notification not yet delivered (queued, retrying or sending). */
  oldest_pending_seconds: number;
  sending: number;
  expired_leases: number;
  retrying: number;
  /** Retrying because of a provider-wide refusal (no delivery attempt used). */
  deferred: number;
  failed_last_24h: number;
  failed_total: number;
};

export async function queueHealth(p: Pool): Promise<QueueHealth> {
  const { rows } = await p.query<QueueHealth>("select * from notify.queue_health()");
  return rows[0]!;
}

/**
 * Healthy when no notification has been waiting longer than the alert threshold (measured from
 * creation, so a long provider-wide deferral is never hidden) and no lease is stuck.
 */
export function backlogHealthy(h: QueueHealth): boolean {
  return h.oldest_pending_seconds < env.NOTIFY_BACKLOG_ALERT_SECONDS && h.expired_leases === 0;
}
