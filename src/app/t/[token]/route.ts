import { type NextRequest, NextResponse } from "next/server";

import { env } from "@/lib/env";
import { trackingLegacyPathAllowed } from "@/lib/env-schema";
import { intakeEnabled } from "@/lib/intake/db";
import { trackTicket } from "@/lib/intake/service";
import { isSecureDeployment, siteUrl } from "@/lib/security/deployment";
import {
  TRACKING_COOKIE,
  trackingCookieOptions,
  trackingHandle,
} from "@/lib/intake/tracking-session";

/**
 * RETIRED by TRACKING-001 (path-based tracking links). A request to /t/<token> is logged by any
 * platform in front of the app before this code runs, so the path form can't be made private.
 * Unless TRACKING_LEGACY_PATH=allow in a local or test environment, this route never looks at the credential: no database call, no cookie, the
 * same neutral redirect to the open-report page for every path. Production can't enable it
 * (env contract). Old credentials remain valid only until revoked or expired; staging revokes
 * them at cutover.
 *
 * Former behaviour, kept for local/test only: tracking link entry point (GEN-008 §14). Validates the `trk_` token once, stores it in an
 * HttpOnly cookie scoped to `/t/v/<handle>`, and redirects there so the token leaves the
 * address bar (and later history entries, bookmarks and screenshots). The redirect target is
 * built only from the derived handle — never from request input — so there is no open redirect.
 * This first request still carries the token: see docs/ARCHITECTURE.md §6.15 for what that
 * means for history and server logs.
 */
export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  if (!intakeEnabled()) return new NextResponse("Not found", { status: 404, headers: HEADERS });
  if (!trackingLegacyPathAllowed(env)) {
    // Neutral for every path (valid, invalid, revoked alike): the credential is never read.
    return NextResponse.redirect(new URL("/t?m=retired", siteUrl("/", env).origin), {
      status: 303,
      headers: HEADERS,
    });
  }
  const { token } = await params;
  const handle = trackingHandle(token);
  const origin = siteUrl("/", env).origin;
  if (!handle)
    return NextResponse.redirect(new URL("/t/unavailable", origin), {
      status: 303,
      headers: HEADERS,
    });

  const ticket = await trackTicket(token);
  if (ticket === null) {
    return NextResponse.redirect(new URL("/t/unavailable", origin), {
      status: 303,
      headers: HEADERS,
    });
  }
  // Valid (or the database was briefly unreachable: the view re-checks and shows the outage page).
  const response = NextResponse.redirect(new URL(`/t/v/${handle}`, origin), {
    status: 303,
    headers: HEADERS,
  });
  const secure = request.nextUrl.protocol === "https:" || isSecureDeployment(env);
  response.cookies.set(TRACKING_COOKIE, token, trackingCookieOptions(handle, secure));
  return response;
}
