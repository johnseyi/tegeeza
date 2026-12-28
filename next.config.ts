import path from "node:path";
import type { NextConfig } from "next";
import {
  API_CONTENT_SECURITY_POLICY,
  baseSecurityHeaders,
  capabilityRouteHeaders,
  CAPABILITY_ROUTE_SOURCES,
} from "./src/lib/security/headers";

// Pin the project root: a stray lockfile in a parent directory must not be treated as the workspace root.
const projectRoot = path.resolve(import.meta.dirname);

const isProduction = process.env.APP_ENV === "production";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingRoot: projectRoot,
  turbopack: { root: projectRoot },
  reactStrictMode: true,
  async headers() {
    return [
      { source: "/:path*", headers: baseSecurityHeaders({ isProduction }) },
      // Page CSP (with a per-request nonce) is set in src/proxy.ts. API routes get a static,
      // stricter policy because they never render HTML.
      {
        source: "/api/:path*",
        headers: [{ key: "Content-Security-Policy", value: API_CONTENT_SECURITY_POLICY }],
      },
      ...CAPABILITY_ROUTE_SOURCES.map((source) => ({ source, headers: capabilityRouteHeaders })),
      // Emailed password links carry a single-use token in the URL.
      { source: "/auth/confirm", headers: capabilityRouteHeaders },
      // Lightweight guest page assets are versioned by query string (ASSET_VERSION in
      // src/features/guest/lite-html.ts — bump it when they change), so browsers may keep them;
      // otherwise every visit revalidates the render-blocking stylesheet (measured, GEN-009 §3).
      {
        source: "/guest-lite.:ext(css|js)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
