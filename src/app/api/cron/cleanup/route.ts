import { schedulerAuthorized } from "@/lib/notifications/delivery";
import { maintenanceEnabled, maintenancePool, runCleanup } from "@/lib/maintenance";
import { redactText } from "@/lib/security/redact";

/**
 * Scheduled housekeeping (READINESS-001 amendment), called daily by the platform scheduler with
 * "Authorization: Bearer <CRON_SECRET>". Runs the approved intake.cleanup() (expired rate-limit
 * windows only) through the restricted maintenance login and returns a count only.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request): Promise<Response> {
  if (!schedulerAuthorized(request.headers.get("authorization"))) {
    return Response.json({ status: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!maintenanceEnabled()) {
    return Response.json({ status: "disabled" }, { status: 503, headers: NO_STORE });
  }
  try {
    const deleted = await runCleanup(await maintenancePool());
    return Response.json({ status: "ok", deleted }, { headers: NO_STORE });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    const code =
      error && typeof error === "object" && "code" in error ? String(error.code) : undefined;
    console.error(
      `[maintenance-endpoint] cleanup failed: ${redactText(name)}${code ? ` (${code})` : ""}`,
    );
    return Response.json({ status: "error" }, { status: 500, headers: NO_STORE });
  }
}
