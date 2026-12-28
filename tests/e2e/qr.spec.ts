import { readFileSync } from "node:fs";

import { WORDMARK_PATHS } from "../../src/lib/brand/wordmark";
import { expect, test } from "@playwright/test";

import { localSql } from "../../scripts/lib/local-supabase";

import { decodeImage } from "../../scripts/lib/qr-zxing";
import { fixtureIds, ORG, SCREENSHOT_DIR, storageFor } from "./fixtures";

const isDesktop = (name: string) => name.startsWith("desktop");

test.describe("QR reporting code management", () => {
  test.use({ storageState: storageFor("admin") });

  test("issue, print preview, download, rotate (with warning) and revoke", async ({
    page,
    browser,
  }, info) => {
    test.skip(!isDesktop(info.project.name), "Mutates one space's codes; runs once.");
    const { tower, spaces } = await fixtureIds();
    const spaceUrl = `/o/${ORG}/b/${tower}/spaces/${spaces["Office 103"]}`;
    await page.goto(spaceUrl);
    const panel = page.getByRole("region", { name: "Reporting code (QR)" });
    await expect(panel.getByText("This space has no reporting code yet.")).toBeVisible();

    // 1. First code
    await panel.getByLabel(/Location label on the sign/).fill("Office 103 — reception desk");
    await panel.getByRole("button", { name: "Create reporting code" }).click();
    await expect(page.getByText(/New sign ready/)).toBeVisible();
    const sign = page.getByRole("article", { name: "Report a maintenance problem" });
    await expect(sign).toContainText("Tower");
    await expect(sign).toContainText("Office 103 — reception desk");
    await expect(sign).toContainText("No app or account needed");
    await expect(sign).toContainText("Not for emergencies");
    // READINESS-001 WP4: a sign printed outside production is marked as such.
    await expect(sign.getByTestId("sign-marking")).toHaveText("TEST SIGN · NOT FOR LIVE USE");
    // BRAND-001: the approved wordmark artwork (named "Tegeeza") with the functional line.
    await expect(sign.getByRole("img", { name: "Tegeeza" })).toBeVisible();
    await expect(sign).toContainText("Report. Coordinate. Resolve.");
    // Evidence capture: a tall viewport keeps the whole sign below the sticky top bar.
    const size = page.viewportSize();
    await page.setViewportSize({ width: 1280, height: 1600 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await sign.screenshot({
      path: `${SCREENSHOT_DIR}/qr-sign-element.png`,
      mask: [page.getByTestId("sign-url")],
    });
    // Shareable illustrations: the QR and its address are masked (a working local code never
    // leaves this machine); the print-media preview shows the sign exactly as printed.
    await sign.screenshot({
      path: `${SCREENSHOT_DIR}/qr-sign-shareable.png`,
      mask: [page.getByTestId("sign-url"), sign.getByRole("img", { name: /QR code/ })],
    });
    await page.emulateMedia({ media: "print" });
    await page.screenshot({
      path: `${SCREENSHOT_DIR}/qr-print-preview-shareable.png`,
      fullPage: true,
      mask: [page.getByTestId("sign-url"), sign.getByRole("img", { name: /QR code/ })],
    });
    await page.emulateMedia({ media: "screen" });
    if (size) await page.setViewportSize(size);
    await expect(sign.getByRole("img", { name: /QR code/ })).toBeVisible();
    const firstUrl = (await page.getByTestId("sign-url").textContent())!.trim();
    expect(firstUrl).toMatch(/\/r\/loc_[A-Za-z0-9_-]{43}$/); // full 256-bit token, not shortened
    // GEN-010 §7: the QR the UI actually rendered decodes (zxing, any OS) to EXACTLY this URL.
    const qr = () => sign.getByRole("img", { name: /QR code/ });
    expect(await decodeImage(await qr().screenshot())).toEqual([firstUrl]);
    await page.screenshot({
      path: `${SCREENSHOT_DIR}/qr-sign-preview-desktop.png`,
      fullPage: true,
      mask: [page.getByTestId("sign-url")],
    });

    // Download produces a standalone SVG sign containing the same URL.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download sign (SVG)" }).click(),
    ]);
    const svg = readFileSync((await download.path())!, "utf8");
    expect(svg).toContain("<svg");
    expect(svg.replace(/\s+/g, "")).toContain(firstUrl.slice(-20));
    expect(svg).toContain("TEST SIGN · NOT FOR LIVE USE"); // the downloaded file is marked too
    expect(svg).toContain('aria-label="Tegeeza"'); // and carries the wordmark artwork
    expect(svg).toContain(WORDMARK_PATHS[0]!.d);

    // Only the hash is stored.
    const raw = firstUrl.split("/r/")[1]!;
    const stored = localSql<{ n: number }>(
      `select count(*)::int as n from public.location_tokens where space_id = '${spaces["Office 103"]}' and token_hash = extensions.digest('${raw}', 'sha256')`,
    );
    expect(stored[0]!.n).toBe(1);
    expect(
      localSql<{ n: number }>(
        // `_` is a LIKE wildcard: escape it so this checks for a raw "loc_" code, not "location".
        `select count(*)::int as n from public.location_tokens where public_label like '%loc\\_%'`,
      )[0]!.n,
    ).toBe(0);

    // The printed URL works for an unauthenticated occupant.
    const guest = await browser.newContext();
    const guestPage = await guest.newPage();
    await guestPage.goto(firstUrl);
    await expect(guestPage.getByText("Office 103 — reception desk")).toBeVisible();

    // 2. Rotation needs explicit confirmation.
    await page.goto(spaceUrl);
    await expect(panel.getByText(/Active since/)).toBeVisible();
    await panel.getByRole("button", { name: "Replace code and print a new sign" }).click();
    await expect(panel.getByText("Tick the box to confirm.")).toBeVisible();
    await panel.getByRole("checkbox", { name: /current printed sign will stop working/ }).check();
    await panel.getByRole("button", { name: "Replace code and print a new sign" }).click();
    await expect(page.getByText(/New sign ready/)).toBeVisible();
    const secondUrl = (await page.getByTestId("sign-url").textContent())!.trim();
    expect(secondUrl).not.toBe(firstUrl);
    expect(await decodeImage(await qr().screenshot())).toEqual([secondUrl]);
    expect((await guestPage.goto(firstUrl))?.status()).toBe(404); // old sign stops working
    expect((await guestPage.goto(secondUrl))?.status()).toBe(200);

    // 3. Revocation.
    await page.goto(spaceUrl);
    await panel.getByRole("checkbox", { name: /can no longer report here/ }).check();
    await panel.getByRole("button", { name: "Switch off reporting code" }).click();
    await expect(panel.getByText("Reporting code switched off.")).toBeVisible();
    expect((await guestPage.goto(secondUrl))?.status()).toBe(404);
    // Decoded URLs behave at the application level: the rotated and revoked codes are refused on
    // the current (/r) and lightweight (/g) pages alike.
    for (const url of [firstUrl, secondUrl]) {
      for (const variant of [url, url.replace("/r/", "/g/")]) {
        expect((await guestPage.request.get(variant)).status(), variant.slice(-12)).toBe(404);
      }
    }
    await guest.close();
  });
});

test.describe("QR codes and the building manager's scope", () => {
  test.use({ storageState: storageFor("manager") });

  test("a manager sees reporting codes in the assigned building but not in another", async ({
    page,
  }) => {
    const { tower, annex, spaces } = await fixtureIds();
    await page.goto(`/o/${ORG}/b/${tower}/spaces/${spaces["Office 101"]}`);
    await expect(page.getByRole("region", { name: "Reporting code (QR)" })).toBeVisible();
    const denied = await page.goto(`/o/${ORG}/b/${annex}/spaces/${spaces["Annex Office"]}`);
    expect(denied?.status()).toBe(404);
  });
});
