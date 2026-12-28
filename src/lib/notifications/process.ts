/**
 * Outbox processing shared by the local worker and the scheduled endpoint (READINESS-001 WP1-WP2).
 * Relative imports only: this file also runs under Node's type stripping (scripts/notify-worker.ts).
 *
 * Guarantees (see docs/NOTIFICATION_PRODUCTION_PLAN.md and the WP1 migration):
 * - AT-LEAST-ONCE delivery, never exactly-once. A crash after the provider accepted a message and
 *   before mark_sent repeats it; the provider idempotency key (= outbox id) and X-Notification-Id
 *   let repeats be suppressed or recognised.
 * - Fencing: every render/mark call carries the claim token (the attempt number returned by
 *   notify.claim). A worker whose lease was taken over gets null back and records nothing.
 * - Retries: a message-specific failure uses one of the policy's delivery attempts; a
 *   provider-wide refusal (credentials, throttling, outage) is deferred without using one, so a
 *   service-wide problem cannot silently exhaust messages.
 * - Bounded: with a deadline, no batch is claimed that cannot be finished before it (batch size =
 *   time left / per-message budget), and no send starts after the deadline.
 * Output: counts only, never addresses or message content.
 */
import type { Pool } from "pg";

import type { NotificationProvider } from "./provider.ts";
import { renderEmail } from "./templates.ts";

type Claimed = { id: string; event_type: string; recipient_kind: string; attempts: number };
type Rendered = {
  recipient_email: string | null;
  event_type: string;
  recipient_kind: string;
  reference: string;
  building_name: string;
  location_label: string;
  category_label: string;
  public_body: string | null;
  retracted: boolean;
};

export type RunSummary = {
  claimed: number;
  sent: number;
  skipped: number;
  retry: number;
  failed: number;
  /** Of `retry`: rows deferred because of a provider-wide refusal (no delivery attempt used). */
  deferred: number;
  /** Rows whose lease was taken over by another worker before this one finished (fenced). */
  lost: number;
  /** Why the run ended. */
  stopped: "drained" | "deadline" | "provider-unavailable";
};

export type ProcessOptions = {
  /** Rows per claim (1-50). */
  batch?: number;
  /** Lease per claim; must exceed the time one batch can take. */
  leaseSeconds?: number;
  /** Absolute time (ms since epoch) after which no claim or send starts. */
  deadline?: number;
  /** Upper bound for one message (render + send + mark); the provider timeout plus margin. */
  perMessageMs?: number;
  /** Recipient policy. Non-production callers must keep the synthetic-only default. */
  recipientAllowed: (address: string) => boolean;
  /** Overridable clock for tests. */
  now?: () => number;
};

export async function processDue(
  pool: Pool,
  provider: NotificationProvider,
  options: ProcessOptions,
): Promise<RunSummary> {
  const now = options.now ?? Date.now;
  const batch = Math.max(1, Math.min(options.batch ?? 10, 50));
  const lease = options.leaseSeconds ?? 60;
  const perMessage = options.perMessageMs ?? 12_000;
  const summary: RunSummary = {
    claimed: 0,
    sent: 0,
    skipped: 0,
    retry: 0,
    failed: 0,
    deferred: 0,
    lost: 0,
    stopped: "drained",
  };
  const timeLeft = () => (options.deadline === undefined ? Infinity : options.deadline - now());

  for (;;) {
    // Claim only what can be finished before the deadline (and within one lease).
    const fits = Math.floor(Math.min(timeLeft(), lease * 1000) / perMessage);
    const size = Math.min(batch, fits);
    if (size < 1) {
      summary.stopped = "deadline";
      return summary;
    }
    const claimed = await pool.query<Claimed>("select * from notify.claim($1, $2)", [size, lease]);
    if (claimed.rows.length === 0) return summary;
    summary.claimed += claimed.rows.length;

    for (const [index, row] of claimed.rows.entries()) {
      const token = row.attempts;
      const rendered = (
        await pool.query<Rendered>("select * from notify.render($1, $2)", [row.id, token])
      ).rows[0];
      if (!rendered) {
        summary.lost++; // lease lapsed or taken over: the current claimant owns the outcome
        continue;
      }
      const skip = async (reason: string) => {
        const ok = (
          await pool.query<{ ok: boolean | null }>("select notify.mark_skipped($1, $2, $3) as ok", [
            row.id,
            token,
            reason,
          ])
        ).rows[0]?.ok;
        if (ok) summary.skipped++;
        else summary.lost++;
      };
      if (rendered.retracted) {
        await skip("public update retracted before delivery");
        continue;
      }
      if (!rendered.recipient_email) {
        await skip("no email address for recipient");
        continue;
      }
      if (!options.recipientAllowed(rendered.recipient_email)) {
        await skip("recipient refused by this environment's delivery policy");
        continue;
      }
      const email = renderEmail({
        eventType: rendered.event_type,
        recipientKind: rendered.recipient_kind,
        reference: rendered.reference,
        buildingName: rendered.building_name,
        locationLabel: rendered.location_label,
        categoryLabel: rendered.category_label,
        publicBody: rendered.public_body,
      });
      if (!email) {
        await skip("no template for this recipient");
        continue;
      }
      const result = await provider.send({
        to: rendered.recipient_email,
        subject: email.subject,
        text: email.text,
        notificationId: row.id,
      });
      if (result.accepted) {
        const ok = (
          await pool.query<{ ok: boolean | null }>("select notify.mark_sent($1, $2) as ok", [
            row.id,
            token,
          ])
        ).rows[0]?.ok;
        if (ok) summary.sent++;
        else summary.lost++;
        continue;
      }
      // Provider-wide refusal (credentials, throttling, outage, unreachable): defer this row and
      // the rest of the batch WITHOUT consuming delivery attempts, honour Retry-After, and stop
      // the run (one probe per run, no retry storm). The rows stay visible through queue_health.
      if (result.retry === "later-stop-run") {
        const defer = async (id: string, attempt: number, reason: string) => {
          const s = (
            await pool.query<{ s: string | null }>("select notify.defer($1, $2, $3, $4) as s", [
              id,
              attempt,
              reason,
              result.retryAfterSeconds ?? null,
            ])
          ).rows[0]?.s;
          if (s === "deferred") {
            summary.retry++;
            summary.deferred++;
          } else summary.lost++;
        };
        await defer(row.id, token, result.error);
        for (const rest of claimed.rows.slice(index + 1)) {
          await defer(rest.id, rest.attempts, "deferred: provider unavailable during this run");
        }
        summary.stopped = "provider-unavailable";
        return summary;
      }
      // Message-specific failure: consumes this attempt (terminal at once when permanent).
      const state = (
        await pool.query<{ s: string | null }>("select notify.mark_failed($1, $2, $3, $4) as s", [
          row.id,
          token,
          result.error,
          result.retry === "never",
        ])
      ).rows[0]?.s;
      if (state === "failed") summary.failed++;
      else if (state === "retry") summary.retry++;
      else summary.lost++;
    }
  }
}
