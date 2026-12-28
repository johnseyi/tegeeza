import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

// Reproducible slow-network measurements (GEN-006 §4). Not part of `pnpm test:e2e`.
// Run: pnpm db:start && pnpm build && pnpm perf
const PORT = Number(process.env.PERF_PORT ?? 3220);
process.env.E2E_RUN ??= randomBytes(3).toString("hex");
process.env.E2E_PASSWORD ??= randomBytes(24).toString("base64url");

// Fresh measurements per run (main process only); per-test parts are merged into results.json.
if (!process.env.TEST_WORKER_INDEX) rmSync("test-results/perf", { recursive: true, force: true });

export default defineConfig({
  testDir: "./tests/perf",
  // Own output folder: the default (test-results/) is emptied at start and would delete the
  // per-run E2E evidence kept under test-results/runs (GEN-009 §15).
  outputDir: "test-results/perf-artifacts",
  workers: 1, // measurements must not compete for CPU
  fullyParallel: false,
  reporter: [["list"]],
  timeout: 15 * 60_000,
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  use: { baseURL: `http://localhost:${PORT}`, ...devices["Pixel 7"] },
  webServer: {
    command: `node scripts/with-local-supabase.ts pnpm exec next start --port ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      APP_ENV: "test",
      NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}`,
      GUEST_REPORTING_ENABLED: "true",
      GUEST_PHOTOS_ENABLED: "true",
      GUEST_EXPERIENCE: "classic", // /r measures the classic page, /g the lightweight one
      INTAKE_TRUSTED_IP_HEADER: "x-test-client-ip", // test only: one synthetic source per run
      INTAKE_LOCAL_LOGIN: "intake_app_local_perf", // own login: never disturbs a demo server
    },
  },
});
