import { describe, expect, it } from "vitest";

import { renderConfirmation, renderTrackingOpen } from "@/features/guest/lite-html";
import { parseEnv, trackingLegacyPathAllowed } from "@/lib/env-schema";
import { parseTrackingCode, trackingLink } from "@/lib/intake/tracking-link";
import { generateToken } from "@/lib/intake/tokens";

const token = generateToken("trk");
const location = {
  buildingName: "Synthetic Tower",
  locationLabel: "Level 1 · Office 101",
  categories: [],
  emergency: null,
};

describe("TRACKING-001 tracking links", () => {
  it("puts the credential only in the fragment of /t", () => {
    const link = trackingLink(token, "https://tegeeza.example.test");
    expect(link).toBe(`https://tegeeza.example.test/t#${token}`);
    const url = new URL(link);
    expect(url.pathname).toBe("/t");
    expect(url.search).toBe("");
    expect(url.pathname + url.search).not.toContain("trk_");
    expect(() => trackingLink("not-a-token", "https://x.test")).toThrow();
  });

  it("reads a pasted code, a new fragment link, an old path link, or text around them", () => {
    expect(parseTrackingCode(token)).toBe(token);
    expect(parseTrackingCode(`https://x.test/t#${token}`)).toBe(token);
    expect(parseTrackingCode(`https://x.test/t/${token}`)).toBe(token);
    expect(
      parseTrackingCode(
        `  My report: https://x.test/t#${token.slice(0, 20)}\n${token.slice(20)}  `,
      ),
    ).toBe(token);
    expect(parseTrackingCode(`${token}x`)).toBeNull(); // too long: not silently truncated
    expect(parseTrackingCode("trk_short")).toBeNull();
    expect(parseTrackingCode(generateToken("loc"))).toBeNull();
    expect(parseTrackingCode(null)).toBeNull();
    expect(parseTrackingCode("x".repeat(10_000))).toBeNull();
  });
});

describe("TRACKING-001 legacy path switch", () => {
  it("is off by default everywhere", () => {
    expect(parseEnv({}).TRACKING_LEGACY_PATH).toBe("off");
    expect(trackingLegacyPathAllowed({ APP_ENV: "local", TRACKING_LEGACY_PATH: "off" })).toBe(
      false,
    );
  });
  it("can be allowed only for local and test", () => {
    expect(
      trackingLegacyPathAllowed(parseEnv({ APP_ENV: "local", TRACKING_LEGACY_PATH: "allow" })),
    ).toBe(true);
    expect(
      trackingLegacyPathAllowed(parseEnv({ APP_ENV: "test", TRACKING_LEGACY_PATH: "allow" })),
    ).toBe(true);
  });
  it("is refused at start-up in staging, preview and production, and never effective there", () => {
    for (const APP_ENV of ["staging", "preview", "production"] as const) {
      expect(() =>
        parseEnv({
          APP_ENV,
          NEXT_PUBLIC_SITE_URL: "https://x.test",
          TRACKING_LEGACY_PATH: "allow",
        }),
      ).toThrow(/TRACKING_LEGACY_PATH=allow is for local or test use only/);
      expect(trackingLegacyPathAllowed({ APP_ENV, TRACKING_LEGACY_PATH: "allow" })).toBe(false);
    }
  });
});

describe("TRACKING-001 pages", () => {
  it("the open-report page never contains a credential and uses only same-origin script and form", () => {
    for (const message of [
      undefined,
      "invalid",
      "rate_limited",
      "unavailable",
      "retired",
    ] as const) {
      const html = renderTrackingOpen(message ? { message } : {});
      expect(html).not.toMatch(/trk_[A-Za-z0-9_-]{20}/);
      expect(html).toContain('<form class="card" method="post" action="/t/open"');
      expect(html).toContain('<script src="/tracking-open.js?v=');
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/); // no inline script
      expect(html).toContain('<label for="tracking-code">');
      expect(html).toContain("data-no-script-note"); // visible without JavaScript; the script hides it
    }
    const error = renderTrackingOpen({ message: "invalid" });
    expect(error).toContain('aria-invalid="true"');
    expect(error).toContain('aria-describedby="tracking-code-hint open-message"');
    expect(error).toContain('role="alert"');
  });

  it("the confirmation page opens tracking with a native form post (no JavaScript needed)", () => {
    const html = renderConfirmation({
      reference: "R-ABC123",
      trackingUrl: trackingLink(token, "https://x.test"),
      trackingToken: token,
      location,
    });
    expect(html).toMatch(
      /<form class="actions" method="post" action="\/t\/open"[^>]*><input type="hidden" name="code" value="trk_/,
    );
    expect(html).toContain('<button type="submit" class="primary">Open tracking page</button>');
    expect(html).not.toContain(`href="https://x.test/t/${token}"`);
    expect(html).not.toMatch(/href="[^"]*\/t\/trk_/); // no path-based link anywhere
    expect(html).toContain(`https://x.test/t#${token}`); // the saved/copied link is the fragment form
  });
});
