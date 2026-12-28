import { randomBytes } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

// Dedicated port; override with E2E_PORT. Playwright always starts its own server so a
// different app that happens to use the port is never tested by mistake.
const PORT = Number(process.env.E2E_PORT ?? 3210);
const FLAG_OFF_PORT = PORT + 1;
process.env.E2E_FLAG_OFF_URL = `http://localhost:${FLAG_OFF_PORT}`;
const LITE_PORT = PORT + 2;
process.env.E2E_LITE_URL = `http://localhost:${LITE_PORT}`;
const PREVIEW_PORT = PORT + 3;
process.env.E2E_PREVIEW_URL = `http://localhost:${PREVIEW_PORT}`;

// Per-run synthetic identities. The password exists only in this process tree's memory
// (inherited by workers through the environment); it is never printed or written to disk.
process.env.E2E_RUN ??= randomBytes(3).toString("hex");
process.env.E2E_PASSWORD ??= randomBytes(24).toString("base64url");
// Scheduler secret for the local delivery endpoint (READINESS-001 WP2); memory only, per run.
process.env.E2E_CRON_SECRET ??= randomBytes(32).toString("base64url");

// Diagnostic evidence is kept per run (GEN-009 §15): Playwright empties its output directory at
// the start of every run, which is how a Sprint 005 trace was lost before review. Each run gets
// its own artifacts and HTML report folder; the newest KEEP_RUNS are kept, older ones pruned.
process.env.E2E_STAMP ??= `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.env.E2E_RUN}`;
const KEEP_RUNS = 10;
if (!process.env.TEST_WORKER_INDEX) {
  for (const dir of ["test-results/runs", "playwright-report/runs"]) {
    try {
      const runs = readdirSync(dir).sort();
      for (const old of runs.slice(0, Math.max(0, runs.length - KEEP_RUNS + 1)))
        rmSync(`${dir}/${old}`, { recursive: true, force: true });
    } catch {
      /* first run: nothing to prune */
    }
  }
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  outputDir: `test-results/runs/${process.env.E2E_STAMP}`,
  reporter: process.env.CI
    ? "list"
    : [
        ["list"],
        [
          "html",
          { open: "never", outputFolder: `playwright-report/runs/${process.env.E2E_STAMP}` },
        ],
      ],
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "mobile-chromium", use: { ...devices["Pixel 7"] } },
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: [
    {
      // `pnpm test:e2e` builds first. The server reads the LOCAL Supabase stack's URL and
      // publishable key at start-up (requires `pnpm db:start`), and gets a fresh least-privilege
      // intake credential because guest reporting is ON for tests.
      command: `node scripts/with-local-supabase.ts pnpm exec next start --port ${PORT}`,
      url: `http://localhost:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        APP_ENV: "test",
        NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
        GUEST_REPORTING_ENABLED: "true",
        GUEST_PHOTOS_ENABLED: "true",
        GUEST_EXPERIENCE: "classic", // the classic page's own tests; /r → lite is tested on LITE_PORT
        // TEST ONLY: lets tests simulate distinct client addresses. Production must name a
        // header the hosting platform overwrites (docs/OPERATIONS.md).
        INTAKE_TRUSTED_IP_HEADER: "x-test-client-ip",
        // Own intake login: provisioning it never disturbs a local demonstration server.
        INTAKE_LOCAL_LOGIN: "intake_app_local_e2e",
        // Local scheduled delivery to Mailpit (synthetic recipients only), restricted login.
        NOTIFY_DELIVERY: "mailpit",
        CRON_SECRET: process.env.E2E_CRON_SECRET,
        // Scheduled housekeeping through the restricted maintenance login (READINESS-001).
        MAINTENANCE_JOBS: "on",
      },
    },
    {
      // Same build, guest reporting ON with the default experience: printed /r URLs serve the
      // lightweight page (GEN-010 §6).
      command: `node scripts/with-local-supabase.ts pnpm exec next start --port ${LITE_PORT}`,
      url: `http://localhost:${LITE_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        APP_ENV: "test",
        NEXT_PUBLIC_SITE_URL: `http://localhost:${LITE_PORT}`,
        INTAKE_LOCAL_LOGIN: "intake_app_local_lite", // own login: provisioning can't disturb :3210
        GUEST_REPORTING_ENABLED: "true",
        GUEST_PHOTOS_ENABLED: "true",
        INTAKE_TRUSTED_IP_HEADER: "x-test-client-ip",
      },
    },
    {
      // Same build with guest reporting OFF (default): proves the server-side gate.
      command: `node scripts/with-local-supabase.ts pnpm exec next start --port ${FLAG_OFF_PORT}`,
      url: `http://localhost:${FLAG_OFF_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { APP_ENV: "test", NEXT_PUBLIC_SITE_URL: `http://localhost:${FLAG_OFF_PORT}` },
    },
    {
      // READINESS-001 WP4: the same build configured as an ordinary PREVIEW deployment with the
      // guest and delivery flags deliberately ON. Previews must still refuse guest traffic.
      command: `node scripts/with-local-supabase.ts pnpm exec next start --port ${PREVIEW_PORT}`,
      url: `http://localhost:${PREVIEW_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        APP_ENV: "preview",
        NEXT_PUBLIC_SITE_URL: "https://preview.example.test", // reserved test domain, never served
        INTAKE_LOCAL_LOGIN: "intake_app_local_preview",
        GUEST_REPORTING_ENABLED: "true",
        INTAKE_TRUSTED_IP_HEADER: "x-test-client-ip",
      },
    },
  ],
});
