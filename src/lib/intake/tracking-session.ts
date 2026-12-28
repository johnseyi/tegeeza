import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "@/lib/env";
import { hashToken, isToken } from "@/lib/intake/tokens";

/**
 * Tracking-link exchange (GEN-008 §14, DEC-049).
 *
 * The reporter's link `/t/<trk_token>` is validated once, then the browser is redirected to a
 * token-free address `/t/v/<handle>` and the raw token moves into an HttpOnly cookie that is
 * scoped to exactly that path.
 *
 * - `handle` = HMAC(server secret, SHA-256(token)) truncated to 144 bits. It identifies the
 *   ticket's tracking capability without revealing it and can't be used without the cookie.
 * - The cookie is Path=/t/v/<handle>, so a browser holding several tracking links keeps one
 *   cookie per handle and only ever sends the matching one.
 * - On every view the server recomputes the handle from the cookie's token and compares it to
 *   the URL (constant time): a cookie can never show a different ticket than its own link would.
 * - The token is still checked in the database on every view, so revocation and expiry apply.
 * - The cookie grants nothing the original link didn't: same read-only projection.
 */

export const TRACKING_COOKIE = "trk";
const HANDLE_BYTES = 18; // 144 bits → 24 base64url characters
const HANDLE_PATTERN = /^[A-Za-z0-9_-]{24}$/;
export const TRACKING_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days; the DB decides validity

function secret(): string | null {
  return env.INTAKE_SOURCE_SECRET ?? null;
}

export function trackingHandle(rawToken: string): string | null {
  const key = secret();
  if (!key || !isToken("trk", rawToken)) return null;
  return createHmac("sha256", key)
    .update("tracking-handle\u0000")
    .update(hashToken(rawToken))
    .digest()
    .subarray(0, HANDLE_BYTES)
    .toString("base64url");
}

export function isHandle(value: string): boolean {
  return HANDLE_PATTERN.test(value);
}

/** The token from the cookie, only if it belongs to this handle (no cross-ticket confusion). */
export function tokenForHandle(handle: string, cookieValue: string | undefined): string | null {
  if (!cookieValue || !isHandle(handle)) return null;
  const expected = trackingHandle(cookieValue);
  if (!expected) return null;
  const a = Buffer.from(expected);
  const b = Buffer.from(handle);
  return a.length === b.length && timingSafeEqual(a, b) ? cookieValue : null;
}

export function trackingCookieOptions(handle: string, secure: boolean) {
  return {
    httpOnly: true,
    secure,
    // Lax: sent on the top-level redirect even when the link was opened from another app or
    // site (Strict would drop it after a cross-site start). Cross-site POSTs never carry it.
    sameSite: "lax" as const,
    path: `/t/v/${handle}`,
    maxAge: TRACKING_COOKIE_MAX_AGE,
  };
}

/**
 * CSRF token for state-changing tracking actions (GEN-009 §10). Bound to BOTH the handle in the
 * URL and the capability in the cookie: HMAC(server secret, "tracking-csrf" ‖ handle ‖ SHA-256(token)).
 * A cross-site page can't read the HttpOnly cookie or this page, so it can't produce a valid
 * token; a token copied from one ticket's page doesn't validate for another ticket.
 */
export function trackingCsrfToken(handle: string, rawToken: string): string | null {
  const key = secret();
  if (!key || !isHandle(handle) || !isToken("trk", rawToken)) return null;
  return createHmac("sha256", key)
    .update("tracking-csrf\u0000")
    .update(handle)
    .update("\u0000")
    .update(hashToken(rawToken))
    .digest("base64url");
}

export function verifyTrackingCsrf(handle: string, rawToken: string, submitted: unknown): boolean {
  if (typeof submitted !== "string" || submitted.length > 100) return false;
  const expected = trackingCsrfToken(handle, rawToken);
  if (!expected) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(submitted);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Same-origin check for state-changing guest requests (tracking actions, lightweight form).
 *
 * - An explicit Origin must equal the configured site origin.
 * - Pages on capability routes send `Referrer-Policy: no-referrer`, and under the Fetch standard
 *   a form POST from such a page carries `Origin: null` even when it is same-origin. In that case
 *   (or if Origin is absent) the browser-set `Sec-Fetch-Site: same-origin` header is required;
 *   pages can't forge it. Without either signal the request is refused.
 * - Any cross-site or same-site (sibling subdomain) fetch metadata is refused.
 * - LOCAL PLAIN-HTTP ONLY (`secureDeployment` false, DEC-061): browsers send no fetch metadata
 *   to non-localhost http origins (e.g. a phone on a private network during a demo), so an
 *   opaque `Origin: null` without metadata is accepted there; a MISSING Origin never is. Secure deployments (production must be
 *   https) keep the strict rule; any cross-site/same-site metadata is refused everywhere.
 * This is defence in depth: the CSRF token and the capability cookie are checked as well.
 */
export function isSameOriginRequest(
  headers: Headers,
  siteUrl: string,
  secureDeployment = true,
): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = headers.get("origin");
  if (origin && origin !== "null") return origin === new URL(siteUrl).origin;
  if (site === "same-origin") return true;
  // Only a browser's opaque Origin (no-referrer page) — never a missing Origin (non-browser).
  return !secureDeployment && site === null && origin === "null";
}
