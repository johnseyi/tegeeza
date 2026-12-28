import { type NextRequest, NextResponse } from "next/server";

import { env } from "@/lib/env";
import { intakeEnabled } from "@/lib/intake/db";
import { MAX_SUBMISSION_BYTES, processSubmission } from "@/lib/intake/submission";
import { isToken } from "@/lib/intake/tokens";
import { trackingLink } from "@/lib/intake/tracking-link";

/**
 * Guest report submission (DEC-004 Option A). Server-side gate: if the feature flag is off,
 * the route does not exist (404) — hiding the page alone is not relied upon.
 * Headers: no-store + no-referrer (capability route, next.config.ts).
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs"; // needs TCP for the intake connection

const MAX_BODY_BYTES = MAX_SUBMISSION_BYTES; // enforced before parsing
const NO_STORE = { "Cache-Control": "no-store" };

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: NO_STORE });
const outcome = (value: string, status: number, extra: Record<string, unknown> = {}) =>
  json({ ok: false, outcome: value, ...extra }, status);

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  if (!intakeEnabled()) return new NextResponse(null, { status: 404, headers: NO_STORE });
  const { token } = await params;
  if (!isToken("loc", token)) return outcome("location_unavailable", 404);

  // Same-origin only: blocks cross-site form posts that would spend a visitor's rate limit.
  const origin = request.headers.get("origin");
  if (
    origin &&
    origin !== new URL(env.NEXT_PUBLIC_SITE_URL).origin &&
    origin !== request.nextUrl.origin
  ) {
    return outcome("invalid_input", 403);
  }
  const length = Number(request.headers.get("content-length") ?? "NaN");
  if (!Number.isFinite(length)) return outcome("too_large", 411);
  if (length > MAX_BODY_BYTES) return outcome("too_large", 413);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return outcome("invalid_input", 400);
  }

  const result = await processSubmission(request.headers, token, form);
  if (!result.ok) {
    return outcome(result.outcome, result.status, {
      ...(result.photo ? { photo: result.photo } : {}),
      ...(result.reason ? { reason: result.reason } : {}),
    });
  }
  // TRACKING-001: the credential travels in the fragment, never in a request path.
  const trackingUrl = trackingLink(result.trackingToken, env.NEXT_PUBLIC_SITE_URL);
  return json({ ok: true, reference: result.reference, trackingUrl, replayed: result.replayed });
}
