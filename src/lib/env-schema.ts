import { z } from "zod";

import { isCaCertificate } from "./db-tls";

/**
 * Environment contract. Pure (no side effects) so it can be unit tested.
 * Server-only variables must never use the NEXT_PUBLIC_ prefix.
 *
 * Supabase settings are server-only: all Supabase calls run on the server with the signed-in
 * user's session, so the browser never needs the URL or key and session cookies can be httpOnly.
 * Only the publishable (anon-level) key is accepted here. The privileged secret/service-role
 * key is deliberately not part of the application environment (see scripts/staff.ts).
 */
export const envSchema = z.object({
  // local/test: this machine. preview: per-branch hosted deployments (never guest reporting or
  // email). staging: the stable hosted rehearsal environment (synthetic data only).
  APP_ENV: z.enum(["local", "test", "preview", "staging", "production"]).default("local"),
  NEXT_PUBLIC_SITE_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3000"),
  SUPABASE_URL: z.url({ protocol: /^https?$/ }).optional(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(20).optional(),
  // Guest reporting (DEC-004 Option A). Off unless explicitly "true".
  GUEST_REPORTING_ENABLED: z.enum(["true", "false"]).default("false"),
  GUEST_PHOTOS_ENABLED: z.enum(["true", "false"]).default("false"),
  // Which guest page printed /r/<code> URLs show (GEN-010 §6): the lightweight page (default) or the
  // classic App Router page, kept as a controlled fallback. Printed URLs never change.
  GUEST_EXPERIENCE: z.enum(["lite", "classic"]).default("lite"),
  // Server-only connection for the least-privilege intake login role (never the service role).
  INTAKE_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  // Public root certificate (PEM) that the server-only database pools trust for
  // sslmode=verify-full (hosted Supabase chains to its own root CA). Required in hosted
  // environments for every database pool that is switched on. Not a secret.
  DATABASE_CA_CERT: z
    .string()
    .refine(isCaCertificate, { message: "must be a PEM certificate" })
    .optional(),
  INTAKE_DB_POOL_MAX: z.coerce.number().int().min(1).max(10).default(2),
  // HMAC secret that turns client addresses into rate-limit source keys (IPs are never stored).
  INTAKE_SOURCE_SECRET: z.string().min(32).optional(),
  // Header set (and overwritten) by the hosting platform with the client address. Unset = no
  // forwarding header is trusted and all guests share one source bucket.
  INTAKE_TRUSTED_IP_HEADER: z
    .string()
    .regex(/^[a-z0-9-]{1,64}$/)
    .optional(),
  // TRACKING-001: the retired path-based tracking exchange (GET /t/<token>). Only "allow" re-enables
  // it, and only for local or test environments. Hosted
  // environments refuse "allow" at start-up: production can never re-enable it.
  TRACKING_LEGACY_PATH: z.enum(["allow", "off"]).default("off"),
  // Scheduled notification delivery (READINESS-001 WP2). Off unless explicitly chosen.
  // "mailpit" is the local mail catcher (loopback only, never in preview or production);
  // "resend" is prepared but not activated (no live credentials are configured anywhere).
  NOTIFY_DELIVERY: z.enum(["off", "mailpit", "resend"]).default("off"),
  // Least-privilege login whose ONLY membership is notify_gateway (never the service role).
  NOTIFY_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  // Shared secret the scheduler sends as "Authorization: Bearer <secret>" (Vercel sets it
  // automatically from CRON_SECRET). At least 32 characters.
  CRON_SECRET: z.string().min(32).optional(),
  NOTIFY_FROM: z.email().optional(),
  RESEND_API_KEY: z.string().min(10).optional(),
  MAILPIT_URL: z.url({ protocol: /^http$/ }).default("http://127.0.0.1:54324"),
  // Scheduled housekeeping (READINESS-001 amendment): off unless "on". Runs intake.cleanup()
  // through a LOGIN role whose only membership is maintenance_gateway.
  MAINTENANCE_JOBS: z.enum(["off", "on"]).default("off"),
  MAINTENANCE_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  // Backlog age (seconds) above which the notification health check reports unhealthy.
  NOTIFY_BACKLOG_ALERT_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
});

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  override readonly name = "EnvValidationError";
}

/** Parse and validate environment variables. Messages name variables, never values. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new EnvValidationError(`Invalid environment configuration: ${problems}`);
  }
  const env = result.data;
  const hosted = isHostedEnvironment(env);
  if (hosted && !env.NEXT_PUBLIC_SITE_URL.startsWith("https://")) {
    throw new EnvValidationError(
      "Invalid environment configuration. NEXT_PUBLIC_SITE_URL must use https in hosted environments",
    );
  }
  if (
    (env.APP_ENV === "production" || env.APP_ENV === "staging") &&
    env.SUPABASE_URL &&
    !env.SUPABASE_URL.startsWith("https://")
  ) {
    throw new EnvValidationError(
      "Invalid environment configuration. SUPABASE_URL must use https in staging and production",
    );
  }
  if (
    (env.APP_ENV === "production" || env.APP_ENV === "staging") &&
    env.GUEST_REPORTING_ENABLED === "true"
  ) {
    const url = env.INTAKE_DATABASE_URL ? new URL(env.INTAKE_DATABASE_URL) : null;
    if (!url || url.searchParams.get("sslmode") !== "verify-full") {
      throw new EnvValidationError(
        "Invalid environment configuration. INTAKE_DATABASE_URL in hosted environments requires sslmode=verify-full",
      );
    }
    if (!env.DATABASE_CA_CERT) {
      throw new EnvValidationError(
        "Invalid environment configuration. INTAKE_DATABASE_URL in hosted environments requires DATABASE_CA_CERT",
      );
    }
    if (!env.INTAKE_SOURCE_SECRET || !env.INTAKE_TRUSTED_IP_HEADER) {
      throw new EnvValidationError(
        "Invalid environment configuration. Guest reporting in hosted environments requires INTAKE_SOURCE_SECRET and INTAKE_TRUSTED_IP_HEADER",
      );
    }
  }
  if (env.TRACKING_LEGACY_PATH === "allow" && env.APP_ENV !== "local" && env.APP_ENV !== "test") {
    throw new EnvValidationError(
      "Invalid environment configuration. TRACKING_LEGACY_PATH=allow is for local or test use only",
    );
  }
  if (env.NOTIFY_DELIVERY !== "off") {
    if (!env.CRON_SECRET || !env.NOTIFY_DATABASE_URL) {
      throw new EnvValidationError(
        "Invalid environment configuration. Notification delivery requires CRON_SECRET and NOTIFY_DATABASE_URL",
      );
    }
    if (
      env.NOTIFY_DELIVERY === "mailpit" &&
      (env.APP_ENV === "production" || env.APP_ENV === "preview")
    ) {
      throw new EnvValidationError(
        "Invalid environment configuration. NOTIFY_DELIVERY=mailpit is for local use only",
      );
    }
    if (env.NOTIFY_DELIVERY === "resend" && (!env.RESEND_API_KEY || !env.NOTIFY_FROM)) {
      throw new EnvValidationError(
        "Invalid environment configuration. NOTIFY_DELIVERY=resend requires RESEND_API_KEY and NOTIFY_FROM",
      );
    }
    if (hosted && new URL(env.NOTIFY_DATABASE_URL).searchParams.get("sslmode") !== "verify-full") {
      throw new EnvValidationError(
        "Invalid environment configuration. NOTIFY_DATABASE_URL outside local use requires sslmode=verify-full",
      );
    }
    if (hosted && !env.DATABASE_CA_CERT) {
      throw new EnvValidationError(
        "Invalid environment configuration. NOTIFY_DATABASE_URL outside local use requires DATABASE_CA_CERT",
      );
    }
  }
  if (env.MAINTENANCE_JOBS === "on") {
    if (!env.CRON_SECRET || !env.MAINTENANCE_DATABASE_URL) {
      throw new EnvValidationError(
        "Invalid environment configuration. Scheduled maintenance requires CRON_SECRET and MAINTENANCE_DATABASE_URL",
      );
    }
    if (
      hosted &&
      new URL(env.MAINTENANCE_DATABASE_URL).searchParams.get("sslmode") !== "verify-full"
    ) {
      throw new EnvValidationError(
        "Invalid environment configuration. MAINTENANCE_DATABASE_URL outside local use requires sslmode=verify-full",
      );
    }
    if (hosted && !env.DATABASE_CA_CERT) {
      throw new EnvValidationError(
        "Invalid environment configuration. MAINTENANCE_DATABASE_URL outside local use requires DATABASE_CA_CERT",
      );
    }
  }
  return env;
}

/** Supabase settings, or a configuration error that names the missing variables only. */
export function requireSupabaseConfig(env: Env): { url: string; publishableKey: string } {
  const missing = [
    env.SUPABASE_URL ? null : "SUPABASE_URL",
    env.SUPABASE_PUBLISHABLE_KEY ? null : "SUPABASE_PUBLISHABLE_KEY",
  ].filter((name): name is string => name !== null);
  if (missing.length > 0 || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    throw new EnvValidationError(
      `Supabase is not configured. Missing: ${missing.join(", ")}. ` +
        "Locally, start the app with `pnpm dev` (reads the local stack via `supabase status`).",
    );
  }
  return { url: env.SUPABASE_URL, publishableKey: env.SUPABASE_PUBLISHABLE_KEY };
}

/** Hosted deployments (Vercel): previews, staging and production. Local/test run on this machine. */
export function isHostedEnvironment(env: Pick<Env, "APP_ENV">): boolean {
  return env.APP_ENV === "preview" || env.APP_ENV === "staging" || env.APP_ENV === "production";
}

/**
 * Guest reporting is never served by an ordinary preview deployment, whatever its flag says:
 * previews are per-branch builds that must not accept real reports (READINESS-001 WP4).
 */
export function guestReportingAllowed(
  env: Pick<Env, "APP_ENV" | "GUEST_REPORTING_ENABLED">,
): boolean {
  return env.GUEST_REPORTING_ENABLED === "true" && env.APP_ENV !== "preview";
}

/**
 * TRACKING-001: whether the retired path-based tracking exchange may run. Never outside local or
 * test, whatever the configuration says (parseEnv also rejects the setting there).
 */
export function trackingLegacyPathAllowed(
  env: Pick<Env, "APP_ENV" | "TRACKING_LEGACY_PATH">,
): boolean {
  return (
    env.TRACKING_LEGACY_PATH === "allow" && (env.APP_ENV === "local" || env.APP_ENV === "test")
  );
}

/** Previews never deliver notifications, whatever their configuration says. */
export function notificationDeliveryAllowed(
  env: Pick<Env, "APP_ENV" | "NOTIFY_DELIVERY">,
): boolean {
  return env.NOTIFY_DELIVERY !== "off" && env.APP_ENV !== "preview";
}

/** Previews never run scheduled maintenance, whatever their configuration says. */
export function maintenanceJobsAllowed(env: Pick<Env, "APP_ENV" | "MAINTENANCE_JOBS">): boolean {
  return env.MAINTENANCE_JOBS === "on" && env.APP_ENV !== "preview";
}

/**
 * Printed signs carry a visible marking outside production, so a demonstration, test or staging
 * sign can never be mistaken for a live customer sign. Null only in production.
 */
export function signEnvironmentMarking(
  env: Pick<Env, "APP_ENV">,
): "demonstration" | "test" | "preview" | "staging" | null {
  switch (env.APP_ENV) {
    case "production":
      return null;
    case "local":
      return "demonstration";
    default:
      return env.APP_ENV;
  }
}

/**
 * The site URL to use. Previews may omit NEXT_PUBLIC_SITE_URL and fall back to the platform's
 * stable branch URL (or the deployment URL), so no unregistered domain is ever hardcoded.
 */
export function resolveSiteUrl(source: Record<string, string | undefined>): string | undefined {
  if (source.NEXT_PUBLIC_SITE_URL) return source.NEXT_PUBLIC_SITE_URL;
  if (source.APP_ENV !== "preview") return undefined;
  const host = source.VERCEL_BRANCH_URL || source.VERCEL_URL;
  return host && /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : undefined;
}
