import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { env } from "@/lib/env";
import { isSecureDeployment } from "@/lib/security/deployment";
import { intakeEnabled } from "@/lib/intake/db";
import { TRACKING_ACTIONS, trackingAction } from "@/lib/intake/service";
import {
  isHandle,
  isSameOriginRequest,
  TRACKING_COOKIE,
  tokenForHandle,
  verifyTrackingCsrf,
} from "@/lib/intake/tracking-session";

/**
 * State-changing tracking actions (GEN-009 §6–§7, §10): confirm a resolution, reject it, or
 * request reopening. POST only (GET never changes state). Every request must pass, in order:
 *   1. the guest-reporting flag;
 *   2. same-origin (Origin header required and equal to the site; Sec-Fetch-Site same-origin);
 *   3. the path-scoped capability cookie, which must derive exactly this handle (no cross-ticket use);
 *   4. a CSRF token bound to this handle AND this capability;
 *   5. input validation;
 *   6. the database: capability not revoked or expired, per-capability rate limit, and the
 *      ticket still in the status the page showed (duplicates and races become "stale").
 * The response is a 303 back to the tracking page with a fixed outcome code — never content
 * from the request, never the token.
 */
export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

const formSchema = z.object({
  action: z.enum(TRACKING_ACTIONS),
  expected: z.enum(["resolved", "closed"]),
  csrf: z.string().min(10).max(100),
  reason: z
    .string()
    .trim()
    .max(1000)
    .transform((v) => (v === "" ? null : v)),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ handle: string }> },
) {
  if (!intakeEnabled()) return new NextResponse("Not found", { status: 404, headers: HEADERS });
  if (!isSameOriginRequest(request.headers, env.NEXT_PUBLIC_SITE_URL, isSecureDeployment(env))) {
    return new NextResponse("Forbidden", { status: 403, headers: HEADERS });
  }
  const { handle } = await params;
  if (!isHandle(handle)) return new NextResponse("Not found", { status: 404, headers: HEADERS });
  const token = tokenForHandle(handle, (await cookies()).get(TRACKING_COOKIE)?.value);
  if (!token) return new NextResponse("Not found", { status: 404, headers: HEADERS });

  const length = Number(request.headers.get("content-length") ?? "NaN");
  if (!Number.isFinite(length) || length > 8_192) {
    return new NextResponse("Too large", { status: 413, headers: HEADERS });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return new NextResponse("Bad request", { status: 400, headers: HEADERS });
  }
  if (!verifyTrackingCsrf(handle, token, form.get("csrf"))) {
    return new NextResponse("Forbidden", { status: 403, headers: HEADERS });
  }
  const parsed = formSchema.safeParse({
    action: form.get("action"),
    expected: form.get("expected"),
    csrf: form.get("csrf"),
    reason: form.get("reason") ?? "",
  });
  const back = (notice: string) =>
    NextResponse.redirect(new URL(`/t/v/${handle}?notice=${notice}`, env.NEXT_PUBLIC_SITE_URL), {
      status: 303,
      headers: HEADERS,
    });
  if (!parsed.success) return back("invalid");
  const { action, expected, reason } = parsed.data;
  const outcome = await trackingAction(token, action, expected, reason);
  return back(outcome === "done" ? `done-${action}` : outcome);
}
