import {
  backlogHealthy,
  deliveryEnabled,
  deliveryPool,
  queueHealth,
  schedulerAuthorized,
} from "@/lib/notifications/delivery";

/**
 * Notification backlog health (READINESS-001 WP2), for an uptime monitor that can send the
 * scheduler secret. 200 while the oldest due notification is younger than
 * NOTIFY_BACKLOG_ALERT_SECONDS and no lease is stuck; otherwise 503. Counts only.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request): Promise<Response> {
  if (!schedulerAuthorized(request.headers.get("authorization"))) {
    return Response.json({ status: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!deliveryEnabled()) {
    return Response.json({ status: "disabled" }, { status: 503, headers: NO_STORE });
  }
  try {
    const health = await queueHealth(await deliveryPool());
    const healthy = backlogHealthy(health);
    return Response.json(
      { status: healthy ? "ok" : "backlog", health },
      { status: healthy ? 200 : 503, headers: NO_STORE },
    );
  } catch {
    return Response.json({ status: "error" }, { status: 503, headers: NO_STORE });
  }
}
