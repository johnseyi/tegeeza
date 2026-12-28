/**
 * Runs a command while holding this project's local-stack lock (GEN-013B §16).
 *
 * Database resets, end-to-end runs, integration runs, the demonstration walkthrough and performance
 * measurements all change or depend on the one local database. Run together, a reset can rotate
 * credentials under a running measurement and silently invalidate it. Each of those scripts goes
 * through this runner, so a second one refuses to start while the first is running.
 *
 *   node scripts/exclusive.ts <label> -- <command> [args...]
 *
 * The lock is a file holding the owner's PID; a lock whose process no longer exists is stale and
 * is replaced. Only this project's lock file is ever touched; no process is ever signalled.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, openSync, readFileSync, rmSync, writeSync, closeSync } from "node:fs";
import path from "node:path";

const LOCK_DIR = path.resolve("test-results/.locks");
const LOCK = path.join(LOCK_DIR, "local-stack.lock");

const sep = process.argv.indexOf("--");
const label = process.argv[2];
const command = sep > 0 ? process.argv.slice(sep + 1) : [];
if (!label || command.length === 0) {
  console.error("usage: node scripts/exclusive.ts <label> -- <command> [args...]");
  process.exit(2);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0); // signal 0 only checks existence; nothing is sent
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function acquire(): boolean {
  mkdirSync(LOCK_DIR, { recursive: true });
  try {
    const fd = openSync(LOCK, "wx");
    writeSync(fd, JSON.stringify({ pid: process.pid, label, since: new Date().toISOString() }));
    closeSync(fd);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    let holder: { pid?: number; label?: string; since?: string } = {};
    try {
      holder = JSON.parse(readFileSync(LOCK, "utf8")) as typeof holder;
    } catch {
      /* unreadable lock: treated as stale below */
    }
    if (holder.pid && alive(holder.pid)) {
      console.error(
        `[exclusive] "${label}" not started: "${holder.label ?? "another run"}" (pid ${holder.pid}, since ${holder.since ?? "?"}) is using the local stack. Wait for it to finish.`,
      );
      return false;
    }
    rmSync(LOCK, { force: true }); // stale: its process has gone
    return acquire();
  }
}

if (!acquire()) process.exit(75); // EX_TEMPFAIL
const release = () => {
  try {
    const held = JSON.parse(readFileSync(LOCK, "utf8")) as { pid?: number };
    if (held.pid === process.pid) rmSync(LOCK, { force: true });
  } catch {
    /* already released */
  }
};
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    release();
    process.exit(130);
  });

const [cmd, ...args] = command;
const result = spawnSync(cmd!, args, { stdio: "inherit", shell: false });
release();
process.exit(result.status ?? 1);
