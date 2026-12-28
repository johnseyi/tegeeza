import { describe, expect, it } from "vitest";

import { DEFAULT_AFTER_SIGN_IN, safeNextPath } from "@/lib/security/safe-redirect";

describe("safeNextPath (open-redirect protection)", () => {
  it.each([
    ["/workspaces", "/workspaces"],
    ["/o/acme-properties", "/o/acme-properties"],
    ["/o/acme/b/123?tab=floors", "/o/acme/b/123?tab=floors"],
    ["/account/set-password", "/account/set-password"],
  ])("keeps allowed in-app path %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    "https://evil.example",
    "//evil.example",
    "///evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "/%2F%2Fevil.example",
    "/%5Cevil.example",
    "javascript:alert(1)",
    "/o/../../evil",
    "/sign-in",
    "/api/health",
    "/\u0000/o/x",
    "/o/x\r\nSet-Cookie: a=b",
    "",
    "o/relative",
    "/".padEnd(600, "a"),
  ])("rejects %j", (input) => {
    expect(safeNextPath(input)).toBe(DEFAULT_AFTER_SIGN_IN);
  });

  it("rejects non-strings", () => {
    expect(safeNextPath(undefined)).toBe(DEFAULT_AFTER_SIGN_IN);
    expect(safeNextPath(null)).toBe(DEFAULT_AFTER_SIGN_IN);
    expect(safeNextPath(["/o/x"])).toBe(DEFAULT_AFTER_SIGN_IN);
  });

  it("drops fragments and normalises dot segments", () => {
    expect(safeNextPath("/o/acme/./b/1#x")).toBe("/o/acme/b/1");
  });
});
