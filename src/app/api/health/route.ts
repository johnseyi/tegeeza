export const dynamic = "force-dynamic";

/** Liveness probe. Reports no configuration, versions or secrets. */
export function GET() {
  return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
