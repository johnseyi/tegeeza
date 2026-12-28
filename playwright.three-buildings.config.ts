/**
 * COMM-001 generic three-building commercial demonstration (synthetic). NOT part of the regression
 * suite: own test directory, port, output folder and intake login. Non-destructive: each run is a
 * separate copy keyed by DEMO_RUN; nothing is reset and no other profile is touched.
 *
 *   pnpm demo:three-buildings
 *
 * The app listens on loopback only; the browser reaches it as http://tegeeza-demo.test:3260.
 */
import { randomBytes } from "node:crypto";

import { defineConfig } from "@playwright/test";

const PORT = 3260;
export const DEMO_HOST = "tegeeza-demo.test";
process.env.THREE_BUILDINGS_PASSWORD ??= randomBytes(24).toString("base64url"); // in memory only
process.env.DEMO_RUN ??= `t${Date.now().toString(36)}`;

export default defineConfig({
  testDir: "./tests/demo-commercial",
  outputDir: "test-results/three-buildings-runner",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 1_800_000,
  reporter: [["list"]],
  globalSetup: "./tests/demo-commercial/setup.ts",
  use: {
    baseURL: `http://${DEMO_HOST}:${PORT}`,
    launchOptions: { args: [`--host-resolver-rules=MAP ${DEMO_HOST} 127.0.0.1`] },
    trace: "off",
    actionTimeout: 60_000,
    navigationTimeout: 90_000,
  },
  webServer: {
    command: `node scripts/with-local-supabase.ts pnpm exec next start -H 127.0.0.1 -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      APP_ENV: "local",
      NEXT_PUBLIC_SITE_URL: `http://${DEMO_HOST}:${PORT}`,
      GUEST_REPORTING_ENABLED: "true",
      GUEST_PHOTOS_ENABLED: "false",
      INTAKE_LOCAL_LOGIN: "intake_app_local_tb",
    },
  },
});
