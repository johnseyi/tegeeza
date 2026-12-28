/**
 * READINESS-001 amendment: scheduled housekeeping endpoint on the production build, through the
 * restricted maintenance login. Counts only.
 */
import { expect, test } from "@playwright/test";

const SECRET = process.env.E2E_CRON_SECRET ?? "";
test.skip(({ isMobile }) => isMobile, "server endpoint: one project is enough");

test("cleanup refuses callers without the scheduler secret", async ({ request }) => {
  for (const headers of [{}, { authorization: "Bearer not-the-secret-0000000000000000000000" }]) {
    const res = await request.get("/api/cron/cleanup", { headers });
    expect(res.status()).toBe(401);
  }
  expect(
    (
      await request.post("/api/cron/cleanup", { headers: { authorization: `Bearer ${SECRET}` } })
    ).status(),
  ).toBe(405);
});

test("an authorised run cleans expired rate-limit windows and reports a count only", async ({
  request,
}) => {
  const res = await request.get("/api/cron/cleanup", {
    headers: { authorization: `Bearer ${SECRET}` },
  });
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  const body = (await res.json()) as { status: string; deleted: number };
  expect(body.status).toBe("ok");
  expect(Number.isInteger(body.deleted)).toBe(true);
  expect(Object.keys(body).sort()).toEqual(["deleted", "status"]);
});

test("a server without a configured secret fails closed", async ({ request }) => {
  const res = await request.get(`${process.env.E2E_FLAG_OFF_URL}/api/cron/cleanup`, {
    headers: { authorization: `Bearer ${SECRET}` },
  });
  expect(res.status()).toBe(401);
});
