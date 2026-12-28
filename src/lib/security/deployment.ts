import { type Env, isHostedEnvironment } from "@/lib/env-schema";

/**
 * One rule for "this deployment is served over HTTPS", used for every `Secure` cookie flag and
 * for `upgrade-insecure-requests`: production (which must use an https site URL — env-schema
 * refuses anything else) or any https site URL.
 *
 * It deliberately does NOT depend on NODE_ENV: `next start` sets NODE_ENV=production even on a
 * local plain-HTTP server, and a phone on a private network (not a secure context, unlike
 * localhost) would then drop Secure cookies and upgrade form posts to https — breaking tracking
 * and reporting during local demonstrations. Production is unaffected.
 */
export function isSecureDeployment(env: Pick<Env, "APP_ENV" | "NEXT_PUBLIC_SITE_URL">): boolean {
  // Hosted environments (production, staging AND preview) are always treated as secure,
  // whatever URL they are configured with; only local/test plain-HTTP sites get the local
  // exceptions.
  return isHostedEnvironment(env) || env.NEXT_PUBLIC_SITE_URL.startsWith("https://");
}

/**
 * Absolute URL on the CONFIGURED site, for redirects that reach the browser. Never derived from
 * the request: behind `next start -H <address>` or a proxy, the request's own origin can be an
 * internal name (e.g. localhost — which on a phone is the phone itself), and a client-supplied
 * Host header must never choose where a capability cookie's redirect goes.
 */
export function siteUrl(path: string, env: Pick<Env, "NEXT_PUBLIC_SITE_URL">): URL {
  // Root-relative paths only: "//host" or "https://host" would leave the site.
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) {
    throw new Error("siteUrl needs a root-relative path");
  }
  return new URL(path, new URL(env.NEXT_PUBLIC_SITE_URL).origin);
}
