import { type NextRequest, NextResponse } from "next/server";

import { renderTrackingOpen } from "@/features/guest/lite-html";
import { env } from "@/lib/env";
import { intakeEnabled } from "@/lib/intake/db";
import { openTracking } from "@/lib/intake/service";
import { parseTrackingCode } from "@/lib/intake/tracking-link";
import { trackingPageHeaders } from "@/lib/intake/tracking-page";
import {
  isSameOriginRequest,
  TRACKING_COOKIE,
  trackingCookieOptions,
  trackingHandle,
} from "@/lib/intake/tracking-session";
import { sourceKey } from "@/lib/intake/tokens";
import { isSecureDeployment, siteUrl } from "@/lib/security/deployment";

/**
 * TRACKING-001: POST /t/open exchanges a tracking credential sent in the REQUEST BODY (from the
 * fragment by /tracking-open.js, from the confirmation page's native form, or typed/pasted into
 * the manual form) for the existing DEC-049 session: HttpOnly cookie scoped to /t/v/<handle>,
 * then the token-free page /t/v/<handle>. The credential never appears in a path, query string,
 * redirect location or response body, and is never logged (the body is not logged anywhere).
 *
 * - Same-origin requests only (Origin / Sec-Fetch-Site), like the other guest POSTs.
 * - Validity, revocation and expiry are checked by intake.open_tracking, which also counts failed
 *   attempts per source; a valid credential is never blocked.
 * - The script asks for JSON (Accept: application/json) so it can retry a network failure while
 *   holding the credential in memory; native forms get a 303 or the page again with a message.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 4096;

export async function POST(request: NextRequest) {
  if (!intakeEnabled()) return new NextResponse("Not found", { status: 404 });
  const secureDeployment = isSecureDeployment(env);
  if (!isSameOriginRequest(request.headers, env.NEXT_PUBLIC_SITE_URL, secureDeployment)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const wantsJson = (request.headers.get("accept") ?? "").includes("application/json");
  const answer = (outcome: "invalid" | "rate_limited" | "unavailable", status: number) =>
    wantsJson
      ? NextResponse.json(
          { ok: false, outcome },
          { status, headers: trackingPageHeaders("application/json") },
        )
      : new NextResponse(renderTrackingOpen({ message: outcome }), {
          status,
          headers: trackingPageHeaders(),
        });

  // A declared, small body only: requests without Content-Length (chunked) are refused before
  // anything is read, so the body can never be read unbounded.
  const length = Number(request.headers.get("content-length") ?? "NaN");
  if (!Number.isFinite(length)) return answer("invalid", 411);
  if (length > MAX_BODY_BYTES) return answer("invalid", 413);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return answer("invalid", 400);
  }
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : null;
  };
  // The hidden field (script, confirmation page) wins over what was typed into the manual form.
  const token = parseTrackingCode(field("code") || field("entered"));
  if (!token || !env.INTAKE_SOURCE_SECRET) return answer("invalid", 404);

  const outcome = await openTracking(
    token,
    sourceKey(request.headers, {
      trustedHeader: env.INTAKE_TRUSTED_IP_HEADER,
      secret: env.INTAKE_SOURCE_SECRET,
    }),
  );
  if (outcome === "rate_limited") return answer("rate_limited", 429);
  if (outcome === "error") return answer("unavailable", 503);
  const handle = outcome === "ok" ? trackingHandle(token) : null;
  if (!handle) return answer("invalid", 404);

  const secureCookie = request.nextUrl.protocol === "https:" || secureDeployment;
  const response = wantsJson
    ? NextResponse.json({ ok: true, handle }, { headers: trackingPageHeaders("application/json") })
    : NextResponse.redirect(new URL(`/t/v/${handle}`, siteUrl("/", env).origin), {
        status: 303,
        headers: trackingPageHeaders(),
      });
  response.cookies.set(TRACKING_COOKIE, token, trackingCookieOptions(handle, secureCookie));
  return response;
}
