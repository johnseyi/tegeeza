import { describe, expect, it } from "vitest";

import {
  EnvValidationError,
  parseEnv,
  guestReportingAllowed,
  notificationDeliveryAllowed,
  resolveSiteUrl,
  signEnvironmentMarking,
  maintenanceJobsAllowed,
} from "@/lib/env-schema";
import { m } from "@/messages/en";

describe("parseEnv", () => {
  it("applies safe local defaults", () => {
    expect(parseEnv({})).toEqual({
      APP_ENV: "local",
      NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
      GUEST_REPORTING_ENABLED: "false",
      GUEST_PHOTOS_ENABLED: "false",
      GUEST_EXPERIENCE: "lite", // DEC-058: printed /r URLs serve the lightweight page by default
      INTAKE_DB_POOL_MAX: 2,
      NOTIFY_DELIVERY: "off", // READINESS-001: scheduled delivery is off unless chosen
      MAILPIT_URL: "http://127.0.0.1:54324",
      NOTIFY_BACKLOG_ALERT_SECONDS: 900,
      MAINTENANCE_JOBS: "off", // scheduled housekeeping is off unless chosen
      TRACKING_LEGACY_PATH: "off", // TRACKING-001: path-based tracking links are retired
    });
  });

  it("accepts only the two guest experiences", () => {
    expect(parseEnv({ GUEST_EXPERIENCE: "classic" }).GUEST_EXPERIENCE).toBe("classic");
    expect(() => parseEnv({ GUEST_EXPERIENCE: "other" })).toThrow();
  });

  it("accepts valid values", () => {
    const env = parseEnv({ APP_ENV: "test", NEXT_PUBLIC_SITE_URL: "http://localhost:3100" });
    expect(env.APP_ENV).toBe("test");
  });

  it("rejects an unknown environment name", () => {
    expect(() => parseEnv({ APP_ENV: "staging" })).toThrow(EnvValidationError);
  });

  it("rejects a non-http URL", () => {
    expect(() => parseEnv({ NEXT_PUBLIC_SITE_URL: "javascript:alert(1)" })).toThrow(
      /NEXT_PUBLIC_SITE_URL/,
    );
  });

  it("requires https in production", () => {
    expect(() =>
      parseEnv({ APP_ENV: "production", NEXT_PUBLIC_SITE_URL: "http://example.test" }),
    ).toThrow(/https/);
  });

  it("names the variable but never echoes the offending value", () => {
    const secretLooking = "not-a-url-but-sensitive-1234567890";
    try {
      parseEnv({ NEXT_PUBLIC_SITE_URL: secretLooking });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toContain("NEXT_PUBLIC_SITE_URL");
      expect(String(error)).not.toContain(secretLooking);
    }
  });
});

describe("environment isolation (READINESS-001 WP4)", () => {
  const https = "https://staging.example.test";
  it("ordinary previews never serve guest reporting or deliver email, whatever the flags say", () => {
    expect(guestReportingAllowed({ APP_ENV: "preview", GUEST_REPORTING_ENABLED: "true" })).toBe(
      false,
    );
    expect(notificationDeliveryAllowed({ APP_ENV: "preview", NOTIFY_DELIVERY: "resend" })).toBe(
      false,
    );
    expect(guestReportingAllowed({ APP_ENV: "staging", GUEST_REPORTING_ENABLED: "true" })).toBe(
      true,
    );
    expect(guestReportingAllowed({ APP_ENV: "production", GUEST_REPORTING_ENABLED: "false" })).toBe(
      false,
    );
  });
  it("marks every non-production sign and only production signs are unmarked", () => {
    expect(signEnvironmentMarking({ APP_ENV: "production" })).toBeNull();
    expect(signEnvironmentMarking({ APP_ENV: "local" })).toBe("demonstration");
    for (const e of ["test", "preview", "staging"] as const) {
      expect(signEnvironmentMarking({ APP_ENV: e })).toBe(e);
    }
  });
  it("staging is hosted: https and the production intake safeguards apply", () => {
    expect(() => parseEnv({ APP_ENV: "staging" })).toThrow(/https/);
    expect(() =>
      parseEnv({
        APP_ENV: "staging",
        NEXT_PUBLIC_SITE_URL: https,
        GUEST_REPORTING_ENABLED: "true",
      }),
    ).toThrow(/verify-full/);
    expect(parseEnv({ APP_ENV: "staging", NEXT_PUBLIC_SITE_URL: https }).APP_ENV).toBe("staging");
  });
  it("a preview without a configured site URL uses the platform's branch URL, never a guessed domain", () => {
    expect(resolveSiteUrl({ APP_ENV: "preview", VERCEL_BRANCH_URL: "app-git-x.vercel.app" })).toBe(
      "https://app-git-x.vercel.app",
    );
    expect(resolveSiteUrl({ APP_ENV: "preview", VERCEL_URL: "app-abc123.vercel.app" })).toBe(
      "https://app-abc123.vercel.app",
    );
    expect(resolveSiteUrl({ APP_ENV: "production", VERCEL_URL: "app.vercel.app" })).toBeUndefined();
    expect(resolveSiteUrl({ APP_ENV: "preview", VERCEL_URL: "evil.test/path?x" })).toBeUndefined();
    expect(
      resolveSiteUrl({
        APP_ENV: "preview",
        NEXT_PUBLIC_SITE_URL: https,
        VERCEL_URL: "a.vercel.app",
      }),
    ).toBe(https);
  });
});

describe("environment labels (BRAND-001 completion)", () => {
  it("every non-production environment has a footer label matching its sign marking; production has none", () => {
    for (const APP_ENV of ["local", "test", "preview", "staging"] as const) {
      const key = signEnvironmentMarking({ APP_ENV });
      expect(key).not.toBeNull();
      expect(m.app.environmentLabel[key!]).toMatch(/synthetic data only|not for live use/);
    }
    expect(signEnvironmentMarking({ APP_ENV: "production" })).toBeNull();
    expect(JSON.stringify(m.app)).not.toContain("Provisional build");
  });
});

describe("scheduled maintenance contract (READINESS-001 amendment)", () => {
  const login = "postgresql://maintenance_local:x@127.0.0.1:54322/postgres";
  it("requires the scheduler secret and the restricted login when on", () => {
    expect(() => parseEnv({ MAINTENANCE_JOBS: "on" })).toThrow(/CRON_SECRET/);
    expect(
      parseEnv({
        MAINTENANCE_JOBS: "on",
        CRON_SECRET: "s".repeat(32),
        MAINTENANCE_DATABASE_URL: login,
      }).MAINTENANCE_JOBS,
    ).toBe("on");
  });
  it("requires verify-full TLS on hosted environments and never runs on previews", () => {
    expect(() =>
      parseEnv({
        APP_ENV: "staging",
        NEXT_PUBLIC_SITE_URL: "https://staging.example.test",
        MAINTENANCE_JOBS: "on",
        CRON_SECRET: "s".repeat(32),
        MAINTENANCE_DATABASE_URL: login,
      }),
    ).toThrow(/verify-full/);
    expect(() =>
      parseEnv({
        APP_ENV: "staging",
        NEXT_PUBLIC_SITE_URL: "https://staging.example.test",
        MAINTENANCE_JOBS: "on",
        CRON_SECRET: "s".repeat(32),
        MAINTENANCE_DATABASE_URL: `${login}?sslmode=verify-full`,
      }),
    ).toThrow(/DATABASE_CA_CERT/);
    expect(maintenanceJobsAllowed({ APP_ENV: "preview", MAINTENANCE_JOBS: "on" })).toBe(false);
    expect(maintenanceJobsAllowed({ APP_ENV: "staging", MAINTENANCE_JOBS: "on" })).toBe(true);
  });
});
