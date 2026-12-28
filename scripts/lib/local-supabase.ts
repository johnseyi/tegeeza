/**
 * Local-only access to the Supabase development stack for operator scripts and test tooling.
 *
 * Safety properties (GEN-005 §5):
 *  - refuses to run when APP_ENV or NODE_ENV is "production";
 *  - reads connection details from `supabase status` for THIS project's local stack only and
 *    refuses any API URL that is not loopback http;
 *  - test SQL uses a DIRECT connection (pg driver, worker thread, bounded timeouts) to the
 *    database URL that `supabase status` reports for THIS project — loopback only, verified
 *    as the project database after connecting (GEN-012 §3). Resets and pgTAP stay on the CLI;
 *  - keys are returned in memory only; nothing here prints or writes them.
 */
import { spawnSync } from "node:child_process";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Project root: nearest ancestor of the working directory containing supabase/config.jsonc. */
function findProjectRoot(start: string): string {
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, "supabase", "config.jsonc"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir)
      throw new Error("Run this from inside the project (supabase/config.jsonc not found).");
    dir = parent;
  }
}

export const PROJECT_ROOT = findProjectRoot(process.cwd());

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export class LocalOnlyError extends Error {
  override readonly name = "LocalOnlyError";
}

export function assertNotProduction(env: Record<string, string | undefined> = process.env): void {
  if (env.APP_ENV === "production" || env.NODE_ENV === "production") {
    throw new LocalOnlyError(
      "Refusing to run: APP_ENV/NODE_ENV is production. This tool is for local development only.",
    );
  }
}

export function assertLocalUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LocalOnlyError("Refusing to run: the Supabase API URL is not a valid URL.");
  }
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new LocalOnlyError(
      `Refusing to run: ${url.host} is not the local development stack (loopback http only).`,
    );
  }
  return url;
}

export type LocalStatus = {
  apiUrl: string;
  publishableKey: string;
  secretKey: string;
  /** Local database URL (loopback only, validated). Never printed. */
  dbUrl: string;
};

/** Reads the local stack's details. Throws (without echoing output) if it is not running. */
export function readLocalStatus(): LocalStatus {
  assertNotProduction();
  const result = spawnSync("pnpm", ["exec", "supabase", "status", "-o", "json"], {
    timeout: CLI_TIMEOUT_MS,
    killSignal: "SIGKILL",
    cwd: PROJECT_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (cliTimedOut(result)) {
    throw new LocalOnlyError(
      `\`supabase status\` did not respond within ${CLI_TIMEOUT_MS / 1000}s.`,
    );
  }
  if (result.status !== 0) {
    throw new LocalOnlyError(
      "The local Supabase stack is not running. Start it with `pnpm db:start`.",
    );
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    throw new LocalOnlyError("Could not read `supabase status` output.");
  }
  const apiUrl = String(parsed.API_URL ?? "");
  assertLocalUrl(apiUrl);
  const publishableKey = String(parsed.PUBLISHABLE_KEY ?? parsed.ANON_KEY ?? "");
  const secretKey = String(parsed.SECRET_KEY ?? parsed.SERVICE_ROLE_KEY ?? "");
  if (!publishableKey || !secretKey) throw new LocalOnlyError("Local stack keys are unavailable.");
  const dbUrl = String(parsed.DB_URL ?? "");
  assertLocalDatabaseUrl(dbUrl);
  return { apiUrl, publishableKey, secretKey, dbUrl };
}

/** The database URL must be postgres:// on loopback — never a remote or hosted database. */
export function assertLocalDatabaseUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LocalOnlyError("Refusing to run: the local database URL is not valid.");
  }
  if (!/^postgres(ql)?:$/.test(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new LocalOnlyError("Refusing to run: the database is not the local development stack.");
  }
}

/** SQL string literal (standard_conforming_strings is on in Supabase). Inputs are also validated. */
export function sqlLiteral(value: string): string {
  if (value.includes("\u0000")) throw new LocalOnlyError("Invalid character in SQL value.");
  return `'${value.replaceAll("'", "''")}'`;
}

/** Runs SQL against the LOCAL database as the operator (postgres) and returns result rows. */
/**
 * Upper bound for one local CLI call. These calls are synchronous (spawnSync), so a hung CLI or
 * Docker call would freeze the whole Node event loop — in Playwright that also freezes the test
 * timeout and lets the browser connection die (TD-E2E-FLAKE). Failing fast gives a clear error.
 */
export const CLI_TIMEOUT_MS = 60_000;

export function cliTimedOut(result: { error?: Error }): boolean {
  return (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
}

const STATEMENT_TIMEOUT_MS = 30_000;
const WAIT_TIMEOUT_MS = 45_000;
let sqlWorker: Worker | null = null;

function databaseWorker(): Worker {
  if (sqlWorker) return sqlWorker;
  const { dbUrl } = readLocalStatus(); // this project's local stack, loopback-validated
  const worker = new Worker(path.join(PROJECT_ROOT, "scripts", "lib", "local-db-worker.mjs"), {
    workerData: { connectionString: dbUrl, statementTimeoutMs: STATEMENT_TIMEOUT_MS },
  });
  worker.unref(); // never keeps a test process alive
  const forget = () => {
    if (sqlWorker === worker) sqlWorker = null;
  };
  worker.on("error", forget);
  worker.on("exit", forget);
  sqlWorker = worker;
  return worker;
}

/**
 * Synchronous SQL against THIS project's local database, for tests and operator scripts
 * (GEN-012 §3). A direct connection held by a worker thread replaces the old
 * `supabase db query` subprocess, whose timeout couldn't stop the CLI it had started
 * (TD-E2E-FLAKE: calls of 6 and 15 minutes despite a 60 s limit). Bounded: 5 s to connect, a
 * 30 s server-side statement timeout, and at most 45 s of waiting — then the worker (and its
 * connection) is terminated and a clear error is thrown.
 */
export function localSql<Row = Record<string, unknown>>(sql: string): Row[] {
  assertNotProduction();
  const worker = databaseWorker();
  const signal = new Int32Array(new SharedArrayBuffer(4));
  const { port1, port2 } = new MessageChannel();
  const startedAt = new Date();
  worker.postMessage({ sql, port: port2, signal }, [port2]);
  const waited = Atomics.wait(signal, 0, 0, WAIT_TIMEOUT_MS);
  const reply = receiveMessageOnPort(port1)?.message as
    { ok: true; rows: Row[] } | { ok: false; message: string } | undefined;
  port1.close();
  if (waited === "timed-out" || !reply) {
    recordCliDiagnostics(sql, startedAt, { status: null, signal: null, timedOut: true });
    void worker.terminate(); // closes its connection; the next call starts a fresh worker
    if (sqlWorker === worker) sqlWorker = null;
    throw new Error(
      `Database operation timed out after ${WAIT_TIMEOUT_MS / 1000}s (direct local connection)`,
    );
  }
  recordCliDiagnostics(sql, startedAt, { status: 0, signal: null });
  if (!reply.ok) throw new Error(`Database operation failed: ${reply.message}`);
  return reply.rows;
}

const SLOW_CLI_MS = 10_000;

/**
 * TD-E2E-FLAKE diagnostics (GEN-010 §16). For a slow (> 10 s) or timed-out CLI call, appends one
 * JSON line to test-results/cli-diagnostics/<pid>.jsonl (git-ignored). It records the statement's
 * KIND and a short fingerprint — never its text, which can contain synthetic tokens — plus start
 * and end times, exit status, machine load and memory, and the Playwright/Vitest worker. On a
 * timeout it also captures a bounded snapshot of database connections and lock waits through
 * `docker exec` on THIS project's database container only (10 s limit). No credentials are
 * read or written.
 */
function recordCliDiagnostics(
  sql: string,
  startedAt: Date,
  result: {
    status: number | null;
    signal: NodeJS.Signals | null;
    error?: Error;
    timedOut?: boolean;
  },
) {
  const endedAt = new Date();
  const durationMs = endedAt.getTime() - startedAt.getTime();
  const timedOut = result.timedOut === true || cliTimedOut(result);
  if (!timedOut && durationMs < SLOW_CLI_MS) return;
  const record: Record<string, unknown> = {
    kind: sql
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .join(" ")
      .toLowerCase()
      .replace(/[^a-z_. ]/g, ""),
    fingerprint: createHash("sha256").update(sql).digest("hex").slice(0, 12),
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    durationMs,
    outcome: timedOut ? "timeout" : `exit ${result.status ?? result.signal}`,
    loadAvg: os.loadavg().map((n) => Math.round(n * 100) / 100),
    freeMemMb: Math.round(os.freemem() / 1048576),
    worker: process.env.TEST_WORKER_INDEX ?? process.env.VITEST_POOL_ID ?? "main",
    pid: process.pid,
  };
  if (timedOut) {
    const snapshot = spawnSync(
      "docker",
      [
        "exec",
        "supabase_db_building-ops-local",
        "psql",
        "-U",
        "postgres",
        "-At",
        "-c",
        "select state || ' ' || coalesce(wait_event_type, '-') || ' ' || count(*) from pg_stat_activity where datname = 'postgres' group by 1 order by 1",
        "-c",
        "select 'waiting locks: ' || count(*) from pg_locks where not granted",
      ],
      {
        timeout: 10_000,
        killSignal: "SIGKILL",
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    record.dbSnapshot = cliTimedOut(snapshot)
      ? "snapshot timed out"
      : (snapshot.stdout ?? "").trim().split("\n");
  }
  try {
    const dir = path.join(PROJECT_ROOT, "test-results", "cli-diagnostics");
    mkdirSync(dir, { recursive: true });
    appendFileSync(path.join(dir, `${process.pid}.jsonl`), `${JSON.stringify(record)}\n`);
  } catch {
    /* diagnostics must never break the run */
  }
}
