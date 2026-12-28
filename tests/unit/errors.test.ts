import { afterEach, describe, expect, it, vi } from "vitest";

import { classifyError, errorMessages, toSafeError } from "@/lib/errors";

const dbError = (code: string, message: string) => ({
  code,
  message,
  details: "Key (organization_id, name)=(aa…, Tower) already exists.",
  hint: "Grant the required privileges with: GRANT SELECT ON public.buildings TO anon;",
});

afterEach(() => vi.restoreAllMocks());

describe("classifyError", () => {
  it.each([
    [dbError("23514", "an organization must keep at least one active administrator"), "last_admin"],
    [
      dbError("42501", "members cannot change their own role, status or tenant company"),
      "self_change",
    ],
    [
      dbError("23514", "a exclusive occupancy is not permitted on a space of kind shared_office"),
      "occupancy_kind",
    ],
    [
      dbError("23514", "space kind office is incompatible with its current or future occupancies"),
      "space_kind_change",
    ],
    [
      dbError(
        "23P01",
        'conflicting key value violates exclusion constraint "occupancies_no_overlapping_exclusive"',
      ),
      "occupancy_overlap",
    ],
    [
      dbError(
        "23505",
        'duplicate key value violates unique constraint "buildings_organization_id_name_key"',
      ),
      "duplicate",
    ],
    [
      dbError("42501", 'new row violates row-level security policy for table "buildings"'),
      "forbidden",
    ],
    [
      dbError("23503", 'insert or update on table "floors" violates foreign key constraint'),
      "in_use",
    ],
    [dbError("PGRST116", "JSON object requested, multiple (or no) rows returned"), "not_found"],
    [dbError("23514", "tenant company is not active"), "tenant_inactive"],
    [
      dbError("23514", "tenant company has current or future occupancies"),
      "tenant_has_occupancies",
    ],
    [dbError("23514", "unknown time zone"), "invalid_timezone"],
    [dbError("XX000", "internal error in private.can_access_building"), "unknown"],
    [new Error("boom"), "unknown"],
    [null, "unknown"],
  ])("maps %j to %s", (error, kind) => {
    expect(classifyError(error)).toBe(kind);
  });
});

describe("toSafeError", () => {
  it("never exposes database text, schema, table, function or constraint names to users", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const samples = [
      dbError(
        "23505",
        'duplicate key value violates unique constraint "buildings_organization_id_name_key"',
      ),
      dbError("42501", "permission denied for table organizations"),
      dbError(
        "XX000",
        "error in private.has_support_grant(uuid) select * from public.support_access_grants",
      ),
    ];
    for (const sample of samples) {
      const safe = toSafeError(sample, "test.context");
      expect(Object.values(errorMessages)).toContain(safe.message);
      for (const leak of [
        "public.",
        "private.",
        "buildings_",
        "organizations",
        "support_access",
        "select ",
        "GRANT",
        "constraint",
      ]) {
        expect(safe.message).not.toContain(leak);
      }
      expect(safe.reference).toMatch(/^[0-9a-f]{12}$/);
    }
  });

  it("logs a redacted diagnostic in development and never logs tokens", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXZhbHVl";
    toSafeError({ code: "XX000", message: `failed with token ${jwt}` }, "test.redaction");
    const line = log.mock.calls.flat().join(" ");
    expect(line).toContain("test.redaction");
    expect(line).toContain("XX000");
    expect(line).not.toContain(jwt);
  });

  it("logs only code and reference for unexpected errors in production", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("APP_ENV", "production");
    try {
      toSafeError({ code: "XX000", message: "secret internal detail" }, "test.prod");
      toSafeError({ code: "23505", message: "duplicate" }, "test.expected");
    } finally {
      vi.unstubAllEnvs();
    }
    const line = log.mock.calls.flat().join(" ");
    expect(line).toContain("XX000");
    expect(line).not.toContain("secret internal detail");
    expect(line).not.toContain("test.expected"); // expected business outcomes are not logged in production
  });
});
