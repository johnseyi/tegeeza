// Worker thread for synchronous local test SQL (GEN-012 §3). Holds ONE direct connection to the
// local project database (pg driver, already a dependency). Plain JavaScript so it loads under
// every runner (node, Vitest, Playwright) without a TypeScript transform.
//
// Protocol: the main thread posts { sql, port, signal } and blocks on Atomics.wait(signal).
// This worker answers on `port` and then sets signal[0] = 1 and notifies.
import { parentPort, workerData } from "node:worker_threads";

import pg from "pg";

// Match the JSON the Supabase CLI returned, so existing tests keep their meaning: dates and
// timestamps stay ISO-like strings, bytea stays "\x…" text, int8 becomes a number.
for (const oid of [1082, 1083, 1114, 1184, 1266, 17]) pg.types.setTypeParser(oid, (v) => v);
pg.types.setTypeParser(20, (v) => Number(v));

const { connectionString, statementTimeoutMs } = workerData;
let client = null;
let verified = false;

async function connect() {
  if (client) return client;
  const c = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 5_000,
    query_timeout: statementTimeoutMs + 5_000,
    statement_timeout: statementTimeoutMs,
    application_name: "building-ops-local-test-sql",
  });
  c.on("error", () => {
    client = null; // reconnect on the next call; details never leave this worker
  });
  await c.connect();
  client = c;
  if (!verified) {
    // Explicit target check: THIS project's database (its first migration is recorded).
    const r = await c.query(
      "select exists (select 1 from supabase_migrations.schema_migrations where version = '20261209120000') as ok, inet_server_port() as port",
    );
    if (!r.rows[0]?.ok) {
      await c.end().catch(() => undefined);
      client = null;
      throw new Error("Connected database is not the local project database");
    }
    verified = true;
  }
  return c;
}

parentPort.on("message", async ({ sql, port, signal }) => {
  let reply;
  try {
    const c = await connect();
    const result = await c.query(sql);
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    reply = { ok: true, rows: last?.rows ?? [] };
  } catch (error) {
    // Only the database's message (first line); never the connection string or parameters.
    const message = String(error?.message ?? "query failed")
      .split("\n")[0]
      .slice(0, 300);
    reply = { ok: false, message, code: error?.code };
    if (!client || error?.code === "57014") {
      // timeout/cancel or a broken connection: start clean next time
      client?.end().catch(() => undefined);
      client = null;
    }
  }
  port.postMessage(reply);
  port.close();
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
});
