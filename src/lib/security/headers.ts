/**
 * HTTP security headers. Pure functions, unit tested.
 *
 * CSP (DEC-025, revised by D3-4 / GEN-005): pages get a per-request nonce policy built in
 * `src/proxy.ts` — `script-src 'self' 'nonce-…' 'strict-dynamic'` with no 'unsafe-inline'.
 * Next.js reads the nonce from the request's CSP header and applies it to its own scripts.
 * Nonces require dynamic rendering (see docs/ARCHITECTURE.md §6.11).
 *
 * Styles still allow 'unsafe-inline': React/Next emit inline `style` attributes, which nonces
 * cannot cover. Style injection is far lower risk than script injection; tracked as TD-CSP-STYLE.
 */

export type Header = { key: string; value: string };

type CspOptions = { nonce: string; isDev: boolean; isProduction: boolean };

/** Characters a base64 nonce may contain. Anything else is rejected (header-injection guard). */
const NONCE_PATTERN = /^[A-Za-z0-9+/=_-]{16,128}$/;

export function pageContentSecurityPolicy({ nonce, isDev, isProduction }: CspOptions): string {
  if (!NONCE_PATTERN.test(nonce)) {
    throw new Error("Invalid CSP nonce");
  }
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // 'unsafe-eval' only in development: React uses eval for debugging information there.
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(isDev ? ["'unsafe-eval'"] : []),
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    // All Supabase calls are server-side; the browser only talks to this origin.
    "connect-src": ["'self'", ...(isDev ? ["ws:"] : [])],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (isProduction) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

/** API routes return data only: nothing may execute or be framed. */
export const API_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";

/** Generates a 128-bit, base64-encoded nonce using the Web Crypto API (Node and Edge). */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/** Headers applied to every response by next.config.ts (CSP for pages is set in the proxy). */
export function baseSecurityHeaders(options: { isProduction: boolean }): Header[] {
  const headers: Header[] = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
  if (options.isProduction) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains",
    });
  }
  return headers;
}

/**
 * Extra headers for capability-token routes (/r/… location, /t/… tracking), which are added
 * in later milestones. Prevents token leakage via referrers, caches and search indexing.
 */
export const capabilityRouteHeaders: Header[] = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "no-store, max-age=0" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

export const CAPABILITY_ROUTE_SOURCES = ["/r/:path*", "/t", "/t/:path*", "/g/:path*"] as const;
