import { randomUUID } from "node:crypto";

import { type NextRequest, NextResponse } from "next/server";

import {
  renderConfirmation,
  renderForm,
  renderMessage,
  renderReportingClosed,
  type LiteValues,
} from "@/features/guest/lite-html";
import { env } from "@/lib/env";
import { isSecureDeployment } from "@/lib/security/deployment";
import { intakeEnabled } from "@/lib/intake/db";
import { resolveLocation } from "@/lib/intake/service";
import { MAX_SUBMISSION_BYTES, processSubmission } from "@/lib/intake/submission";
import { isSameOriginRequest } from "@/lib/intake/tracking-session";
import { isToken } from "@/lib/intake/tokens";
import { trackingLink } from "@/lib/intake/tracking-link";
import { guest } from "@/messages/sections/guest";
import { lite } from "@/messages/sections/lite";

/**
 * Lightweight guest reporting (GEN-009 §3, Option B) — candidate replacement for /r/[token],
 * under review. Plain server-rendered HTML: GET shows the form, POST submits it through the
 * SAME shared submission path (validation, photo processing, rate limits, idempotent intake
 * transaction) and answers with the confirmation or the form again with values and errors.
 * No framework runtime is sent; one small optional script enhances photos and double-submits.
 *
 * Security: same feature flag (404 when off); this route is excluded from the proxy (its body
 * buffer would truncate photo uploads), so it sets its own CSP — stricter than the app's: no
 * inline code at all, only same-origin static files. POST requires a same-origin Origin header.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  ...(isSecureDeployment(env) ? ["upgrade-insecure-requests"] : []),
].join("; ");

// X-Report-Page tells the page script that THIS server rendered the response (a proxy's error
// page has no such header, so the outcome is unknown and a retry with the same key is offered).
function html(body: string, status = 200, page: "form" | "confirmation" | "message" = "message") {
  return new NextResponse(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": CSP,
      "Cache-Control": "no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
      "X-Report-Page": page,
    },
  });
}

const notFound = () => html(renderMessage(guest.unavailableTitle, guest.unavailableBody), 404);

async function load(token: string) {
  if (!intakeEnabled() || !isToken("loc", token)) return null;
  return resolveLocation(token);
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  if (!intakeEnabled()) return new NextResponse("Not found", { status: 404 });
  const { token } = await params;
  const location = await load(token);
  if (location === "error")
    return html(renderMessage(lite.unavailableTitle, lite.unavailableBody), 503);
  if (!location) return notFound();
  // ACTIVATION-001 (usability check; the database check is authoritative).
  if ("closed" in location) return html(renderReportingClosed({ location }), 403);
  return html(
    renderForm({
      action: `/g/${token}`,
      location,
      values: { idempotencyKey: randomUUID() },
      photosEnabled: env.GUEST_PHOTOS_ENABLED === "true",
    }),
    200,
    "form",
  );
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  if (!intakeEnabled()) return new NextResponse("Not found", { status: 404 });
  if (!isSameOriginRequest(request.headers, env.NEXT_PUBLIC_SITE_URL, isSecureDeployment(env))) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const { token } = await params;
  const location = await load(token);
  if (location === "error")
    return html(renderMessage(lite.unavailableTitle, lite.unavailableBody), 503);
  if (!location) return notFound();

  const length = Number(request.headers.get("content-length") ?? "NaN");
  if (!Number.isFinite(length) || length > MAX_SUBMISSION_BYTES) {
    return html(renderMessage(lite.errorTitle, lite.tooLarge), 413);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return html(renderMessage(lite.errorTitle, lite.unavailableBody), 400);
  }
  const text = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v.slice(0, 2000) : undefined;
  };
  const key = text("idempotencyKey");
  // Values come back to the user on a recoverable error (never photos).
  const values: LiteValues = {
    idempotencyKey: key && /^[0-9a-f-]{36}$/i.test(key) ? key : randomUUID(),
    ...(text("category") ? { category: text("category")! } : {}),
    ...(text("description") ? { description: text("description")! } : {}),
    ...(text("name") ? { name: text("name")! } : {}),
    ...(text("email") ? { email: text("email")! } : {}),
    ...(text("phone") ? { phone: text("phone")! } : {}),
  };
  const photosEnabled = env.GUEST_PHOTOS_ENABLED === "true";
  // Photos can't be returned in a re-rendered form: say so when some were sent.
  const photosDropped = form.getAll("photos").some((f) => typeof f !== "string" && f.size > 0);
  const again = (status: number, errors: { fields: string[]; message?: string }) =>
    html(
      renderForm({
        action: `/g/${token}`,
        location: "closed" in location ? { ...location, categories: [] } : location,
        values,
        photosEnabled,
        errors: { ...errors, photosDropped },
      }),
      status,
      "form",
    );

  const result = await processSubmission(request.headers, token, form);
  // ACTIVATION-001: a building not open for reporting still goes to the database, so a retry of
  // a report that already exists returns that same report truthfully (never a second one); a new
  // report is refused there (IN007), whatever the page showed.
  if ("closed" in location) {
    if (result.ok) {
      const trackingUrl = trackingLink(result.trackingToken, env.NEXT_PUBLIC_SITE_URL);
      return html(
        renderConfirmation({
          reference: result.reference,
          trackingUrl,
          trackingToken: result.trackingToken,
          location: { ...location, categories: [] },
        }),
        200,
        "confirmation",
      );
    }
    const notSent = result.outcome !== "unavailable";
    return html(renderReportingClosed({ location, notSent }), result.status, "message");
  }
  if (result.ok) {
    const trackingUrl = trackingLink(result.trackingToken, env.NEXT_PUBLIC_SITE_URL);
    return html(
      renderConfirmation({
        reference: result.reference,
        trackingUrl,
        trackingToken: result.trackingToken,
        location,
      }),
      200,
      "confirmation",
    );
  }
  switch (result.outcome) {
    case "invalid_input":
      return again(422, { fields: result.fields ?? ["description"] });
    case "invalid_photos":
      return again(422, { fields: ["photos"] });
    case "rate_limited":
      return again(429, { fields: [], message: lite.rateLimited });
    case "invalid_category":
      return again(422, { fields: ["category"] });
    case "changed_after_send":
      // Same key, different content: that key's report already exists. A fresh key lets the
      // person deliberately send this text as a separate report (never a silent duplicate).
      values.idempotencyKey = randomUUID();
      return again(409, { fields: [], message: lite.changedAfterSend });
    case "location_unavailable":
      return notFound();
    case "reporting_unavailable":
      // Closed between the page check and the database check (e.g. a concurrent deactivation).
      return html(renderReportingClosed({ location, notSent: true }), 403, "message");
    default:
      // The outcome may be unknown here: keep the form (same idempotency key) and say so honestly.
      return again(result.status === 503 ? 503 : 422, {
        fields: [],
        message: lite.unknownOutcomeServer,
      });
  }
}
