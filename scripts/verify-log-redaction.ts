/**
 * READINESS-001 WP3: proves that private capability values never appear in what the APPLICATION
 * writes: server stdout/stderr (all diagnostics), response headers that could leak them onward,
 * or database records outside their hashed form. LOCAL ONLY, synthetic data.
 *
 *   pnpm build && pnpm verify:logs
 *
 * Starts the production build on port 3230 (its own intake login, so a running demonstration is
 * never disturbed), drives the guest flows including error paths, stops ONLY the server it
 * started, then scans. Platform request logs (Vercel) cannot be observed locally: see
 * docs/READINESS_001.md §WP3 for the staging test that covers them.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";

import { localSql } from "./lib/local-supabase.ts";

const PORT = 3230;
const BASE = `http://127.0.0.1:${PORT}`;
const run = randomBytes(3).toString("hex");
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures.push(what);
};

// ---- synthetic fixture: one organisation, one printed location code --------------------------
const code = `loc_${randomBytes(32).toString("base64url")}`;
const [ids] = localSql<{ org: string; building: string }>(`
  with o as (insert into public.organizations (slug, name) values ('logscan-${run}', 'Log scan ${run} (synthetic)') returning id),
       b as (insert into public.buildings (organization_id, name) select id, 'Log scan building' from o returning id, organization_id),
       f as (insert into public.floors (organization_id, building_id, label) select organization_id, id, 'L1' from b returning id, building_id, organization_id),
       s as (insert into public.spaces (organization_id, building_id, floor_id, name, kind) select organization_id, building_id, id, 'Log scan office', 'office' from f returning id, building_id, organization_id),
       t as (insert into public.location_tokens (organization_id, building_id, space_id, token_hash, public_code)
             select organization_id, building_id, id, '\\x${createHash("sha256").update(code).digest("hex")}'::bytea, '${code}' from s returning organization_id)
  select (select id from o) as org, (select id from b) as building`);
localSql(`select private.install_default_categories('${ids!.org}')`);

// ---- start the server we own -----------------------------------------------------------------
let output = "";
const server = spawn(
  "node",
  [
    "scripts/with-local-supabase.ts",
    "pnpm",
    "exec",
    "next",
    "start",
    "--port",
    String(PORT),
    "--hostname",
    "127.0.0.1",
  ],
  {
    env: {
      ...process.env,
      APP_ENV: "test", // verbose diagnostics (a superset of production logging)
      NEXT_PUBLIC_SITE_URL: BASE,
      GUEST_REPORTING_ENABLED: "true",
      GUEST_EXPERIENCE: "lite",
      INTAKE_TRUSTED_IP_HEADER: "x-test-client-ip",
      INTAKE_LOCAL_LOGIN: "intake_app_local_logscan",
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: false,
  },
);
server.stdout.on("data", (d: Buffer) => (output += d.toString()));
server.stderr.on("data", (d: Buffer) => (output += d.toString()));

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server did not start");
}

const ip = { "x-test-client-ip": `198.51.100.${(randomBytes(1)[0]! % 200) + 1}` };
let token = "";
let handle = "";
const email = `logscan.${run}@example.test`;

try {
  await waitForServer();

  // 1. Lightweight page and a text report with a contact address.
  check(
    (await fetch(`${BASE}/g/${code}`, { headers: ip })).status === 200,
    "lightweight page opens",
  );
  const form = new FormData();
  form.set("idempotencyKey", randomUUID());
  form.set("category", "other");
  form.set("description", `Log scan report ${run}`);
  form.set("email", email);
  const submit = await fetch(`${BASE}/r/${code}/submit`, {
    method: "POST",
    body: form,
    headers: ip,
  });
  check(submit.status === 200, "report submitted");
  const { trackingUrl, reference } = (await submit.json()) as {
    trackingUrl: string;
    reference: string;
  };
  token = new URL(trackingUrl).hash.slice(1);
  check(
    new URL(trackingUrl).pathname === "/t",
    "the tracking link carries the token only in its fragment",
  );
  check(/^trk_[A-Za-z0-9_-]{43}$/.test(token), "a private tracking token was issued");

  // 2. Tracking (TRACKING-001): the token goes in a POST body to /t/open and is exchanged for a
  //    path-scoped cookie; the redirect and response never contain it.
  const open = await fetch(`${BASE}/t/open`, {
    method: "POST",
    redirect: "manual",
    headers: { origin: BASE, "content-type": "application/x-www-form-urlencoded", ...ip },
    body: new URLSearchParams({ code: token }).toString(),
  });
  const location = open.headers.get("location") ?? "";
  handle = location.split("/t/v/")[1] ?? "";
  check(
    open.status === 303 && handle.length > 20,
    "the tracking exchange redirects to a token-free view",
  );
  check(!location.includes(token), "the redirect target never contains the token");
  check(
    !(await open.text()).includes(token),
    "the exchange response body never contains the token",
  );
  check(
    open.headers.get("referrer-policy") === "no-referrer",
    "tracking exchange: Referrer-Policy no-referrer",
  );
  check(
    (open.headers.get("cache-control") ?? "").includes("no-store"),
    "tracking exchange: Cache-Control no-store",
  );
  const cookie = (open.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const view = await fetch(`${BASE}/t/v/${handle}`, { headers: { cookie } });
  check(view.status === 200, "tracking view opens with its cookie");
  check((await view.text()).includes(reference), "tracking view shows the report");
  check(
    view.headers.get("referrer-policy") === "no-referrer",
    "tracking view: Referrer-Policy no-referrer",
  );

  // 3. Error paths (each may write a diagnostic line).
  await fetch(`${BASE}/t/v/${handle}`); // no cookie
  await fetch(`${BASE}/t/trk_${randomBytes(32).toString("base64url")}`, { redirect: "manual" }); // retired path
  await fetch(`${BASE}/t/open`, {
    method: "POST",
    redirect: "manual",
    headers: { origin: BASE, "content-type": "application/x-www-form-urlencoded", ...ip },
    body: new URLSearchParams({ code: `trk_${randomBytes(32).toString("base64url")}` }).toString(),
  }); // unknown credential
  await fetch(`${BASE}/t/v/${handle}/action`, {
    method: "POST",
    headers: { cookie },
    body: "action=confirm",
  });
  await fetch(`${BASE}/r/loc_${randomBytes(32).toString("base64url")}/submit`, {
    method: "POST",
    body: new FormData(),
    headers: ip,
  });
  await fetch(`${BASE}/r/${code}/submit`, {
    method: "POST",
    body: "not-a-form",
    headers: { ...ip, "content-type": "text/plain" },
  });
  await fetch(`${BASE}/g/loc_short`, { headers: ip });
} finally {
  server.kill("SIGTERM"); // only the process this script started
  await new Promise((r) => setTimeout(r, 1500));
}

// ---- scan ------------------------------------------------------------------------------------
const secrets: [string, string][] = [
  ["tracking token", token],
  ["tracking token body", token.slice(4)],
  ["tracking token SHA-256", createHash("sha256").update(token).digest("hex")],
  ["tracking view handle", handle],
  ["location code body", code.slice(4)],
  ["reporter email", email],
];
const lines = output.split("\n").filter((l) => l.trim());
console.log(
  `server output: ${lines.length} lines (${lines.filter((l) => l.includes("-error]")).length} diagnostic)`,
);
for (const [what, value] of secrets) {
  check(value.length > 0 && !output.includes(value), `server output never contains the ${what}`);
}
const body = token.slice(4);
const [db] = localSql<{ n: number }>(`
  select (select count(*) from public.ticket_events e join public.tickets t on t.id = e.ticket_id
            where t.organization_id = '${ids!.org}' and e.data::text like '%${body}%')
       + (select count(*) from public.tickets t where t.organization_id = '${ids!.org}' and t::text like '%${body}%')
       + (select count(*) from notify.outbox o where o.organization_id = '${ids!.org}' and o::text like '%${body}%')
       + (select count(*) from intake.submissions s where s.organization_id = '${ids!.org}' and s::text like '%${body}%')
       + (select count(*) from public.tracking_tokens k where k.organization_id = '${ids!.org}' and k::text like '%${body}%') as n`);
check(db!.n === 0, "the raw tracking token is stored nowhere in the database (hash only)");

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nAll log and storage checks passed.");
