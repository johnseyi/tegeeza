import { describe, expect, it } from "vitest";

import { formatOccupantTime, isValidTimeZone } from "@/lib/time/occupant-time";

describe("occupant-facing times (GEN-012 §2)", () => {
  it("shows Kampala local time with its zone", () => {
    expect(formatOccupantTime("2026-12-12T08:15:00Z", "Africa/Kampala")).toBe(
      "12 Dec 2026, 11:15 GMT+3",
    );
  });
  it("crosses the UTC date boundary correctly", () => {
    // 22:22 UTC on the 11th is already the 12th in Kampala (UTC+3).
    expect(formatOccupantTime("2026-12-11T22:22:00Z", "Africa/Kampala")).toBe(
      "12 Dec 2026, 01:22 GMT+3",
    );
    expect(formatOccupantTime("2026-12-11T22:22:00Z", "UTC")).toBe("11 Dec 2026, 22:22 UTC");
  });
  it("follows daylight-saving time in zones that have it", () => {
    expect(formatOccupantTime("2026-07-01T12:00:00Z", "Europe/London")).toBe(
      "1 Jul 2026, 13:00 BST",
    );
    expect(formatOccupantTime("2026-12-01T12:00:00Z", "Europe/London")).toBe(
      "1 Dec 2026, 12:00 GMT",
    );
    // New York springs forward at 02:00 local on 8 March 2026.
    expect(formatOccupantTime("2026-03-08T06:30:00Z", "America/New_York")).toBe(
      "8 Mar 2026, 01:30 GMT-5",
    );
    expect(formatOccupantTime("2026-03-08T07:30:00Z", "America/New_York")).toBe(
      "8 Mar 2026, 03:30 GMT-4",
    );
  });
  it("a building moved to another zone displays the same instant in the new zone", () => {
    const at = "2026-12-12T08:15:00Z";
    expect(formatOccupantTime(at, "Africa/Kampala")).toBe("12 Dec 2026, 11:15 GMT+3");
    expect(formatOccupantTime(at, "Africa/Lagos")).toBe("12 Dec 2026, 09:15 GMT+1");
  });
  it("falls back to labelled UTC for a missing or invalid zone", () => {
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone(null)).toBe(false);
    expect(formatOccupantTime("2026-12-11T22:22:00Z", "Not/AZone")).toBe("11 Dec 2026, 22:22 UTC");
    expect(formatOccupantTime("2026-12-11T22:22:00Z", "")).toBe("11 Dec 2026, 22:22 UTC");
  });
});
