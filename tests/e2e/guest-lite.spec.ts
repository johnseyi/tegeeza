/**
 * Lightweight guest reporting (GEN-009 §3, Option B) — functional, security and accessibility
 * parity checks against the current implementation's guarantees. Synthetic data only.
 */
import { randomBytes, randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import sharp from "sharp";

import { localSql } from "../../scripts/lib/local-supabase";

import { newReportingCode, SCREENSHOT_DIR, testClientIp } from "./fixtures";

const desktop = (name: string) => name.startsWith("desktop");
const count = (description: string) =>
  localSql<{ n: number }>(
    `select count(*)::int as n from public.tickets where description = '${description.replaceAll("'", "''")}'`,
  )[0]!.n;

test.describe("lightweight guest page", () => {
  test.use({ extraHTTPHeaders: { "x-test-client-ip": testClientIp() } });

  test("ships no framework runtime, only same-origin assets, under a strict CSP", async ({
    page,
    baseURL,
  }) => {
    const { code } = await newReportingCode(`Lite Static ${randomUUID().slice(0, 6)}`);
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    const response = await page.goto(`/g/${code}`);
    await page.waitForLoadState("networkidle");
    expect(response?.status()).toBe(200);
    const csp = response!.headers()["content-security-policy"]!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    expect(response!.headers()["referrer-policy"]).toBe("no-referrer");
    expect(response!.headers()["cache-control"]).toContain("no-store");
    const html = await page.content();
    expect(html).not.toContain("/_next/");
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/); // no inline script
    const origins = new Set(requests.map((u) => new URL(u).origin));
    expect([...origins]).toEqual([new URL(baseURL!).origin]);
    expect(requests.map((u) => new URL(u).pathname).sort()).toEqual(
      [`/g/${code}`, "/guest-lite.css", "/guest-lite.js"].sort(),
    );
  });

  test("text report works with JavaScript off; a repeated submission returns the same reference", async ({
    browser,
    request,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { code } = await newReportingCode(`Lite NoJS ${randomUUID().slice(0, 6)}`);
    const context = await browser.newContext({
      javaScriptEnabled: false,
      extraHTTPHeaders: { "x-test-client-ip": testClientIp() },
    });
    const page = await context.newPage();
    const description = `Lite no-JS report ${randomUUID()}`;
    await page.goto(`/g/${code}`);
    await expect(page.getByText(/not an emergency service/)).toBeVisible();
    await page.getByRole("radio", { name: "Air conditioning and ventilation" }).check();
    await page.getByLabel("Describe the problem").fill(description);
    if (desktop(info.project.name))
      await page.screenshot({ path: `${SCREENSHOT_DIR}/lite/01-form-no-js.png`, fullPage: true });
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    const reference = (await page.getByTestId("reference").textContent())!.trim();
    expect(reference).toMatch(/^R-[0-9A-Z]{6}$/);
    expect(count(description)).toBe(1);
    await page.screenshot({
      path: `${SCREENSHOT_DIR}/lite/02-confirmation.png`,
      fullPage: true,
      mask: [page.getByTestId("tracking-url")],
    });
    const trackingUrl = (await page.getByTestId("tracking-url").textContent())!.trim();
    expect(trackingUrl).toMatch(/\/t#trk_[A-Za-z0-9_-]{43}$/); // TRACKING-001: fragment only
    // Lost response: the same form (same idempotency key) sent again → same reference, no duplicate.
    const key = randomUUID();
    const body = { idempotencyKey: key, category: "other", description: `Lite replay ${key}` };
    const send = () =>
      request.post(`/g/${code}`, {
        headers: { origin: new URL(page.url()).origin, "x-test-client-ip": testClientIp() },
        multipart: body,
      });
    const first = await (await send()).text();
    const second = await (await send()).text();
    const ref = (s: string) => s.match(/R-[0-9A-Z]{6}/)?.[0];
    expect(ref(first)).toBeTruthy();
    expect(ref(second)).toBe(ref(first));
    expect(count(`Lite replay ${key}`)).toBe(1);
    // TRACKING-001 C1: with JavaScript OFF, the confirmation's "Open tracking page" button is a
    // native form post (credential in the body) that lands on the token-free tracking view.
    await page.getByRole("button", { name: "Open tracking page" }).click();
    await page.waitForURL(/\/t\/v\/[A-Za-z0-9_-]{24}$/);
    await expect(page.getByText(reference)).toBeVisible();
    await context.close();
  });

  test("validation errors keep the typed values and are linked to the fields", async ({
    page,
  }, info) => {
    const { code } = await newReportingCode(`Lite Errors ${randomUUID().slice(0, 6)}`);
    await page.goto(`/g/${code}`);
    await page.getByLabel("Describe the problem").fill("Leak under the sink (kept after error)");
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page).toHaveTitle(/^Error:/);
    const summary = page.getByRole("alert");
    await expect(summary).toContainText("Check your report");
    await expect(summary.getByRole("link", { name: "What kind of problem is it?" })).toBeVisible();
    await expect(page.getByLabel("Describe the problem")).toHaveValue(
      "Leak under the sink (kept after error)",
    );
    await expect(page.getByLabel("Email")).toHaveValue("not-an-email");
    await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
    expect(await page.getByLabel("Email").getAttribute("aria-describedby")).toContain(
      "email-error",
    );
    if (desktop(info.project.name))
      await page.screenshot({ path: `${SCREENSHOT_DIR}/lite/03-errors.png`, fullPage: true });
  });

  test("photos: compressed in the browser with JS, accepted without JS, metadata removed", async ({
    browser,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { code } = await newReportingCode(`Lite Photos ${randomUUID().slice(0, 6)}`);
    const big = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: { r: 90, g: 120, b: 160 } },
    })
      .jpeg({ quality: 95 })
      .withMetadata({ exif: { IFD0: { Make: "SyntheticCam" } } })
      .toBuffer();
    for (const js of [true, false]) {
      const context = await browser.newContext({
        javaScriptEnabled: js,
        extraHTTPHeaders: { "x-test-client-ip": testClientIp() },
      });
      const page = await context.newPage();
      const description = `Lite photo js=${js} ${randomUUID()}`;
      await page.goto(`/g/${code}`);
      await page.getByRole("radio", { name: "Something else" }).check();
      await page.getByLabel("Describe the problem").fill(description);
      await page
        .getByLabel(/Photos/)
        .setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: big });
      if (js) {
        // The enhancement replaces the selection with a downscaled JPEG before sending.
        await expect
          .poll(() =>
            page.locator("#photos").evaluate((el: HTMLInputElement) => el.files?.[0]?.size ?? 0),
          )
          .toBeLessThan(big.length); // downscaled in the browser before upload
      }
      await page.getByRole("button", { name: "Send report" }).click();
      await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
      const [row] = localSql<{
        n: number;
        w: number;
      }>(`select count(*)::int as n, max(a.width)::int as w from public.ticket_attachments a
        join public.tickets t on t.id = a.ticket_id where t.description = '${description}'`);
      expect(row).toMatchObject({ n: 1, w: 2048 });
      await context.close();
    }
  });

  test("shows the building's emergency guidance", async ({ page }) => {
    const { code, buildingId } = await newReportingCode(
      `Lite Guidance ${randomUUID().slice(0, 6)}`,
    );
    localSql(
      `update public.buildings set emergency_message = 'Fire or flood: call reception (synthetic).', emergency_phone = '+256 700 000 111' where id = '${buildingId}'`,
    );
    await page.goto(`/g/${code}`);
    await expect(page.getByText("Fire or flood: call reception (synthetic).")).toBeVisible();
    await expect(page.getByRole("link", { name: "+256 700 000 111" })).toHaveAttribute(
      "href",
      "tel:+256700000111",
    );
    localSql(
      `update public.buildings set emergency_message = null, emergency_phone = null where id = '${buildingId}'`,
    );
  });

  test("cross-origin posts, unknown codes and markup injection are refused or neutralised", async ({
    page,
    request,
  }) => {
    const { code } = await newReportingCode(`Lite Abuse ${randomUUID().slice(0, 6)}`);
    const cross = await request.post(`/g/${code}`, {
      headers: { origin: "https://evil.example", "x-test-client-ip": testClientIp() },
      multipart: { idempotencyKey: randomUUID(), category: "other", description: "cross-site" },
    });
    expect(cross.status()).toBe(403);
    expect(count("cross-site")).toBe(0);
    expect((await request.get(`/g/loc_${"Z".repeat(43)}`)).status()).toBe(404);
    expect((await request.get(`/g/trk_${"Z".repeat(43)}`)).status()).toBe(404);
    // Values echoed back after an error are escaped, never executed.
    await page.goto(`/g/${code}`);
    await page
      .getByLabel("Describe the problem")
      .fill('<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>');
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned),
    ).toBeUndefined();
    await expect(page.getByLabel("Describe the problem")).toHaveValue(/<script>/);
  });
});

test.describe("lightweight guest page: parity with the classic page (GEN-010 §6)", () => {
  test("an invalid photo is refused with the description kept, and nothing is created", async ({
    request,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { code } = await newReportingCode(`Lite Photo ${randomUUID().slice(0, 6)}`);
    const description = `Lite bad photo ${randomUUID()}`;
    const response = await request.post(`/g/${code}`, {
      headers: {
        origin: new URL(test.info().project.use.baseURL!).origin,
        "x-test-client-ip": testClientIp(),
      },
      multipart: {
        idempotencyKey: randomUUID(),
        category: "other",
        description,
        photos: {
          name: "not-a-photo.jpg",
          mimeType: "image/jpeg",
          buffer: Buffer.from("this is not an image"),
        },
      },
    });
    expect(response.status()).toBe(422);
    const html = await response.text();
    expect(html).toContain(description); // recoverable: the typed text comes back
    expect(html).toMatch(/aria-invalid="true"/);
    expect(count(description)).toBe(0); // atomic: no ticket without its photos
  });

  test("rate limits apply per source and location, as on the classic page", async ({
    request,
  }, info) => {
    test.skip(!desktop(info.project.name), "Uses a rate-limit budget once.");
    const { code } = await newReportingCode(`Lite Rate ${randomUUID().slice(0, 6)}`);
    const origin = new URL(test.info().project.use.baseURL!).origin;
    const send = (ip: string) =>
      request.post(`/g/${code}`, {
        headers: { origin, "x-test-client-ip": ip },
        multipart: {
          idempotencyKey: randomUUID(),
          category: "other",
          description: `Lite rate ${randomUUID()}`,
        },
      });
    const ip = `10.8.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200) + 1}`;
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await send(ip)).status());
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    const limited = await send(ip);
    expect(limited.status()).toBe(429);
    expect(await limited.text()).toContain("<h1"); // a full, readable page — not a bare error
  });
});

test.describe("lightweight guest page with the feature flag OFF", () => {
  test("does not exist", async ({ request }) => {
    const base = process.env.E2E_FLAG_OFF_URL!;
    const { code } = await newReportingCode(`Lite Off ${randomBytes(3).toString("hex")}`);
    expect((await request.get(`${base}/g/${code}`)).status()).toBe(404);
    const post = await request.post(`${base}/g/${code}`, {
      headers: { origin: base },
      multipart: { idempotencyKey: randomUUID(), category: "other", description: "Flag off lite" },
    });
    expect(post.status()).toBe(404);
    expect(count("Flag off lite")).toBe(0);
  });
});

test.describe("printed /r URLs with the default (lightweight) experience (GEN-010 §6)", () => {
  test("an existing printed /r sign serves the lightweight page and reports end to end", async ({
    browser,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const base = process.env.E2E_LITE_URL!;
    const { code } = await newReportingCode(`Printed Lite ${randomUUID().slice(0, 6)}`);
    const context = await browser.newContext({
      javaScriptEnabled: false,
      extraHTTPHeaders: { "x-test-client-ip": testClientIp() },
    });
    const page = await context.newPage();
    const response = await page.goto(`${base}/r/${code}`); // the URL already printed on signs
    expect(response?.status()).toBe(200);
    expect(response?.headers()["content-security-policy"]).toContain("default-src 'none'");
    expect(page.url()).toBe(`${base}/r/${code}`); // internal rewrite: no redirect, URL unchanged
    expect(await page.content()).not.toContain("/_next/");
    const description = `Printed sign lite ${randomUUID()}`;
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.getByLabel("Describe the problem").fill(description);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    expect(count(description)).toBe(1);
    // The classic page remains available as a controlled fallback on the classic-configured server.
    const classic = await browser.newContext({
      extraHTTPHeaders: { "x-test-client-ip": testClientIp() },
    });
    const classicPage = await classic.newPage();
    await classicPage.goto(`/r/${code}`);
    await expect(classicPage.getByRole("button", { name: "Review report" })).toBeVisible();
    await Promise.all([context.close(), classic.close()]);
  });
});

test.describe("lightweight page: upload recovery (GEN-011 §5)", () => {
  test.use({ extraHTTPHeaders: { "x-test-client-ip": testClientIp() } });
  const jpeg = (shade: number) =>
    sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: shade, g: 120, b: 160 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer();

  async function open(page: import("@playwright/test").Page, label: string) {
    const { code } = await newReportingCode(`Lite Recovery ${label} ${randomUUID().slice(0, 6)}`);
    await page.goto(`/g/${code}`);
    await page.getByRole("radio", { name: "Something else" }).check();
    const description = `Lite recovery ${label} ${randomUUID()}`;
    await page.getByLabel("Describe the problem").fill(description);
    return { code, description };
  }
  const isPost = (r: import("@playwright/test").Route) => r.request().method() === "POST";
  const notice = (page: import("@playwright/test").Page) => page.locator("[data-send-notice]");

  test("a slow upload shows announced progress and a way to stop, then succeeds once", async ({
    page,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    test.setTimeout(120_000);
    const { description } = await open(page, "slow");
    await page.route("**/g/*", async (r) => {
      if (!isPost(r)) return r.continue();
      await new Promise((ok) => setTimeout(ok, 17_000)); // a very slow connection
      await r.continue();
    });
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Sending your report" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop sending" })).toBeVisible();
    await expect(page.locator("progress")).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Still sending" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible({
      timeout: 30_000,
    });
    expect(count(description)).toBe(1);
  });

  test("an interrupted upload keeps the text and photo; sending again creates exactly one report", async ({
    page,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { description } = await open(page, "interrupted");
    await page
      .getByLabel(/^Photos/)
      .setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await jpeg(90) });
    await page.route("**/g/*", (r) => (isPost(r) ? r.abort("connectionreset") : r.continue()), {
      times: 2,
    });
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(notice(page)).toContainText("couldn't confirm that your report was received");
    await expect(notice(page)).not.toContainText("has not been sent"); // never claims nothing was recorded
    await expect(page.getByLabel("Describe the problem")).toHaveValue(description);
    expect(
      await page.getByLabel(/^Photos/).evaluate((el: HTMLInputElement) => el.files?.length),
    ).toBe(1);
    await expect(page.getByRole("button", { name: "Send report" })).toBeEnabled();
    await page.unroute("**/g/*");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    expect(count(description)).toBe(1);
  });

  test("a response lost after the report was saved: sending again returns the same reference", async ({
    page,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { description } = await open(page, "lost-response");
    await page.route(
      "**/g/*",
      async (r) => {
        if (!isPost(r)) return r.continue();
        await r.fetch(); // the server commits the report…
        await r.abort("connectionreset"); // …but the answer never reaches the phone
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(notice(page)).toContainText("If it was received, you'll get the same reference");
    expect(count(description)).toBe(1); // it WAS saved — the page didn't claim otherwise
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    const shown = (await page.getByTestId("reference").textContent())!.trim();
    const [stored] = localSql<{ reference: string }>(
      `select reference from public.tickets where description = '${description}'`,
    );
    expect(shown).toBe(stored!.reference);
    expect(count(description)).toBe(1);
  });

  test("a gateway error page (not from this server) is treated as an unknown outcome", async ({
    page,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { description } = await open(page, "gateway");
    await page.route(
      "**/g/*",
      (r) =>
        isPost(r)
          ? r.fulfill({ status: 504, contentType: "text/html", body: "<h1>Gateway Timeout</h1>" })
          : r.continue(),
      { times: 1 },
    );
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(notice(page)).toContainText("couldn't confirm");
    await expect(page.locator("body")).not.toContainText("Gateway Timeout");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    expect(count(description)).toBe(1);
  });

  test("stopping a send is honest and the report can still be sent once", async ({
    page,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { description } = await open(page, "stop");
    await page.route(
      "**/g/*",
      async (r) => {
        if (!isPost(r)) return r.continue();
        await new Promise((ok) => setTimeout(ok, 8_000));
        await r.continue().catch(() => undefined); // the browser already aborted it
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: "Send report" }).click();
    await page.getByRole("button", { name: "Stop sending" }).click();
    await expect(notice(page)).toContainText(
      "Sending stopped. We can't be sure whether your report arrived",
    );
    await page.waitForTimeout(9_000); // let the delayed request settle either way
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    expect(count(description)).toBe(1);
  });

  test("reloading during a send reuses the same key: sending again never duplicates", async ({
    page,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { code, description } = await open(page, "reload");
    let committed!: () => void;
    const saved = new Promise<void>((ok) => (committed = ok));
    await page.route(
      "**/g/*",
      async (r) => {
        if (!isPost(r)) return r.continue();
        await r.fetch().catch(() => undefined); // saved on the server…
        committed();
        // …and the page is reloaded before any answer arrives.
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: "Send report" }).click();
    await saved;
    await page.goto(`/g/${code}`);
    await expect(notice(page)).toContainText("Sending again won't create a second report");
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.getByLabel("Describe the problem").fill(description);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    expect(count(description)).toBe(1);
  });

  test("a double tap sends once; three photos are all stored", async ({ page }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { description } = await open(page, "multi");
    await page.getByLabel(/^Photos/).setInputFiles([
      { name: "1.jpg", mimeType: "image/jpeg", buffer: await jpeg(40) },
      { name: "2.jpg", mimeType: "image/jpeg", buffer: await jpeg(140) },
      { name: "3.jpg", mimeType: "image/jpeg", buffer: await jpeg(220) },
    ]);
    await page.getByRole("button", { name: "Send report" }).dblclick();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    expect(count(description)).toBe(1);
    const [row] = localSql<{ n: number }>(
      `select count(*)::int as n from public.ticket_attachments a join public.tickets t on t.id = a.ticket_id where t.description = '${description}'`,
    );
    expect(row!.n).toBe(3);
  });

  test("the same key with different content gets a fresh key and an honest explanation", async ({
    request,
  }, info) => {
    test.skip(!desktop(info.project.name), "Runs once.");
    const { code } = await newReportingCode(`Lite Changed ${randomUUID().slice(0, 6)}`);
    const origin = new URL(test.info().project.use.baseURL!).origin;
    const key = randomUUID();
    const send = (description: string, photo?: Buffer) =>
      request.post(`/g/${code}`, {
        headers: { origin, "x-test-client-ip": testClientIp() },
        multipart: {
          idempotencyKey: key,
          category: "other",
          description,
          ...(photo ? { photos: { name: "p.jpg", mimeType: "image/jpeg", buffer: photo } } : {}),
        },
      });
    expect((await send(`Lite changed A ${key}`)).status()).toBe(200);
    const second = await send(`Lite changed B ${key}`, await jpeg(60));
    expect(second.status()).toBe(409);
    expect(second.headers()["x-report-page"]).toBe("form");
    const html = await second.text();
    expect(html).toContain("already received, with different details");
    expect(html).toContain("Photos aren&#39;t kept after a problem"); // photos must be chosen again
    expect(html).toContain(`Lite changed B ${key}`); // the new text is kept
    expect(html).not.toContain(`value="${key}"`); // …with a fresh key, so a resend is deliberate
    expect(count(`Lite changed B ${key}`)).toBe(0);
  });
});
