/**
 * TRACKING-001: fragment-based tracking links (`/t#trk_…`), exchanged through POST /t/open.
 * Browser emulation only (Chromium desktop and Pixel 7 profiles). Real-device checks on physical
 * iPhone and Android phones are separate and are not claimed here. Synthetic data only.
 */
import { request as httpRequest } from "node:http";

import { randomBytes, randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { localSql } from "../../scripts/lib/local-supabase";

import { audit } from "./a11y-audit";
import {
  newReportingCode,
  openTrackingByForm,
  submitViaApi,
  testClientIp,
  TRACKING_VIEW,
} from "./fixtures";

const desktopOnly = (name: string) =>
  test.skip(!name.startsWith("desktop"), "Runs once (desktop).");
const hasToken = (value: string | undefined | null) => /trk_[A-Za-z0-9_-]{10}/.test(value ?? "");

async function report(request: import("@playwright/test").APIRequestContext, label: string) {
  const { code } = await newReportingCode(`${label} ${randomUUID().slice(0, 6)}`);
  return submitViaApi(request, code, `${label} (synthetic)`);
}

test.describe("TRACKING-001 fragment tracking links", () => {
  test("T1/T8: the credential never appears in a request URL, the history entry or a referrer", async ({
    page,
    request,
  }) => {
    const t = await report(request, "Fragment Room");
    expect(new URL(t.trackingUrl).pathname).toBe("/t");
    const requests: { url: string; referer: string | undefined; method: string }[] = [];
    page.on("request", (r) =>
      requests.push({ url: r.url(), method: r.method(), referer: r.headers()["referer"] }),
    );
    await page.goto(t.trackingUrl);
    await page.waitForURL(TRACKING_VIEW);
    await expect(page.getByText(t.reference)).toBeVisible();
    expect(requests.length).toBeGreaterThan(1);
    for (const r of requests) {
      expect(hasToken(r.url), `request URL ${r.method}`).toBe(false);
      expect(hasToken(r.referer), "referer header").toBe(false);
    }
    const exchange = requests.find(
      (r) => r.method === "POST" && new URL(r.url).pathname === "/t/open",
    );
    expect(exchange, "the exchange is a POST to /t/open").toBeTruthy();
    expect(exchange!.referer ?? "", "the exchange sends no referrer").toBe("");
    // History: the entry that held `/t#trk_…` was rewritten (replaceState) and then replaced by the
    // tracking view (location.replace), so it no longer exists: going back leaves the tracking
    // flow entirely (here: the blank page the test started from), and no entry holds the link.
    expect(await page.evaluate(() => window.history.length)).toBe(2);
    await page.goBack();
    expect(page.url()).toBe("about:blank");
    await page.goForward();
    await page.waitForURL(TRACKING_VIEW);
    expect(hasToken(page.url())).toBe(false);
  });

  test("a copied link opens on another device (a fresh browser with no cookie)", async ({
    browser,
    request,
  }) => {
    const t = await report(request, "Copied Link Room");
    for (const device of [
      {},
      { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    ]) {
      const context = await browser.newContext(device);
      const page = await context.newPage();
      await page.goto(t.trackingUrl); // as a bookmark, a pasted link or a link from a message
      await page.waitForURL(TRACKING_VIEW);
      await expect(page.getByText(t.reference)).toBeVisible();
      // Cleared cookies: the view alone no longer opens; the saved link opens it again.
      await context.clearCookies();
      expect((await page.reload())?.status()).toBe(404);
      await page.goto(t.trackingUrl);
      await page.waitForURL(TRACKING_VIEW);
      await expect(page.getByText(t.reference)).toBeVisible();
      await context.close();
    }
  });

  test("a network failure during the exchange is recoverable (credential kept in memory)", async ({
    page,
    request,
  }) => {
    const t = await report(request, "Retry Room");
    let failNext = true;
    await page.route("**/t/open", async (route) => {
      if (failNext) {
        failNext = false;
        await route.abort("internetdisconnected");
      } else {
        await route.continue();
      }
    });
    await page.goto(t.trackingUrl);
    await expect(page.getByText("We couldn't reach the server to open your report.")).toBeVisible();
    expect(hasToken(page.url()), "the fragment was removed before the request").toBe(false);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.waitForURL(TRACKING_VIEW);
    await expect(page.getByText(t.reference)).toBeVisible();
  });

  test("T4: without JavaScript the fragment is unused; the manual form opens the report", async ({
    browser,
    request,
  }) => {
    const t = await report(request, "No Script Room");
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(t.trackingUrl);
    await expect(
      page.getByText("Opening a saved link automatically needs JavaScript"),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/t#trk_/); // nothing could read or remove it without a script
    await openTrackingByForm(page, t.trackingUrl);
    await expect(page.getByText(t.reference)).toBeVisible();
    // Pasting only the code (the part after #) works too.
    const fresh = await browser.newContext({ javaScriptEnabled: false });
    const p2 = await fresh.newPage();
    await openTrackingByForm(p2, new URL(t.trackingUrl).hash.slice(1));
    await expect(p2.getByText(t.reference)).toBeVisible();
    await Promise.all([context.close(), fresh.close()]);
  });

  test("T2: wrong, revoked and expired credentials get one neutral answer", async ({
    browser,
    request,
  }) => {
    const revoked = await report(request, "Revoked Room");
    const expired = await report(request, "Expired Room");
    localSql(`update public.tracking_tokens set revoked_at = now()
      where ticket_id = (select id from public.tickets where reference = '${revoked.reference}')`);
    localSql(`update public.tracking_tokens set expires_at = now() - interval '1 second'
      where ticket_id = (select id from public.tickets where reference = '${expired.reference}')`);
    const wrong = `http://localhost/t#trk_${randomBytes(32).toString("base64url")}`;
    for (const link of [revoked.trackingUrl, expired.trackingUrl, wrong]) {
      const context = await browser.newContext({
        extraHTTPHeaders: { "x-test-client-ip": testClientIp() },
      });
      const page = await context.newPage();
      await page.goto(`/t${new URL(link).hash}`);
      await page.waitForURL(/\/t\?m=invalid$/);
      await expect(page.getByTestId("open-message")).toHaveText(
        "We couldn't open a report with that link or code. Check that you copied all of it, or ask building management for help.",
      );
      expect((await context.cookies()).some((c) => c.name === "trk")).toBe(false);
      await context.close();
    }
  });

  test("T5/T6: replay, the failed-attempt limit, and cross-report separation", async ({
    request,
  }, info) => {
    desktopOnly(info.project.name);
    const a = await report(request, "Replay Room A");
    const b = await report(request, "Replay Room B");
    const base = new URL(a.trackingUrl).origin;
    const ip = testClientIp();
    const post = (code: string) =>
      request.post("/t/open", {
        headers: { origin: base, "x-test-client-ip": ip },
        form: { code },
        maxRedirects: 0,
      });
    const codeA = new URL(a.trackingUrl).hash.slice(1);
    const codeB = new URL(b.trackingUrl).hash.slice(1);
    const first = await post(codeA);
    const again = await post(codeA); // replay of the same credential: same session, no error
    expect(first.status()).toBe(303);
    expect(again.status()).toBe(303);
    expect(again.headers()["location"]).toBe(first.headers()["location"]);
    const otherReport = await post(codeB);
    expect(otherReport.headers()["location"]).not.toBe(first.headers()["location"]); // one handle per report
    for (const r of [first, otherReport]) {
      expect(hasToken(r.headers()["location"])).toBe(false);
      expect(hasToken(await r.text())).toBe(false);
      expect(r.headers()["cache-control"]).toContain("no-store");
      expect(r.headers()["referrer-policy"]).toBe("no-referrer");
    }
    // 20 failed attempts are answered "invalid" (404); the 21st is rate limited (429).
    for (let i = 0; i < 20; i++) {
      expect((await post(`trk_${randomBytes(32).toString("base64url")}`)).status()).toBe(404);
    }
    expect((await post(`trk_${randomBytes(32).toString("base64url")}`)).status()).toBe(429);
    // A valid credential still opens from that connection (shared Wi-Fi never locks people out).
    expect((await post(codeA)).status()).toBe(303);
  });

  test("cross-origin exchange attempts are refused", async ({ request }, info) => {
    desktopOnly(info.project.name);
    const t = await report(request, "Origin Room");
    const response = await request.post("/t/open", {
      headers: { origin: "https://attacker.example", "x-test-client-ip": testClientIp() },
      form: { code: new URL(t.trackingUrl).hash.slice(1) },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(403);
    expect(response.headers()["set-cookie"]).toBeUndefined();
  });

  test("request bodies are bounded: oversized or undeclared (chunked) bodies are refused unread", async ({
    request,
    baseURL,
  }, info) => {
    desktopOnly(info.project.name);
    const big = await request.post("/t/open", {
      headers: { origin: baseURL!, "x-test-client-ip": testClientIp() },
      form: { code: "x".repeat(5000) },
      maxRedirects: 0,
    });
    expect(big.status()).toBe(413);
    // A streamed body has no Content-Length (chunked transfer encoding).
    // Sent with node:http because the QR tests may have blocked global fetch in this worker.
    const chunked = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(
        `${baseURL}/t/open`,
        {
          method: "POST",
          headers: {
            origin: baseURL!,
            "content-type": "application/x-www-form-urlencoded",
            "transfer-encoding": "chunked",
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("error", reject);
      req.end("code=" + "y".repeat(100));
    });
    expect(chunked).toBe(411);
  });

  test("T9: a retired path link never authenticates, even with a valid credential", async ({
    page,
    request,
  }) => {
    const t = await report(request, "Retired Path Room");
    const code = new URL(t.trackingUrl).hash.slice(1);
    await page.goto(`/t/${code}`); // the old link format, with a VALID credential
    await page.waitForURL(/\/t\?m=retired$/);
    await expect(page.getByTestId("open-message")).toContainText(
      "This tracking link format no longer works",
    );
    expect((await page.context().cookies()).some((c) => c.name === "trk")).toBe(false);
    await expect(page.locator("body")).not.toContainText(t.reference);
  });

  test("T12: the open-report page is accessible with and without JavaScript", async ({
    browser,
  }) => {
    for (const javaScriptEnabled of [true, false]) {
      const context = await browser.newContext({ javaScriptEnabled });
      const page = await context.newPage();
      for (const url of ["/t", "/t?m=invalid", "/t?m=retired"]) {
        await page.goto(url);
        expect
          .soft(await audit(page), `${url} (JavaScript ${javaScriptEnabled ? "on" : "off"})`)
          .toEqual([]);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect.soft(overflow, `${url} horizontal overflow`).toBeLessThanOrEqual(0);
      }
      await page.goto("/t");
      await page.keyboard.press("Tab"); // the field is the first focusable element
      await expect(page.getByLabel("Your tracking link or code")).toBeFocused();
      await context.close();
    }
  });
});
