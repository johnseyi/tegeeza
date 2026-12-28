/**
 * Slow-network performance measurements (GEN-006 §4). Produces test-results/perf/results.json.
 * Methodology and limitations: docs/PERFORMANCE.md. Numbers are measured, never estimated.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

import { type BrowserContext, type CDPSession, expect, type Page, test } from "@playwright/test";

import { AUTH_DIR, email, fixtureIds, ORG, PASSWORD, storageFor } from "../e2e/fixtures";
import sharp from "sharp";

type Profile = { name: string; latencyMs: number; downKbps: number; upKbps: number; cpu: number };

// Explicit, reproducible throttling profiles (values chosen to match common lab presets).
const PROFILES: Profile[] = [
  { name: "slow-4g", latencyMs: 150, downKbps: 1600, upKbps: 750, cpu: 4 }, // Lighthouse mobile default
  { name: "3g-constrained", latencyMs: 300, downKbps: 400, upKbps: 400, cpu: 4 },
];
const RUNS = Number(process.env.PERF_RUNS ?? 3);

type Sample = {
  page: string;
  profile: string;
  cache: "cold" | "warm";
  run: number;
  ttfbMs: number;
  lcpMs: number;
  dclMs: number;
  loadMs: number;
  transferredBytes: number;
  requests: number;
  jsTransferredBytes: number;
  jsDecodedBytes: number;
  htmlTransferredBytes: number;
};

const ids = () =>
  JSON.parse(readFileSync(`${AUTH_DIR}/ids-${process.env.E2E_RUN}.json`, "utf8")) as {
    tower: string;
  };

async function throttle(cdp: CDPSession, p: Profile) {
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: p.latencyMs,
    downloadThroughput: (p.downKbps * 1000) / 8,
    uploadThroughput: (p.upKbps * 1000) / 8,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: p.cpu });
}

const LCP_OBSERVER = () => {
  (window as unknown as { __lcp: number }).__lcp = 0;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      (window as unknown as { __lcp: number }).__lcp = entry.startTime;
    }
  }).observe({ type: "largest-contentful-paint", buffered: true });
};

async function measure(context: BrowserContext, page: Page, url: string, cache: "cold" | "warm") {
  const cdp = await context.newCDPSession(page);
  return { cdp, url, cache };
}

async function load(page: Page, cdp: CDPSession, url: string) {
  let transferred = 0;
  let requests = 0;
  let js = 0;
  let html = 0;
  const types = new Map<string, string>();
  const onResponse = (e: { requestId: string; type: string }) => types.set(e.requestId, e.type);
  const onFinished = (e: { requestId: string; encodedDataLength: number }) => {
    transferred += e.encodedDataLength;
    requests += 1;
    const type = types.get(e.requestId);
    if (type === "Script") js += e.encodedDataLength;
    if (type === "Document") html += e.encodedDataLength;
  };
  cdp.on("Network.responseReceived", onResponse);
  cdp.on("Network.loadingFinished", onFinished);
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(1500); // allow LCP to settle and late chunks to finish
  cdp.off("Network.responseReceived", onResponse);
  cdp.off("Network.loadingFinished", onFinished);
  const timing = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const scripts = (
      performance.getEntriesByType("resource") as PerformanceResourceTiming[]
    ).filter((r) => r.initiatorType === "script" || r.name.endsWith(".js"));
    return {
      ttfb: nav.responseStart - nav.startTime,
      dcl: nav.domContentLoadedEventEnd - nav.startTime,
      load: nav.loadEventEnd - nav.startTime,
      lcp: (window as unknown as { __lcp: number }).__lcp,
      jsDecoded: scripts.reduce((sum, r) => sum + r.decodedBodySize, 0),
    };
  });
  return {
    ttfbMs: Math.round(timing.ttfb),
    lcpMs: Math.round(timing.lcp),
    dclMs: Math.round(timing.dcl),
    loadMs: Math.round(timing.load),
    transferredBytes: transferred,
    requests,
    jsTransferredBytes: js,
    jsDecodedBytes: timing.jsDecoded,
    htmlTransferredBytes: html,
  };
}

const samples: Sample[] = [];
const interactions: Record<string, unknown>[] = [];

// Results are written after EVERY test and merged from per-worker parts, so a failed test or a
// restarted worker never discards measurements already taken (lost once in Sprint 007).
const PARTS = "test-results/perf/parts";
test.afterEach(() => {
  mkdirSync(PARTS, { recursive: true });
  writeFileSync(`${PARTS}/worker-${process.pid}.json`, JSON.stringify({ samples, interactions }));
  const merged = {
    profiles: PROFILES,
    runs: RUNS,
    samples: [] as Sample[],
    interactions: [] as Record<string, unknown>[],
  };
  for (const f of readdirSync(PARTS)) {
    const part = JSON.parse(readFileSync(`${PARTS}/${f}`, "utf8")) as {
      samples: Sample[];
      interactions: Record<string, unknown>[];
    };
    merged.samples.push(...part.samples);
    merged.interactions.push(...part.interactions);
  }
  writeFileSync("test-results/perf/results.json", JSON.stringify(merged, null, 2));
});

for (const profile of PROFILES) {
  test(`page loads — ${profile.name}`, async ({ browser }) => {
    const { codes } = await fixtureIds();
    const pages = [
      { name: "guest report form (public)", url: `/r/${codes["Tower Lobby"]}`, auth: false },
      // GEN-009 §3: the lightweight candidate, same code, same profiles, same runs.
      { name: "guest report form LITE (public)", url: `/g/${codes["Tower Lobby"]}`, auth: false },
      { name: "sign-in (public)", url: "/sign-in", auth: false },
      { name: "workspace overview", url: `/o/${ORG}`, auth: true },
      { name: "building", url: `/o/${ORG}/b/${ids().tower}`, auth: true },
      { name: "organisation settings", url: `/o/${ORG}/settings`, auth: true },
    ];
    for (const target of pages) {
      for (let run = 1; run <= RUNS; run++) {
        // Fresh context per run = empty HTTP cache (cold); a second navigation in the same
        // context = warm (cached static assets; HTML is always re-rendered, no-store).
        const context = await browser.newContext(
          target.auth ? { storageState: storageFor("admin") } : {},
        );
        const page = await context.newPage();
        await page.addInitScript(LCP_OBSERVER);
        const { cdp } = await measure(context, page, target.url, "cold");
        await throttle(cdp, profile);
        const cold = await load(page, cdp, target.url);
        samples.push({ page: target.name, profile: profile.name, cache: "cold", run, ...cold });
        const warm = await load(page, cdp, target.url);
        samples.push({ page: target.name, profile: profile.name, cache: "warm", run, ...warm });
        await context.close();
      }
    }
  });

  test(`interactions — ${profile.name}`, async ({ browser }) => {
    for (let run = 1; run <= RUNS; run++) {
      // Sign-in submit → workspace rendered (server action + redirect + render).
      const context = await browser.newContext();
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await page.goto("/sign-in");
      await throttle(cdp, profile);
      await page.getByLabel("Email").fill(email("manager"));
      await page.getByLabel("Password").fill(PASSWORD);
      const t0 = Date.now();
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Buildings" })).toBeVisible({
        timeout: 60_000,
      });
      const signInMs = Date.now() - t0;
      await context.close();

      // Settings save → success announced (server action round trip + re-render).
      const admin = await browser.newContext({ storageState: storageFor("admin") });
      const adminPage = await admin.newPage();
      const cdp2 = await admin.newCDPSession(adminPage);
      await adminPage.goto(`/o/${ORG}/settings`);
      await throttle(cdp2, profile);
      // Input responsiveness: time from key press to the next frame (main-thread delay).
      const keyDelay = await adminPage.evaluate(async () => {
        const input = document.getElementById("org-name") as HTMLInputElement;
        input.focus();
        const start = performance.now();
        input.value = `${input.value} `;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        return performance.now() - start;
      });
      const t1 = Date.now();
      await adminPage.getByRole("button", { name: "Save settings" }).click();
      await expect(
        adminPage.getByRole("status").filter({ hasText: "Settings saved." }),
      ).toBeVisible({
        timeout: 60_000,
      });
      const saveMs = Date.now() - t1;
      await admin.close();
      interactions.push({
        profile: profile.name,
        run,
        signInToWorkspaceMs: signInMs,
        settingsSaveMs: saveMs,
        keyToFrameMs: Math.round(keyDelay),
      });
    }
  });
}

for (const profile of PROFILES) {
  test(`guest submission — ${profile.name}`, async ({ browser }) => {
    const { codes } = await fixtureIds();
    // ~1.8 MB photo (real JPEG) to measure upload + server re-encode overhead.
    const photo = await sharp({
      create: {
        width: 2400,
        height: 1800,
        channels: 3,
        background: "#808080",
        noise: { type: "gaussian", mean: 128, sigma: 40 },
      },
    })
      .jpeg({ quality: 85 })
      .toBuffer();
    for (let run = 1; run <= RUNS; run++) {
      for (const withPhoto of [false, true]) {
        const context = await browser.newContext({
          extraHTTPHeaders: { "x-test-client-ip": `10.77.${run}.${withPhoto ? 2 : 1}` },
        });
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await page.goto(`/r/${codes[withPhoto ? "Annex Office" : "Tower Lobby"]}`);
        await throttle(cdp, profile);
        await page.getByRole("radio", { name: "Something else" }).check();
        await page
          .getByLabel("Describe the problem")
          .fill(`Perf ${profile.name} ${run} ${withPhoto}`);
        if (withPhoto)
          await page
            .getByLabel(/^Photos/)
            .setInputFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: photo });
        await page.getByRole("button", { name: "Review report" }).click();
        const t0 = Date.now();
        await page.getByRole("button", { name: "Send report" }).click();
        await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible({
          timeout: 120_000,
        });
        interactions.push({
          profile: profile.name,
          run,
          guestSubmitMs: Date.now() - t0,
          withPhoto,
          photoInputBytes: withPhoto ? photo.length : 0,
        });
        await context.close();
      }
    }
  });
}

// GEN-009 §3: the lightweight page's submission under identical conditions (its own locations
// so the per-location rate limit doesn't affect either implementation).
for (const profile of PROFILES) {
  test(`guest submission LITE — ${profile.name}`, async ({ browser }) => {
    const { codes } = await fixtureIds();
    const photo = await sharp({
      create: {
        width: 2400,
        height: 1800,
        channels: 3,
        background: "#808080",
        noise: { type: "gaussian", mean: 128, sigma: 40 },
      },
    })
      .jpeg({ quality: 85 })
      .toBuffer();
    for (let run = 1; run <= RUNS; run++) {
      for (const withPhoto of [false, true]) {
        const context = await browser.newContext({
          extraHTTPHeaders: { "x-test-client-ip": `10.78.${run}.${withPhoto ? 2 : 1}` },
        });
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        // Office 102's code is revoked by the E2E fixture; use active codes not used by the other run.
        await page.goto(`/g/${codes[withPhoto ? "Rate Room" : "Office 101"]}`);
        await throttle(cdp, profile);
        await page.getByRole("radio", { name: "Something else" }).check();
        await page
          .getByLabel("Describe the problem")
          .fill(`Perf lite ${profile.name} ${run} ${withPhoto}`);
        if (withPhoto) {
          await page
            .getByLabel(/^Photos/)
            .setInputFiles({ name: "p.jpg", mimeType: "image/jpeg", buffer: photo });
          // Wait for the browser-side downscale (progressive enhancement) to replace the file.
          await expect
            .poll(() =>
              page.locator("#photos").evaluate((el: HTMLInputElement) => el.files?.[0]?.size ?? 0),
            )
            .toBeLessThan(photo.length);
        }
        const t0 = Date.now();
        await page.getByRole("button", { name: "Send report" }).click();
        await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible({
          timeout: 120_000,
        });
        interactions.push({
          profile: profile.name,
          run,
          implementation: "lite",
          guestSubmitMs: Date.now() - t0,
          withPhoto,
          photoInputBytes: withPhoto ? photo.length : 0,
        });
        await context.close();
      }
    }
  });
}
