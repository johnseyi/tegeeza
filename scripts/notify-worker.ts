/**
 * Local notification worker (GEN-009 §12). LOCAL ONLY, synthetic data only.
 *
 *   node scripts/notify-worker.ts --once     # deliver everything due, then exit
 *   node scripts/notify-worker.ts            # keep polling (Ctrl+C to stop)
 *
 * - Database access: a fresh least-privilege login that is a member of `notify_gateway` only
 *   (it can call notify.claim/render/mark_* and nothing else). Identity is verified before use.
 * - Delivery: provider-neutral interface; the only implementation is Mailpit on loopback.
 * - Safety: refuses production, non-loopback mail endpoints and non-synthetic recipients.
 * - Reliability: claims use leases with SKIP LOCKED (several workers are safe); a worker that
 *   stops mid-delivery leaves a lease that expires and the row is retried, up to the maximum
 *   number of attempts. Every call after the claim carries the claim token, so a worker whose
 *   lease was taken over records nothing (WP1 fencing). Delivery is at-least-once: a crash after
 *   the provider accepted a message but before it was marked sent can send it again (the
 *   X-Notification-Id header identifies duplicates).
 * Output: counts only — never addresses or message content.
 */
import pg from "pg";

import {
  isSyntheticAddress,
  MailpitProvider,
  type NotificationProvider,
} from "../src/lib/notifications/provider.ts";
import { processDue as processOutbox, type RunSummary } from "../src/lib/notifications/process.ts";
import { provisionLocalNotifyLogin } from "./lib/intake-credential.ts";
import { assertNotProduction, readLocalStatus } from "./lib/local-supabase.ts";

const BATCH = 10;
const LEASE_SECONDS = Number(process.env.NOTIFY_LEASE_SECONDS ?? "60");
const POLL_MS = 2_000;
const FROM = "notifications@example.test";

export type { RunSummary };

async function verifyIdentity(pool: pg.Pool) {
  const { rows } = await pool.query<{
    user: string;
    is_member: boolean;
    superuser: boolean;
    bypass: boolean;
    reads_tickets: boolean;
    reads_outbox: boolean;
  }>(
    `select current_user as user,
            pg_has_role(current_user, 'notify_gateway', 'member') as is_member,
            r.rolsuper as superuser, r.rolbypassrls as bypass,
            has_table_privilege(current_user, 'public.tickets', 'select') as reads_tickets,
            has_table_privilege(current_user, 'notify.outbox', 'select') as reads_outbox
       from pg_roles r where r.rolname = current_user`,
  );
  const r = rows[0];
  if (!r || !r.is_member || r.superuser || r.bypass || r.reads_tickets || r.reads_outbox) {
    throw new Error("Refusing to run: the worker connection is not the restricted notify login.");
  }
}

/**
 * Deliver everything due (local worker policy: synthetic recipients only, Mailpit only). The
 * processing itself, including lease fencing, is shared with the scheduled endpoint.
 */
export function processDue(pool: pg.Pool, provider: NotificationProvider): Promise<RunSummary> {
  return processOutbox(pool, provider, {
    batch: BATCH,
    leaseSeconds: LEASE_SECONDS,
    recipientAllowed: isSyntheticAddress,
  });
}

async function main() {
  assertNotProduction();
  readLocalStatus(); // the local stack must be running (loopback only)
  const once = process.argv.includes("--once");
  const provider = new MailpitProvider(process.env.MAILPIT_URL ?? "http://127.0.0.1:54324", FROM);
  const pool = new pg.Pool({
    connectionString: provisionLocalNotifyLogin(),
    max: 2,
    application_name: "notify-worker",
    connectionTimeoutMillis: 5_000,
  });
  try {
    await verifyIdentity(pool);
    let stop = false;
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (stop = true));
    do {
      const s = await processDue(pool, provider);
      if (s.claimed > 0 || once) {
        console.log(
          `[notify-worker] claimed ${s.claimed}, sent ${s.sent}, skipped ${s.skipped}, retry ${s.retry}, failed ${s.failed}, lost ${s.lost}`,
        );
      }
      if (!once && !stop) await new Promise((r) => setTimeout(r, POLL_MS));
    } while (!once && !stop);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!)) {
  main().catch((error: unknown) => {
    console.error(`[notify-worker] ${error instanceof Error ? error.message : "failed"}`);
    process.exit(1);
  });
}
