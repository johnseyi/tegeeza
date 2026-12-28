/**
 * ACTIVATION-001. A production app must only take reports against a database recorded as
 * production: a database recorded as local or staging may be in observe mode, which must never
 * apply in production. Any other app environment accepts the database's own setting (the database
 * itself fails closed when no setting is recorded).
 */
export function deploymentMatches(appEnv: string, databaseEnvironment: string | null): boolean {
  return appEnv !== "production" || databaseEnvironment === "production";
}
