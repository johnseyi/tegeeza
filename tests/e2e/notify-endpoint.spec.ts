/**
 * READINESS-001 WP2: the scheduled notification endpoint on a real production build. Local
 * delivery goes to Mailpit (loopback), synthetic recipients only, through a restricted login.
 */
import { expect, test } from "@playwright/test";

import { newReportingCode, RUN, submitViaApi } from "./fixtures";

const MAILPIT = "http://127.0.0.1:54324";
const SECRET = process.env.E2E_CRON_SECRET ?? "";
const auth = { authorization: `Bearer ${SECRET}` };

test.describe.configure({ mode: "serial" });
test.skip(({ isMobile }) => isMobile, "server endpoint: one project is enough");

test("the endpoint refuses callers without the scheduler secret", async ({ request }) => {
  for (const headers of [
    {},
    { authorization: "Bearer wrong-secret-of-sufficient-length-000000" },
    { authorization: SECRET },
    { authorization: `Basic ${SECRET}` },
  ]) {
    const res = await request.get("/api/cron/notify", { headers });
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ status: "unauthorized" });
  }
  expect((await request.get("/api/notify/health")).status()).toBe(401);
  // Only GET is served (the scheduler's method).
  expect((await request.post("/api/cron/notify", { headers: auth })).status()).toBe(405);
});

test("a server without a configured secret fails closed even when one is presented", async ({
  request,
}) => {
  const res = await request.get(`${process.env.E2E_FLAG_OFF_URL}/api/cron/notify`, {
    headers: auth,
  });
  expect(res.status()).toBe(401);
});

test("an authorised run delivers due notifications and reports counts only", async ({
  request,
}) => {
  const { code } = await newReportingCode(`Notify endpoint ${RUN}`);
  const { reference } = await submitViaApi(request, code, "Endpoint delivery check", {
    email: `endpoint.${RUN}@e2e.test`,
  });
  let delivered = false;
  for (let i = 0; i < 5 && !delivered; i++) {
    const res = await request.get("/api/cron/notify", { headers: auth });
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toContain("no-store");
    const text = await res.text();
    expect(text).not.toContain("@"); // no addresses
    expect(text).not.toContain(reference); // no identifiers or content
    const body = JSON.parse(text) as {
      status: string;
      summary: Record<string, unknown>;
      health: Record<string, number>;
      ms: number;
    };
    expect(body.status).toBe("ok");
    expect(Object.keys(body.summary).sort()).toEqual(
      ["claimed", "deferred", "failed", "lost", "retry", "sent", "skipped", "stopped"].sort(),
    );
    expect(body.ms).toBeLessThan(50_000); // inside the 60 s function limit
    const found = (await (
      await fetch(
        `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`subject:"New maintenance report ${reference}"`)}`,
      )
    ).json()) as { messages: unknown[] };
    delivered = found.messages.length > 0;
  }
  expect(delivered).toBe(true);
});

test("the health check reports backlog counts to an authorised monitor", async ({ request }) => {
  const res = await request.get("/api/notify/health", { headers: auth });
  expect([200, 503]).toContain(res.status());
  const body = (await res.json()) as { status: string; health: Record<string, number> };
  expect(["ok", "backlog"]).toContain(body.status);
  expect(Object.keys(body.health).sort()).toEqual(
    [
      "deferred",
      "due",
      "expired_leases",
      "failed_last_24h",
      "failed_total",
      "oldest_due_seconds",
      "oldest_pending_seconds",
      "retrying",
      "sending",
    ].sort(),
  );
});
