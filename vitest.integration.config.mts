import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests run against the LOCAL Supabase stack only (`pnpm db:start` first).
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/unit/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    // Own intake login: provisioning it never disturbs a local demonstration server.
    env: { INTAKE_LOCAL_LOGIN: "intake_app_local_it" },
  },
});
