import { describe, expect, it } from "vitest";

import { hasRecentLinkSignIn, isRecoveryTokenHash } from "@/features/auth/recovery";

const now = 1_800_000_000;

describe("password changes require a recent emailed-link sign-in", () => {
  it("accepts an otp sign-in within 15 minutes", () => {
    expect(hasRecentLinkSignIn([{ method: "otp", timestamp: now - 60 }], now)).toBe(true);
  });

  it.each([
    ["password sign-in", [{ method: "password", timestamp: now - 10 }]],
    ["old link sign-in", [{ method: "otp", timestamp: now - 16 * 60 }]],
    ["future timestamp", [{ method: "otp", timestamp: now + 3600 }]],
    ["missing amr", undefined],
    ["malformed amr", [{ method: "otp", timestamp: "recent" }]],
    ["not an array", { method: "otp", timestamp: now }],
  ])("rejects %s", (_label, amr) => {
    expect(hasRecentLinkSignIn(amr, now)).toBe(false);
  });

  it("validates token hash shape before it reaches Auth", () => {
    expect(isRecoveryTokenHash("a".repeat(56))).toBe(true);
    expect(isRecoveryTokenHash("short")).toBe(false);
    expect(isRecoveryTokenHash("abc def ghi jkl mno pqr")).toBe(false);
    expect(isRecoveryTokenHash(`${"a".repeat(20)}'"<script>`)).toBe(false);
  });
});
