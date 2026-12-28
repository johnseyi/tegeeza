import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: { INTAKE_SOURCE_SECRET: "unit-test-secret-".padEnd(48, "y") },
}));

const { generateToken } = await import("@/lib/intake/tokens");
const { isSameOriginRequest, trackingCsrfToken, trackingHandle, verifyTrackingCsrf } =
  await import("@/lib/intake/tracking-session");
const { renderEmail } = await import("@/lib/notifications/templates");
const { assertLoopbackUrl, isSyntheticAddress } = await import("@/lib/notifications/provider");

describe("tracking action CSRF (GEN-009 §10)", () => {
  const a = generateToken("trk");
  const b = generateToken("trk");
  const ha = trackingHandle(a)!;
  const hb = trackingHandle(b)!;

  it("accepts the token issued for this handle and capability", () => {
    expect(verifyTrackingCsrf(ha, a, trackingCsrfToken(ha, a))).toBe(true);
  });

  it("rejects missing, forged, oversized and cross-ticket tokens", () => {
    expect(verifyTrackingCsrf(ha, a, null)).toBe(false);
    expect(verifyTrackingCsrf(ha, a, "")).toBe(false);
    expect(verifyTrackingCsrf(ha, a, "x".repeat(43))).toBe(false);
    expect(verifyTrackingCsrf(ha, a, "x".repeat(500))).toBe(false);
    // A token from ticket B's page is useless on ticket A, and vice versa.
    expect(verifyTrackingCsrf(ha, a, trackingCsrfToken(hb, b))).toBe(false);
    expect(verifyTrackingCsrf(hb, b, trackingCsrfToken(ha, a))).toBe(false);
    // Same handle string with another capability (cookie swapped) fails too.
    expect(verifyTrackingCsrf(ha, b, trackingCsrfToken(ha, a))).toBe(false);
  });

  it("requires an Origin equal to the site, and same-origin fetch metadata when present", () => {
    const site = "https://reports.example.test";
    const h = (init: Record<string, string>) => new Headers(init);
    expect(isSameOriginRequest(h({ origin: site }), site)).toBe(true);
    expect(isSameOriginRequest(h({ origin: site, "sec-fetch-site": "same-origin" }), site)).toBe(
      true,
    );
    expect(isSameOriginRequest(h({}), site)).toBe(false); // no origin signal at all is refused
    // A no-referrer page's same-origin form POST sends Origin: null — accepted only with
    // browser-set same-origin fetch metadata.
    expect(isSameOriginRequest(h({ origin: "null", "sec-fetch-site": "same-origin" }), site)).toBe(
      true,
    );
    expect(isSameOriginRequest(h({ "sec-fetch-site": "same-origin" }), site)).toBe(true);
    expect(isSameOriginRequest(h({ origin: "null", "sec-fetch-site": "cross-site" }), site)).toBe(
      false,
    );
    expect(isSameOriginRequest(h({ origin: "null", "sec-fetch-site": "none" }), site)).toBe(false);
    expect(isSameOriginRequest(h({ origin: "null" }), site)).toBe(false); // null without metadata
    // DEC-061: only a LOCAL plain-HTTP deployment accepts an opaque origin without metadata
    // (browsers send none to non-localhost http origins); metadata saying cross-site still loses.
    expect(isSameOriginRequest(h({ origin: "null" }), site, false)).toBe(true);
    expect(isSameOriginRequest(h({}), site, false)).toBe(false); // missing Origin: never
    expect(
      isSameOriginRequest(h({ origin: "null", "sec-fetch-site": "cross-site" }), site, false),
    ).toBe(false);
    expect(isSameOriginRequest(h({ origin: "https://evil.example" }), site, false)).toBe(false);
    expect(isSameOriginRequest(h({ origin: "null" }), site, true)).toBe(false); // secure: unchanged
    expect(isSameOriginRequest(h({ origin: "https://evil.example" }), site)).toBe(false);
    expect(isSameOriginRequest(h({ origin: "http://reports.example.test" }), site)).toBe(false);
    expect(isSameOriginRequest(h({ origin: site, "sec-fetch-site": "cross-site" }), site)).toBe(
      false,
    );
    expect(isSameOriginRequest(h({ origin: site, "sec-fetch-site": "same-site" }), site)).toBe(
      false,
    );
  });
});

describe("notification templates (GEN-009 §11)", () => {
  const base = {
    reference: "R-ABC123",
    buildingName: "Synthetic Tower",
    locationLabel: "Level 2 · Office 204",
    categoryLabel: "Air conditioning",
    publicBody: null,
  };

  it("never sends staff-only events to occupants", () => {
    for (const eventType of [
      "report_submitted",
      "assignment_created",
      "resolution_rejected",
      "reopen_requested",
    ]) {
      expect(renderEmail({ ...base, eventType, recipientKind: "reporter" })).toBeNull();
      expect(renderEmail({ ...base, eventType, recipientKind: "tenant_rep" })).toBeNull();
    }
  });

  it("occupant messages carry public facts only — no links, notes or names", () => {
    const update = renderEmail({
      ...base,
      eventType: "public_update",
      recipientKind: "reporter",
      publicBody: "Parts ordered.",
    })!;
    expect(update.text).toContain("Parts ordered.");
    expect(update.text).toContain("R-ABC123");
    for (const e of [
      "resolution_recorded",
      "management_closure",
      "reopen_declined",
      "reopen_approved",
      "public_update",
    ]) {
      const r = renderEmail({
        ...base,
        eventType: e,
        recipientKind: "reporter",
        publicBody: "Public text",
      });
      expect(r?.text ?? "").not.toMatch(/trk_|loc_|https?:\/\//);
    }
  });

  it("does not send an empty public update", () => {
    expect(
      renderEmail({ ...base, eventType: "public_update", recipientKind: "reporter" }),
    ).toBeNull();
  });

  it("staff messages exist for staff events", () => {
    expect(
      renderEmail({ ...base, eventType: "assignment_created", recipientKind: "assignee" })?.subject,
    ).toContain("R-ABC123");
    expect(
      renderEmail({ ...base, eventType: "report_submitted", recipientKind: "manager" })?.subject,
    ).toContain("New");
  });
});

describe("local delivery guards (GEN-009 §12)", () => {
  it("only loopback http endpoints", () => {
    expect(() => assertLoopbackUrl("http://127.0.0.1:54324")).not.toThrow();
    expect(() => assertLoopbackUrl("http://localhost:8025")).not.toThrow();
    expect(() => assertLoopbackUrl("https://127.0.0.1:54324")).toThrow();
    expect(() => assertLoopbackUrl("http://192.168.1.10:8025")).toThrow();
    expect(() => assertLoopbackUrl("http://127.0.0.1.evil.example:8025")).toThrow();
  });

  it("only reserved synthetic recipient domains", () => {
    expect(isSyntheticAddress("a@example.test")).toBe(true);
    expect(isSyntheticAddress("a@b.c.test")).toBe(true);
    expect(isSyntheticAddress("a@example.com")).toBe(true);
    expect(isSyntheticAddress("a@test.com")).toBe(false);
    expect(isSyntheticAddress("a@example.test.attacker.com")).toBe(false);
    expect(isSyntheticAddress("not-an-address")).toBe(false);
  });
});
