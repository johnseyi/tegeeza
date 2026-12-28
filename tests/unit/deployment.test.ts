import { describe, expect, it } from "vitest";

import { isSecureDeployment, siteUrl } from "@/lib/security/deployment";

describe("isSecureDeployment", () => {
  it("is always secure in production", () => {
    expect(
      isSecureDeployment({
        APP_ENV: "production",
        NEXT_PUBLIC_SITE_URL: "https://reports.example.test",
      }),
    ).toBe(true);
  });
  it("is secure for any https site", () => {
    expect(
      isSecureDeployment({
        APP_ENV: "preview",
        NEXT_PUBLIC_SITE_URL: "https://preview.example.test",
      }),
    ).toBe(true);
  });
  it("is not secure for a local plain-HTTP site, including a private-network demo address", () => {
    expect(
      isSecureDeployment({ APP_ENV: "local", NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }),
    ).toBe(false);
    expect(
      isSecureDeployment({ APP_ENV: "local", NEXT_PUBLIC_SITE_URL: "http://172.20.10.2:3240" }),
    ).toBe(false);
  });
});

describe("isSecureDeployment for hosted previews", () => {
  it("treats a preview as secure even if its site URL is misconfigured as http", () => {
    expect(
      isSecureDeployment({
        APP_ENV: "preview",
        NEXT_PUBLIC_SITE_URL: "http://preview.example.test",
      }),
    ).toBe(true);
  });
});

describe("siteUrl", () => {
  it("always uses the configured site origin, whatever the path", () => {
    const env = { NEXT_PUBLIC_SITE_URL: "http://172.20.10.2:3000" };
    expect(siteUrl("/t/v/abc", env).toString()).toBe("http://172.20.10.2:3000/t/v/abc");
    for (const bad of ["//evil.example/x", "https://evil.example/", "/\\evil.example", "t/v"]) {
      expect(() => siteUrl(bad, env)).toThrow();
    }
  });
});
