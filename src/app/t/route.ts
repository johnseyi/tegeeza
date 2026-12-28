import { type NextRequest, NextResponse } from "next/server";

import { renderTrackingOpen } from "@/features/guest/lite-html";
import { intakeEnabled } from "@/lib/intake/db";
import { isTrackingPageMessage, trackingPageHeaders } from "@/lib/intake/tracking-page";

/**
 * TRACKING-001: GET /t serves the page behind every private tracking link (`/t#trk_…`). The
 * credential is in the fragment, so it never reaches this server; the page is identical for
 * everyone and contains no credential. /tracking-open.js exchanges the fragment through
 * POST /t/open; without JavaScript the page's form is the way in.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: NextRequest) {
  if (!intakeEnabled()) return new NextResponse("Not found", { status: 404 });
  // ?m=… is a non-secret outcome code set by the script after a refused exchange.
  const m = request.nextUrl.searchParams.get("m");
  return new NextResponse(renderTrackingOpen(isTrackingPageMessage(m) ? { message: m } : {}), {
    status: 200,
    headers: trackingPageHeaders(),
  });
}
