import { describe, expect, it } from "vitest";

import { renderReportingClosed } from "@/features/guest/lite-html";
import { deploymentMatches } from "@/lib/intake/deployment";

describe("deploymentMatches (ACTIVATION-001: observe can never apply in production)", () => {
  it("a production app refuses a database recorded as local or staging", () => {
    expect(deploymentMatches("production", "local")).toBe(false);
    expect(deploymentMatches("production", "staging")).toBe(false);
  });
  it("a production app refuses an unknown or missing database environment", () => {
    expect(deploymentMatches("production", null)).toBe(false);
    expect(deploymentMatches("production", "")).toBe(false);
  });
  it("a production app accepts a production database (which always enforces)", () => {
    expect(deploymentMatches("production", "production")).toBe(true);
  });
  it("other app environments follow the database's own setting", () => {
    for (const app of ["local", "test", "staging", "preview"]) {
      expect(deploymentMatches(app, "local")).toBe(true);
      expect(deploymentMatches(app, "production")).toBe(true);
    }
  });
});

describe("renderReportingClosed", () => {
  const location = {
    buildingName: "Acacia <Court>",
    locationLabel: "Level 1 · A-101",
    emergency: { message: "Use the marked fire exits.", phone: "+256 700 000 301" },
  };
  const html = renderReportingClosed({ location });

  it("uses the approved wording", () => {
    expect(html).toContain("Online reporting is not available right now.");
    expect(html).toContain(
      "Please contact your building management team directly to report a maintenance issue.",
    );
    expect(html).toContain(
      "If you have already submitted a report, you can still use your existing tracking link to follow its progress.",
    );
  });
  it("shows building identity and the approved emergency guidance, escaped", () => {
    expect(html).toContain("Acacia &lt;Court&gt;");
    expect(html).toContain("Use the marked fire exits.");
    expect(html).toContain('href="tel:+256700000301"');
  });
  it("offers no form and exposes no status, payment or technical detail", () => {
    expect(html).not.toMatch(/<form|<input|<textarea/i);
    expect(html).not.toMatch(
      /commercial|payment|subscription|agreement|deactivat|activation|error/i,
    );
  });
  it("says the report was not sent only when the person had pressed Send", () => {
    expect(html).not.toContain("Your report has not been sent.");
    expect(renderReportingClosed({ location, notSent: true })).toContain(
      "Your report has not been sent.",
    );
  });
});
