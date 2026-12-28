import { describe, expect, it } from "vitest";

import {
  API_CONTENT_SECURITY_POLICY,
  baseSecurityHeaders,
  capabilityRouteHeaders,
  generateNonce,
  pageContentSecurityPolicy,
} from "@/lib/security/headers";

const get = (headers: { key: string; value: string }[], key: string) =>
  headers.find((h) => h.key === key)?.value;

const directive = (csp: string, name: string) =>
  csp
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `)) ?? "";

describe("security headers", () => {
  it("sets the baseline headers", () => {
    const headers = baseSecurityHeaders({ isProduction: false });
    expect(get(headers, "X-Content-Type-Options")).toBe("nosniff");
    expect(get(headers, "X-Frame-Options")).toBe("DENY");
    expect(get(headers, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(get(headers, "Strict-Transport-Security")).toBeUndefined();
  });

  it("adds HSTS only in production", () => {
    const headers = baseSecurityHeaders({ isProduction: true });
    expect(get(headers, "Strict-Transport-Security")).toContain("max-age=");
  });

  it("prevents token leakage on capability routes", () => {
    expect(get(capabilityRouteHeaders, "Referrer-Policy")).toBe("no-referrer");
    expect(get(capabilityRouteHeaders, "Cache-Control")).toContain("no-store");
  });
});

describe("page CSP (nonce-based, D3-4)", () => {
  const nonce = generateNonce();
  const csp = pageContentSecurityPolicy({ nonce, isDev: false, isProduction: false });

  it("never allows inline scripts by 'unsafe-inline'", () => {
    expect(directive(csp, "script-src")).not.toContain("'unsafe-inline'");
  });

  it("allows scripts only by nonce with strict-dynamic", () => {
    expect(directive(csp, "script-src")).toBe(
      `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    );
  });

  it("forbids framing, plugins, base hijacking and foreign form targets", () => {
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(directive(csp, "connect-src")).toBe("connect-src 'self'");
  });

  it("allows unsafe-eval only in development", () => {
    expect(csp).not.toContain("unsafe-eval");
    expect(pageContentSecurityPolicy({ nonce, isDev: true, isProduction: false })).toContain(
      "'unsafe-eval'",
    );
  });

  it("upgrades insecure requests only in production", () => {
    expect(csp).not.toContain("upgrade-insecure-requests");
    expect(pageContentSecurityPolicy({ nonce, isDev: false, isProduction: true })).toContain(
      "upgrade-insecure-requests",
    );
  });

  it("generates unpredictable 128-bit nonces", () => {
    const nonces = new Set(Array.from({ length: 200 }, () => generateNonce()));
    expect(nonces.size).toBe(200);
    for (const value of nonces) expect(atob(value)).toHaveLength(16);
  });

  it("rejects nonces that could inject extra directives", () => {
    expect(() =>
      pageContentSecurityPolicy({ nonce: "abc'; script-src *", isDev: false, isProduction: false }),
    ).toThrow();
    expect(() =>
      pageContentSecurityPolicy({ nonce: "", isDev: false, isProduction: false }),
    ).toThrow();
  });

  it("gives API routes a policy that executes nothing", () => {
    expect(API_CONTENT_SECURITY_POLICY).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});
