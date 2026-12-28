/**
 * Local-only least-privilege database logins (DEC-004 Option A, DEC-053).
 *
 * - `intake_app_local`: member of `intake_gateway` only (guest reporting).
 * - `notify_worker_local`: member of `notify_gateway` only (notification worker).
 * - `notify_endpoint_local`: member of `notify_gateway` only (local server running the scheduled
 *   delivery endpoint).
 *
 * On every start the login gets a fresh random password; the connection string is handed to the
 * process in memory and never written anywhere that persists. Production credentials are
 * created and rotated by an operator (docs/OPERATIONS.md).
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";

import { assertNotProduction, localSql } from "./local-supabase.ts";

export const LOCAL_INTAKE_ROLE = "intake_app_local";
export const LOCAL_NOTIFY_ROLE = "notify_worker_local";

export function provisionLocalIntakeLogin(): { url: string; sourceSecret: string } {
  // A second guest-enabled local server (e.g. the E2E lightweight-page server) uses its own login,
  // so provisioning one server's fresh password never breaks another's connections.
  const custom = process.env.INTAKE_LOCAL_LOGIN;
  const role =
    custom && /^intake_app_local_[a-z0-9]{1,20}$/.test(custom) ? custom : LOCAL_INTAKE_ROLE;
  return {
    url: provisionLocalLogin(role, "intake_gateway"),
    sourceSecret: randomBytes(32).toString("base64url"),
  };
}

/** Least-privilege login for the local notification worker. */
export function provisionLocalNotifyLogin(): string {
  return provisionLocalLogin(LOCAL_NOTIFY_ROLE, "notify_gateway");
}

/**
 * Separate least-privilege login for a local server running the scheduled delivery endpoint
 * (READINESS-001 WP2), so the worker's fresh password never breaks the server's connections.
 */
export const LOCAL_NOTIFY_ENDPOINT_ROLE = "notify_endpoint_local";

/** Least-privilege login for a local server running scheduled housekeeping. */
export function provisionLocalMaintenanceLogin(): string {
  return provisionLocalLogin("maintenance_local", "maintenance_gateway");
}
export function provisionLocalNotifyEndpointLogin(): string {
  return provisionLocalLogin(LOCAL_NOTIFY_ENDPOINT_ROLE, "notify_gateway");
}

const PASSWORD_STATEMENT = "<password>";

/**
 * Sets the password without it reaching the server log (log_statement = ddl locally). Logging is
 * switched off by SEPARATE statements first, inside one transaction on the same connection: a
 * multi-statement string would be logged whole on arrival, password included.
 */
/** PostgreSQL's stored SCRAM-SHA-256 verifier format (RFC 5802/7677), computed locally. */
export function scramVerifier(password: string, salt = randomBytes(16), iterations = 4096): string {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const storedKey = createHash("sha256").update(clientKey).digest();
  const serverKey = createHmac("sha256", salted).update("Server Key").digest();
  return [
    "SCRAM-SHA-256$",
    String(iterations),
    ":",
    salt.toString("base64"),
    "$",
    storedKey.toString("base64"),
    ":",
    serverKey.toString("base64"),
  ].join("");
}

function setPasswordUnlogged(role: string, password: string) {
  localSql("begin");
  try {
    localSql("set local log_statement = 'none'");
    localSql("set local log_min_error_statement = 'panic'");
    localSql("set local log_min_duration_statement = -1");
    // A SCRAM-SHA-256 verifier, not the password: even if this statement were ever logged
    // (e.g. a reconnect outside this transaction), the plaintext is in no SQL at all.
    localSql(
      `alter role ${role} login inherit connection limit 20 password '${scramVerifier(password)}'`,
    );
    localSql("commit");
  } catch (error) {
    try {
      localSql("rollback");
    } catch {
      /* the connection is reset by the worker on failure */
    }
    throw error;
  }
}

function provisionLocalLogin(
  role: string,
  gateway:
    | "intake_gateway"
    | "notify_gateway"
    | "maintenance_gateway"
    | "commercial_gateway"
    | "readiness_gateway"
    | "activation_gateway",
  membership = "",
): string {
  assertNotProduction();
  const password = randomBytes(24).toString("base64url");
  const statements = [
    `do $$ begin
       if not exists (select 1 from pg_catalog.pg_roles where rolname = '${role}') then
         create role ${role} login inherit connection limit 20;
       end if;
     end $$`,
    PASSWORD_STATEMENT,

    `grant ${gateway} to ${role}${membership}`,
    `alter role ${role} set statement_timeout = '5s'`,
    `alter role ${role} set idle_in_transaction_session_timeout = '10s'`,
    `alter role ${role} set lock_timeout = '3s'`,
  ];
  // Direct local connection (GEN-012 §3): the password stays in memory — never in a process
  // argument list or a file — and every statement is bounded by the same timeouts as test SQL.
  for (const [i, statement] of statements.entries()) {
    try {
      if (statement === PASSWORD_STATEMENT) setPasswordUnlogged(role, password);
      else localSql(statement);
    } catch {
      throw new Error(`Could not provision the local ${gateway} credential (step ${i + 1})`);
    }
  }
  return `postgresql://${role}:${password}@127.0.0.1:54322/postgres`;
}

/**
 * COMM-001: a PERSONAL local login for one commercial operator (`op_local_<name>`) or platform
 * readiness reviewer (`rd_local_<name>`). Member of its gateway with INHERIT and without SET, so it
 * can never assume the gateway (or any other) role. Fresh password on every call, in memory only.
 * Registration in commercial.operators / readiness.reviewers is done by the database owner
 * (scripts/commercial.ts).
 */
export function provisionLocalPersonalLogin(
  role: string,
  gateway: "commercial_gateway" | "readiness_gateway" | "activation_gateway",
): string {
  const pattern = {
    commercial_gateway: /^op_[a-z0-9_]{2,40}$/,
    readiness_gateway: /^rd_[a-z0-9_]{2,40}$/,
    activation_gateway: /^act_[a-z0-9_]{2,40}$/,
  }[gateway];
  if (!pattern.test(role)) throw new Error(`Invalid personal login name for ${gateway}`);
  return provisionLocalLogin(role, gateway, " with inherit true, set false");
}
