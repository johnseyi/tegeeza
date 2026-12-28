import { processDue } from "@/lib/notifications/process";
import {
  backlogHealthy,
  deliveryEnabled,
  deliveryPool,
  deliveryProvider,
  queueHealth,
  recipientPolicy,
  schedulerAuthorized,
} from "@/lib/notifications/delivery";
import { redactText } from "@/lib/security/redact";

/**
 * Scheduled notification delivery (READINESS-001 WP2). Called every minute by the platform
 * scheduler with "Authorization: Bearer <CRON_SECRET>". Processes the durable outbox within a
 * fixed time budget and returns counts only (never addresses, content or identifiers).
 *
 * - Bounded: the function may run 60 s; no claim or send starts after 45 s, and each claim is
 *   sized to the time left. Leases (75 s) outlive the function, so a run killed by the platform
 *   is recovered by the next run after its leases expire (bounded by max attempts).
 * - Overlapping runs are safe (SKIP LOCKED claims, fenced outcomes).
 * - At-least-once delivery; the provider idempotency key is the outbox id.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const BUDGET_MS = 45_000;
const LEASE_SECONDS = 75;
const PER_MESSAGE_MS = 10_000;
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request): Promise<Response> {
  const started = Date.now();
  if (!schedulerAuthorized(request.headers.get("authorization"))) {
    return Response.json({ status: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!deliveryEnabled()) {
    return Response.json({ status: "disabled" }, { status: 503, headers: NO_STORE });
  }
  try {
    const pool = await deliveryPool();
    const summary = await processDue(pool, deliveryProvider(), {
      batch: 10,
      leaseSeconds: LEASE_SECONDS,
      perMessageMs: PER_MESSAGE_MS,
      deadline: started + BUDGET_MS,
      recipientAllowed: recipientPolicy(),
    });
    const health = await queueHealth(pool);
    return Response.json(
      { status: "ok", summary, health, healthy: backlogHealthy(health), ms: Date.now() - started },
      { headers: NO_STORE },
    );
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    const code =
      error && typeof error === "object" && "code" in error ? String(error.code) : undefined;
    console.error(`[notify-endpoint] run failed: ${redactText(name)}${code ? ` (${code})` : ""}`);
    return Response.json({ status: "error" }, { status: 500, headers: NO_STORE });
  }
}
