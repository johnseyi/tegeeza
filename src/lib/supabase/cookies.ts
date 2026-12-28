import type { CookieOptionsWithName } from "@supabase/ssr";

import type { Env } from "@/lib/env-schema";
import { isSecureDeployment } from "@/lib/security/deployment";

/**
 * Auth cookie settings. The browser never runs a Supabase client (all calls are server-side),
 * so session cookies are httpOnly — page scripts cannot read the tokens.
 * `Secure` whenever the site is served over HTTPS (always in production); `SameSite=Lax`
 * blocks cross-site POSTs while allowing top-level navigation from emailed links.
 */
export function authCookieOptions(
  env: Pick<Env, "APP_ENV" | "NEXT_PUBLIC_SITE_URL">,
): CookieOptionsWithName {
  return { path: "/", sameSite: "lax", httpOnly: true, secure: isSecureDeployment(env) };
}

/** True when the request carries Supabase auth cookies (used to tell "expired" from "anonymous"). */
export function hasAuthCookie(names: string[]): boolean {
  return names.some((name) => name.startsWith("sb-") && name.includes("-auth-token"));
}
