import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { assertLocalUrl, assertNotProduction, sqlLiteral } from "../../scripts/lib/local-supabase";
import { validateEmail, validateRole, validateSlug } from "../../scripts/lib/staff-core";

describe("operator scripts refuse remote and production targets", () => {
  it.each(["http://127.0.0.1:54321", "http://localhost:54321", "http://[::1]:54321"])(
    "accepts %s",
    (url) => {
      expect(() => assertLocalUrl(url)).not.toThrow();
    },
  );

  it.each([
    "https://abcdefghijklmnop.supabase.co",
    "http://abcdefghijklmnop.supabase.co",
    "https://127.0.0.1:54321",
    "http://10.0.0.5:54321",
    "http://127.0.0.1.evil.example:54321",
    "not a url",
  ])("rejects %s", (url) => {
    expect(() => assertLocalUrl(url)).toThrow(/Refusing/);
  });

  it("refuses to run when APP_ENV or NODE_ENV is production", () => {
    expect(() => assertNotProduction({ APP_ENV: "production" })).toThrow(/production/);
    expect(() => assertNotProduction({ NODE_ENV: "production" })).toThrow(/production/);
    expect(() => assertNotProduction({ APP_ENV: "local", NODE_ENV: "development" })).not.toThrow();
  });
});

describe("operator input validation", () => {
  it("accepts only synthetic .test identities", () => {
    expect(validateEmail("Alice.Admin@Example.TEST")).toBe("alice.admin@example.test");
    for (const bad of [
      "alice@gmail.com",
      "alice@example.com",
      "a@test",
      "a b@x.test",
      "@x.test",
      "a@x.test.com",
    ]) {
      expect(() => validateEmail(bad)).toThrow(/synthetic/);
    }
  });

  it("requires an explicit, known role and a valid slug", () => {
    expect(() => validateRole(undefined)).toThrow(/explicit --role/);
    expect(() => validateRole("superuser")).toThrow(/explicit --role/);
    expect(validateRole("building_manager")).toBe("building_manager");
    expect(() => validateSlug("Bad Slug")).toThrow();
    expect(validateSlug("alpha-properties")).toBe("alpha-properties");
  });

  it("quotes SQL literals", () => {
    expect(sqlLiteral("O'Brien")).toBe("'O''Brien'");
    expect(() => sqlLiteral("a\u0000b")).toThrow();
  });
});

describe("privileged credentials never reach application code", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry)) files.push(full);
    }
  };
  walk(path.resolve(__dirname, "../../src"));

  it("src/ has no service-role/secret key, admin API or operator-script imports", () => {
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const forbidden of [
        /SERVICE_ROLE/i,
        /SECRET_KEY/,
        /service_role/,
        /auth\.admin/,
        /scripts\/lib/,
        /NEXT_PUBLIC_SUPABASE/,
      ]) {
        expect(`${path.relative(process.cwd(), file)}: ${forbidden.test(source)}`).toBe(
          `${path.relative(process.cwd(), file)}: false`,
        );
      }
    }
  });

  it("src/ has no platform-support code path (prohibited until reads are audited, TD-AUDIT)", () => {
    for (const file of files.filter((f) => !f.endsWith("database.types.ts"))) {
      expect(readFileSync(file, "utf8")).not.toMatch(
        /support_access|platform_staff|has_support_grant/,
      );
    }
  });

  it("src/ never creates a browser Supabase client", () => {
    for (const file of files) {
      expect(readFileSync(file, "utf8")).not.toMatch(/createBrowserClient/);
    }
  });
});
