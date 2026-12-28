import "server-only";

import { env } from "@/lib/env";
import { isSecureDeployment } from "@/lib/security/deployment";

/**
 * TRACKING-001: headers for GET /t and POST /t/open (both excluded from the proxy, like /g/…).
 * No inline code, same-origin files only, forms post only to this origin; never cached, never
 * indexed, and no referrer is sent from these pages.
 */
export function trackingPageCsp(): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    ...(isSecureDeployment(env) ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export function trackingPageHeaders(
  contentType = "text/html; charset=utf-8",
): Record<string, string> {
  return {
    "Content-Type": contentType,
    "Content-Security-Policy": trackingPageCsp(),
    "Cache-Control": "no-store, max-age=0",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
  };
}

export type TrackingPageMessage = "invalid" | "rate_limited" | "unavailable" | "retired";
const MESSAGES = new Set<string>(["invalid", "rate_limited", "unavailable", "retired"]);
export const isTrackingPageMessage = (value: string | null): value is TrackingPageMessage =>
  value !== null && MESSAGES.has(value);
