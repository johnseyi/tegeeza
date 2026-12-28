import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import { parseEnv, resolveSiteUrl } from "@/lib/env-schema";
import { generateNonce, pageContentSecurityPolicy } from "@/lib/security/headers";
import { authCookieOptions, hasAuthCookie } from "@/lib/supabase/cookies";

/**
 * Runs before every page request:
 *  1. Builds a per-request nonce CSP (no 'unsafe-inline' scripts) and forwards it to Next.js,
 *     which applies the nonce to its own scripts.
 *  2. Refreshes the Supabase session (rotating refresh token) and writes cookies back.
 *  3. Optimistic redirect of signed-out visitors away from protected paths.
 *
 * (3) is a convenience only: every protected page and server action verifies the user again
 * on the server, and the database enforces access with RLS.
 */

const PROTECTED_PREFIXES = ["/workspaces", "/o/", "/account/"];
// Guest capability routes (/r, /t) and auth plumbing never need a staff session.

function isProtected(pathname: string): boolean {
  return pathname === "/o" || PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

// GEN-010 §6: printed signs keep their /r/<code> URL; which guest page serves it is decided here,
// server-side. The lightweight page is an internal rewrite (no redirect, so the code isn't sent in
// a second URL); "classic" keeps the App Router page as a controlled fallback.
const PRINTED_REPORT_PATH = /^\/r\/([A-Za-z0-9_-]{4,64})$/;

export async function proxy(request: NextRequest) {
  const printed = PRINTED_REPORT_PATH.exec(request.nextUrl.pathname);
  if (
    printed &&
    request.method === "GET" &&
    process.env.GUEST_REPORTING_ENABLED === "true" &&
    process.env.APP_ENV !== "preview" && // WP4: previews never serve guest reporting
    process.env.GUEST_EXPERIENCE !== "classic"
  ) {
    return NextResponse.rewrite(new URL(`/g/${printed[1]}`, request.url));
  }
  const env = parseEnv({
    APP_ENV: process.env.APP_ENV,
    NEXT_PUBLIC_SITE_URL: resolveSiteUrl({
      APP_ENV: process.env.APP_ENV,
      NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
      VERCEL_BRANCH_URL: process.env.VERCEL_BRANCH_URL,
      VERCEL_URL: process.env.VERCEL_URL,
    }),
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
  });
  const nonce = generateNonce();
  const csp = pageContentSecurityPolicy({
    nonce,
    isDev: process.env.NODE_ENV === "development",
    isProduction: env.APP_ENV === "production" || env.APP_ENV === "staging",
  });

  const forwardedHeaders = () => {
    const headers = new Headers(request.headers);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", csp);
    return headers;
  };

  let response = NextResponse.next({ request: { headers: forwardedHeaders() } });
  let noStoreHeaders: Record<string, string> = {};
  const hadAuthCookie = hasAuthCookie(request.cookies.getAll().map((c) => c.name));

  let signedIn = false;
  if (env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY) {
    const supabase = createServerClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
      cookieOptions: authCookieOptions(env),
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request: { headers: forwardedHeaders() } });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          noStoreHeaders = headers;
        },
      },
    });
    // getClaims() verifies the JWT (refreshing it first if it has expired).
    const { data } = await supabase.auth.getClaims();
    signedIn = typeof data?.claims?.sub === "string";
  }

  const { pathname, search } = request.nextUrl;
  if (!signedIn && isProtected(pathname)) {
    // The configured site, not the request's own origin (see siteUrl, DEC-061).
    const target = new URL("/sign-in", new URL(env.NEXT_PUBLIC_SITE_URL).origin);
    target.searchParams.set("next", `${pathname}${search}`);
    if (hadAuthCookie) target.searchParams.set("reason", "session-expired");
    const redirect = NextResponse.redirect(target);
    // Carry over any cookie updates (e.g. clearing an invalid session).
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    response = redirect;
  }

  response.headers.set("Content-Security-Policy", csp);
  for (const [key, value] of Object.entries(noStoreHeaders)) response.headers.set(key, value);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: API routes get their own static CSP; static assets need neither. The guest
      // submission endpoint (JSON, no session) is excluded too: the proxy buffers request bodies
      // (10 MB default), which would truncate legitimate photo uploads (3 × 5 MB).
      // The lightweight guest page (/g/…) is excluded for the same reason and sets its own CSP.
      // TRACKING-001: the open-report page (/t) and its exchange (/t/open) set their own strict
      // CSP too (a same-origin script, no nonce), so they are excluded as well.
      source: "/((?!api|_next/static|_next/image|favicon.ico|r/[^/]+/submit|g/|t$|t/open$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
