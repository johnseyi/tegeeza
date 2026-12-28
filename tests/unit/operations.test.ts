import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: { INTAKE_SOURCE_SECRET: "unit-test-secret-".padEnd(48, "x") },
}));

const { generateToken } = await import("@/lib/intake/tokens");
const { isHandle, tokenForHandle, trackingCookieOptions, trackingHandle } =
  await import("@/lib/intake/tracking-session");
const { inboxFilterSchema, parseInboxFilters, searchPattern } =
  await import("@/features/operations/queries");
const { classifyError } = await import("@/lib/errors");

describe("tracking-link exchange (DEC-049)", () => {
  it("derives a stable, URL-safe handle that doesn't contain the token", () => {
    const token = generateToken("trk");
    const handle = trackingHandle(token);
    expect(handle).not.toBeNull();
    expect(isHandle(handle!)).toBe(true);
    expect(trackingHandle(token)).toBe(handle);
    expect(token).not.toContain(handle!);
    expect(handle).not.toContain(token.slice(4, 20));
  });

  it("refuses non-tracking tokens", () => {
    expect(trackingHandle(generateToken("loc"))).toBeNull();
    expect(trackingHandle("trk_short")).toBeNull();
  });

  it("accepts a cookie only for its own handle — no cross-ticket confusion", () => {
    const a = generateToken("trk");
    const b = generateToken("trk");
    const ha = trackingHandle(a)!;
    const hb = trackingHandle(b)!;
    expect(tokenForHandle(ha, a)).toBe(a);
    expect(tokenForHandle(hb, b)).toBe(b);
    expect(tokenForHandle(ha, b)).toBeNull(); // B's cookie can never show A's ticket
    expect(tokenForHandle(hb, a)).toBeNull();
    expect(tokenForHandle(ha, undefined)).toBeNull();
    expect(tokenForHandle("../../etc", a)).toBeNull();
    expect(tokenForHandle(ha, `${a}x`)).toBeNull();
  });

  it("scopes the cookie to the handle path, HttpOnly, SameSite=Lax", () => {
    const opts = trackingCookieOptions("A".repeat(24), true);
    expect(opts).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: `/t/v/${"A".repeat(24)}`,
    });
  });
});

describe("inbox filters (database-side, bounded)", () => {
  it("falls back to safe defaults for malformed input instead of erroring", () => {
    const f = parseInboxFilters({
      status: "drop table",
      category: "../x",
      building: "not-a-uuid",
      priority: "critical",
      assignee: "someone",
      page: "-4",
      q: "  ",
    });
    expect(f).toEqual({ status: "open", page: 1 });
  });

  it("caps paging and keeps valid values", () => {
    const f = parseInboxFilters({
      status: "in_progress",
      priority: "urgent",
      assignee: "none",
      page: ["99999"],
    });
    expect(f.status).toBe("in_progress");
    expect(f.priority).toBe("urgent");
    expect(f.assignee).toBe("none");
    expect(f.page).toBe(1);
    expect(inboxFilterSchema.parse({ page: "3" }).page).toBe(3);
  });

  it("neutralises LIKE and PostgREST wildcards in search text", () => {
    expect(searchPattern("AC 50% _broken_ *now* \\x")).toBe("%ac 50 broken now x%");
    expect(searchPattern("%%__**")).toBeNull();
    expect(searchPattern("R-3F1T8N")).toBe("%r-3f1t8n%");
  });
});

describe("ticket operation errors map to plain language", () => {
  it.each([
    ["TK001", "invalid_transition"],
    ["TK003", "not_eligible"],
    ["TK004", "stale"],
    ["TK005", "invalid"],
    ["TK006", "has_active_work"],
    ["42501", "forbidden"],
  ])("%s → %s", (code, kind) => {
    expect(classifyError({ code, message: "raw database text" })).toBe(kind);
  });
});
