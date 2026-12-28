/**
 * Runs a command (e.g. `next dev`) with the LOCAL Supabase stack's URL and publishable key, plus
 * a freshly provisioned least-privilege intake credential, in its environment, read from `supabase status` at start-up. Nothing is written to disk and the
 * privileged secret key is never passed to the application.
 *
 * Usage: node scripts/with-local-supabase.ts <command> [...args]
 */
import { spawn } from "node:child_process";

import {
  provisionLocalIntakeLogin,
  provisionLocalMaintenanceLogin,
  provisionLocalNotifyEndpointLogin,
} from "./lib/intake-credential.ts";
import { readLocalStatus } from "./lib/local-supabase.ts";

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("Usage: node scripts/with-local-supabase.ts <command> [...args]");
  process.exit(2);
}

let status;
let intake;
let notifyUrl: string | null = null;
let maintenanceUrl: string | null = null;
try {
  status = readLocalStatus();
  // Only a server with guest reporting ON gets an intake credential (least privilege).
  intake = process.env.GUEST_REPORTING_ENABLED === "true" ? provisionLocalIntakeLogin() : null;
  // Only a server with local scheduled delivery ON gets a notify credential (least privilege).
  notifyUrl =
    process.env.NOTIFY_DELIVERY === "mailpit" ? provisionLocalNotifyEndpointLogin() : null;
  // Only a server with scheduled housekeeping ON gets a maintenance credential.
  maintenanceUrl = process.env.MAINTENANCE_JOBS === "on" ? provisionLocalMaintenanceLogin() : null;
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Could not read the local Supabase stack.",
  );
  process.exit(1);
}

// Never hand privileged keys to the application, even if the operator's shell exports them.
const PRIVILEGED =
  /^(SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY|SERVICE_ROLE.*|.*SERVICE_ROLE_KEY)$/;
const inherited = { ...process.env };
for (const name of Object.keys(inherited)) {
  if (PRIVILEGED.test(name)) delete inherited[name];
}

const child = spawn(command, args, {
  stdio: "inherit",
  env: {
    ...inherited,
    SUPABASE_URL: status.apiUrl,
    SUPABASE_PUBLISHABLE_KEY: status.publishableKey,
    // Least-privilege guest-intake login (fresh password each start; memory only).
    ...(intake
      ? {
          INTAKE_DATABASE_URL: intake.url,
          INTAKE_SOURCE_SECRET: process.env.INTAKE_SOURCE_SECRET ?? intake.sourceSecret,
        }
      : {}),
    // TRACKING-001: local development keeps old path-based tracking links working. Local or test only; hosted environments refuse this setting.
    // Default "allow" only for local development and demonstrations; test servers (APP_ENV=test)
    // run with it off, exactly like hosted environments.
    TRACKING_LEGACY_PATH:
      process.env.TRACKING_LEGACY_PATH ??
      ((process.env.APP_ENV ?? "local") === "local" ? "allow" : "off"),
    ...(notifyUrl ? { NOTIFY_DATABASE_URL: notifyUrl } : {}),
    ...(maintenanceUrl ? { MAINTENANCE_DATABASE_URL: maintenanceUrl } : {}),
  },
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => child.kill(sig));
}
