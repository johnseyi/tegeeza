/**
 * ACTIVATION-001 in a real browser against real servers (lightweight and classic guest pages),
 * with the restricted activation CLI run as a personal login. Synthetic data only. Screenshots and
 * CLI transcripts go to test-results/activation-<run>/ (git-ignored); tracking links are masked.
 */
import { expect, type Page, test } from "@playwright/test";

import { localSql } from "../../scripts/lib/local-supabase";
import { audit } from "../e2e/a11y-audit";
import { cli, ORG_SLUG, OUT } from "./setup";

test.describe.configure({ mode: "serial" });

const A = () => process.env.ACTIVATION_LOC_A!;
const B = () => process.env.ACTIVATION_LOC_B!;
const BUILDING_A = `${ORG_SLUG}/Acacia Court (synthetic)`;
const BUILDING_B = `${ORG_SLUG}/Baobab House (synthetic)`;
const CLOSED = "Online reporting is not available right now.";
const CONTACT =
  "Please contact your building management team directly to report a maintenance issue.";
const TRACKING =
  "If you have already submitted a report, you can still use your existing tracking link to follow its progress.";
const tickets = (building: string) =>
  localSql<{ n: number }>(
    `select count(*)::int as n from public.tickets where building_id = '${building}'`,
  )[0]!.n;

async function shot(page: Page, name: string, mask = page.locator("[data-testid=tracking-url]")) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: `${OUT}/desktop/${name}.png`, fullPage: true, mask: [mask] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${OUT}/mobile/${name}.png`, fullPage: true, mask: [mask] });
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function expectClosed(page: Page) {
  await expect(page.getByRole("heading", { level: 1, name: CLOSED })).toBeVisible();
  await expect(page.getByText(CONTACT)).toBeVisible();
  await expect(page.getByText(TRACKING)).toBeVisible();
  await expect(page.getByText(/leave by the marked exits/)).toBeVisible();
  await expect(page.getByRole("link", { name: "+256 700 000 381" })).toBeVisible();
  await expect(page.locator("form, textarea, input[type=radio]")).toHaveCount(0);
  const text = (await page.locator("main").textContent()) ?? "";
  expect(text).not.toMatch(
    /commercial|payment|subscription|agreement|activation|deactivat|error|enforce/i,
  );
  expect(await audit(page)).toEqual([]);
}

let reference = "";
let trackingUrl = "";
let replay: Record<string, string> = {};

test("a never-activated building shows the unavailable page on a printed sign (no JavaScript)", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const response = await page.goto(`/r/${A()}`);
  expect(response?.status()).toBe(403);
  await expect(page.getByText("Acacia Court (synthetic)")).toBeVisible();
  await expectClosed(page);
  await shot(page, "01-lite-not-activated");
  await context.close();
});

test("the classic page shows the same guidance", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${process.env.ACTIVATION_CLASSIC_URL}/r/${B()}`);
  await expect(page.getByText("Baobab House (synthetic)")).toBeVisible();
  await expectClosed(page);
  await shot(page, "02-classic-not-activated");
  await context.close();
});

test("a direct submission cannot bypass the check (lightweight form and classic endpoint)", async ({
  request,
  baseURL,
}) => {
  const before = tickets(process.env.ACTIVATION_BUILDING_A!);
  const form = {
    idempotencyKey: crypto.randomUUID(),
    category: "plumbing",
    description: "Direct POST while reporting is closed (synthetic)",
  };
  const lite = await request.post(`/g/${A()}`, { headers: { Origin: baseURL! }, form });
  expect(lite.status()).toBe(403);
  expect(await lite.text()).toContain("Your report has not been sent.");
  const classicBase = process.env.ACTIVATION_CLASSIC_URL!;
  const classic = await request.post(`${classicBase}/r/${A()}/submit`, {
    headers: { Origin: classicBase },
    multipart: form,
  });
  expect(classic.status()).toBe(403);
  expect(await classic.json()).toMatchObject({ ok: false, outcome: "reporting_unavailable" });
  expect(tickets(process.env.ACTIVATION_BUILDING_A!)).toBe(before);
});

test("activation needs every prerequisite; an authorised operator activates", async ({
  browser,
}) => {
  cli(
    "c02-activate-missing-prerequisites.txt",
    ["--as", "platform_a", "activate", BUILDING_B, "--reason", "Pilot go-live (synthetic)"],
    true,
  );
  cli("c03-status-before.txt", ["--as", "platform_a", "status", BUILDING_A]);
  cli("c04-activate.txt", [
    "--as",
    "platform_a",
    "activate",
    BUILDING_A,
    "--reason",
    "Pilot go-live approved (synthetic)",
  ]);
  cli(
    "c05-activate-again.txt",
    ["--as", "platform_a", "activate", BUILDING_A, "--reason", "Second attempt (synthetic)"],
    true,
  );

  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const response = await page.goto(`/r/${A()}`);
  expect(response?.status()).toBe(200);
  await page.getByRole("radio", { name: "Plumbing and water" }).check();
  const description = `Leaking tap after activation ${process.env.ACTIVATION_RUN}`;
  await page.getByLabel("Describe the problem").fill(description);
  replay = {
    idempotencyKey: (await page.locator("input[name=idempotencyKey]").inputValue()) ?? "",
    category: "plumbing",
    description,
  };
  await shot(page, "03-lite-form-after-activation");
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
  reference = (await page.getByTestId("reference").textContent())!.trim();
  trackingUrl = (await page.getByTestId("tracking-url").textContent())!.trim();
  await shot(page, "04-confirmation");
  // Building B is still closed: activating one building opens no other.
  await page.goto(`/r/${B()}`);
  await expectClosed(page);
  await context.close();
});

test("deactivation while a form is open: Send shows the guidance, nothing is saved", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`/r/${A()}`);
  await page.getByRole("radio", { name: "Electrical and lighting" }).check();
  await page
    .getByLabel("Describe the problem")
    .fill("Flickering light, form opened before deactivation (synthetic)");
  const before = tickets(process.env.ACTIVATION_BUILDING_A!);
  cli(
    "c06-deactivate-planned-missing-refs.txt",
    [
      "--as",
      "platform_a",
      "deactivate",
      BUILDING_A,
      "--planned",
      "--reason",
      "Contract ended (synthetic)",
    ],
    true,
  );
  cli("c07-deactivate-planned.txt", [
    "--as",
    "platform_a",
    "deactivate",
    BUILDING_A,
    "--planned",
    "--reason",
    "Customer offboarding at contract end (synthetic)",
    "--customer-authorization",
    "CUST-AUTH-2026-014 (synthetic)",
    "--offboarding",
    "OFFBOARD-2026-014 (synthetic)",
  ]);
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("Your report has not been sent.")).toBeVisible();
  await expectClosed(page);
  expect(tickets(process.env.ACTIVATION_BUILDING_A!)).toBe(before);
  await shot(page, "05-lite-closed-after-send");
  await context.close();
});

test("after deactivation: tracking works, the code is not revoked, a retry is truthful", async ({
  browser,
  request,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  // TRACKING-001: without JavaScript the saved link is pasted into the open-report form.
  await page.goto("/t");
  await page.getByLabel("Your tracking link or code").fill(trackingUrl);
  await page.getByRole("button", { name: "Open my report" }).click();
  await page.waitForURL(/\/t\/v\/[A-Za-z0-9_-]{24}$/);
  await expect(page.getByText(reference)).toBeVisible();
  await shot(page, "06-tracking-after-deactivation", page.locator("nothing-to-mask"));
  await context.close();
  const [code] = localSql<{ status: string }>(
    `select status::text as status from public.location_tokens where building_id = '${process.env.ACTIVATION_BUILDING_A}'`,
  );
  expect(code!.status).toBe("active");
  const before = tickets(process.env.ACTIVATION_BUILDING_A!);
  const retry = await request.post(`/g/${A()}`, { headers: { Origin: baseURL! }, form: replay });
  expect(retry.status()).toBe(200);
  expect(await retry.text()).toContain(reference);
  expect(tickets(process.env.ACTIVATION_BUILDING_A!)).toBe(before);
});

test("TRACKING-001: local demonstrations still open old path-based tracking links", async ({
  browser,
}) => {
  // This server runs with APP_ENV=local, where the launcher allows the retired path form for the
  // local demonstration (never in test or hosted environments).
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`/t/${new URL(trackingUrl).hash.slice(1)}`);
  await page.waitForURL(/\/t\/v\/[A-Za-z0-9_-]{24}$/);
  await expect(page.getByText(reference)).toBeVisible();
  await context.close();
});

test("reactivation restores reporting through the same printed sign", async ({ browser }) => {
  cli("c08-reactivate.txt", [
    "--as",
    "platform_a",
    "activate",
    BUILDING_A,
    "--reason",
    "Customer returned under a new agreement (synthetic)",
  ]);
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  expect((await page.goto(`/r/${A()}`))?.status()).toBe(200);
  await expect(page.getByRole("button", { name: "Send report" })).toBeVisible();
  expect(await audit(page)).toEqual([]);
  await context.close();
  cli("c09-deactivate-emergency.txt", [
    "--as",
    "platform_a",
    "deactivate",
    BUILDING_A,
    "--emergency",
    "--reason",
    "Suspected abuse of the reporting code (synthetic)",
    "--incident",
    "INC-2026-031 (synthetic)",
  ]);
  cli("c10-history.txt", ["--as", "platform_a", "history", BUILDING_A]);
  cli("c11-buildings.txt", ["--as", "platform_a", "buildings"]);
});
