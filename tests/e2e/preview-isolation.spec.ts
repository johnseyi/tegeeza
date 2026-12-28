/**
 * READINESS-001 WP4: an ordinary preview deployment never serves guest reporting, even when its
 * guest flag is set by mistake, and never runs scheduled delivery without its own secret.
 */
import { randomBytes, randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { newReportingCode, RUN, testClientIp } from "./fixtures";

const PREVIEW = process.env.E2E_PREVIEW_URL!;
test.skip(({ isMobile }) => isMobile, "server behaviour: one project is enough");

test("a preview refuses every guest route although its guest flag is on", async ({ request }) => {
  const { code } = await newReportingCode(`Preview isolation ${RUN}`);
  const headers = { "x-test-client-ip": testClientIp() };
  // The printed URL does not open a reporting page.
  const printed = await request.get(`${PREVIEW}/r/${code}`, { headers, maxRedirects: 0 });
  expect(printed.status()).not.toBe(200);
  expect(await printed.text()).not.toContain("Send report");
  expect((await request.get(`${PREVIEW}/g/${code}`, { headers })).status()).toBe(404);
  const submit = await request.post(`${PREVIEW}/r/${code}/submit`, {
    headers,
    multipart: { idempotencyKey: randomUUID(), category: "other", description: "Preview attempt" },
  });
  expect(submit.status()).toBe(404);
  const tracking = await request.get(`${PREVIEW}/t/trk_${randomBytes(32).toString("base64url")}`, {
    maxRedirects: 0,
  });
  expect(tracking.status()).toBe(404);
});

test("a preview without a scheduler secret refuses the delivery endpoint", async ({ request }) => {
  const res = await request.get(`${PREVIEW}/api/cron/notify`, {
    headers: { authorization: `Bearer ${process.env.E2E_CRON_SECRET}` },
  });
  expect(res.status()).toBe(401);
});
