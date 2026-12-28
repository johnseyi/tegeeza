/**
 * ACTIVATION-001 browser checks and evidence (synthetic). Own test directory, ports, output folder
 * and intake logins. Global setup switches the LOCAL database to enforce for this run; global
 * teardown restores local observe (also when the run fails).
 *
 *   pnpm test:activation
 */
import { randomBytes } from "node:crypto";

import { defineConfig } from "@playwright/test";

const LITE = 3270;
const CLASSIC = 3271;
process.env.ACTIVATION_RUN ??= `a${randomBytes(3).toString("hex")}`;
process.env.ACTIVATION_CLASSIC_URL = `http://localhost:${CLASSIC}`;

const server = (port: number, experience: "lite" | "classic", login: string) => ({
  command: `node scripts/with-local-supabase.ts pnpm exec next start -H 127.0.0.1 -p ${port}`,
  url: `http://127.0.0.1:${port}/api/health`,
  reuseExistingServer: false,
  timeout: 120_000,
  env: {
    APP_ENV: "local",
    NEXT_PUBLIC_SITE_URL: `http://localhost:${port}`,
    GUEST_REPORTING_ENABLED: "true",
    GUEST_PHOTOS_ENABLED: "false",
    GUEST_EXPERIENCE: experience,
    INTAKE_LOCAL_LOGIN: login,
  },
});

export default defineConfig({
  testDir: "./tests/activation",
  outputDir: "test-results/activation-runner",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 300_000,
  reporter: [["list"]],
  globalSetup: "./tests/activation/setup.ts",
  globalTeardown: "./tests/activation/teardown.ts",
  use: {
    baseURL: `http://localhost:${LITE}`,
    trace: "off",
    actionTimeout: 30_000,
    navigationTimeout: 60_000,
  },
  webServer: [
    server(LITE, "lite", "intake_app_local_ac1"),
    server(CLASSIC, "classic", "intake_app_local_ac2"),
  ],
});
