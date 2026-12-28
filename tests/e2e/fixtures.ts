import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { APIRequestContext } from "@playwright/test";

import { localSql } from "../../scripts/lib/local-supabase";
import path from "node:path";

/** Shared E2E identities (synthetic, per run). */
export const RUN = process.env.E2E_RUN ?? "local";
export const PASSWORD = process.env.E2E_PASSWORD ?? "";
export const ORG = `e2e-${RUN}`;
export const OTHER_ORG = `e2e-other-${RUN}`;
export const email = (who: string) => `${who}.${RUN}@e2e.test`;
export const AUTH_DIR = path.resolve("test-results/.auth");
export const storageFor = (who: "admin" | "manager" | "tech") =>
  path.join(AUTH_DIR, `${who}-${RUN}.json`);
export const SCREENSHOT_DIR = path.resolve("test-results/screens");

export type FixtureIds = {
  tower: string;
  annex: string;
  org: string;
  spaces: Record<string, string>;
  /** Raw synthetic reporting codes by space name (plus "revoked"). Test-only, per run. */
  codes: Record<string, string>;
};

export async function fixtureIds(): Promise<FixtureIds> {
  const { readFileSync } = await import("node:fs");
  return JSON.parse(readFileSync(path.join(AUTH_DIR, `ids-${RUN}.json`), "utf8")) as FixtureIds;
}

/** A synthetic client address unique to the calling test (for rate-limit isolation). */
export const testClientIp = () =>
  `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

/**
 * A fresh space with its own reprintable reporting code (same hashing as the app), so a spec
 * doesn't share the per-location rate limit with other specs. Synthetic; removed by db:reset.
 */
export async function newReportingCode(
  label: string,
): Promise<{ code: string; spaceId: string; buildingId: string }> {
  const ids = await fixtureIds();
  const code = `loc_${randomBytes(32).toString("base64url")}`;
  const hash = createHash("sha256").update(code).digest("hex");
  const [space] = localSql<{
    id: string;
  }>(`insert into public.spaces (organization_id, building_id, floor_id, name, kind)
    select '${ids.org}', '${ids.tower}', f.id, '${label.replaceAll("'", "''")}', 'office' from public.floors f where f.building_id = '${ids.tower}' limit 1
    returning id`);
  localSql(`insert into public.location_tokens (organization_id, building_id, space_id, token_hash, public_code)
    values ('${ids.org}', '${ids.tower}', '${space!.id}', '\\x${hash}'::bytea, '${code}')`);
  return { code, spaceId: space!.id, buildingId: ids.tower };
}

/** Submit a text report through the JSON endpoint; returns reference and tracking URL. */
export async function submitViaApi(
  request: APIRequestContext,
  code: string,
  description: string,
  extra: Record<string, string> = {},
): Promise<{ reference: string; trackingUrl: string }> {
  const res = await request.post(`/r/${code}/submit`, {
    headers: { "x-test-client-ip": testClientIp() },
    multipart: { idempotencyKey: randomUUID(), category: "other", description, ...extra },
  });
  if (res.status() !== 200) throw new Error(`submit failed: ${res.status()}`);
  return (await res.json()) as { reference: string; trackingUrl: string };
}

/**
 * GEN-013 shell: on phones, open the tab bar's "More" sheet (if this role has one) to reach
 * every area. On laptops the sidebar lists every area and "More" is not shown.
 */
export async function openMore(page: import("@playwright/test").Page) {
  const more = page.getByRole("navigation", { name: "Workspace" }).locator("summary");
  if (
    (await more.count()) > 0 &&
    (await more.isVisible()) &&
    !(await more.locator("xpath=..").getAttribute("open"))
  )
    await more.click();
}

/** GEN-013 shell: "Sign out" and "Switch workspace" live in the account menu (top bar). */
export async function openAccountMenu(page: import("@playwright/test").Page) {
  const summary = page.locator("header summary", { hasText: "Account" });
  if (!(await summary.locator("xpath=..").getAttribute("open"))) await summary.click();
}

/** GEN-013 ticket page: rare and destructive actions sit under "More actions". */
export async function openMoreActions(page: import("@playwright/test").Page) {
  const summary = page.locator("summary", { hasText: "More actions" });
  if (!(await summary.locator("xpath=..").getAttribute("open"))) await summary.click();
}

/**
 * GEN-013C request and task pages: each communication composer ("Add internal note", "Publish
 * occupant update", "Suggest an update for the reporter") starts collapsed behind its toggle.
 */
export async function openComposer(page: import("@playwright/test").Page, name: string) {
  const toggle = page.locator("button[aria-controls][aria-expanded]", { hasText: name });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
}

/** TRACKING-001: the token-free tracking view, reached after the fragment or form exchange. */
export const TRACKING_VIEW = /\/t\/v\/[A-Za-z0-9_-]{24}$/;

/**
 * TRACKING-001 C2: open a tracking link WITHOUT JavaScript: the fragment can't be read, so the
 * person pastes the saved link into the open-report form (a native form post to /t/open).
 */
export async function openTrackingByForm(
  page: import("@playwright/test").Page,
  trackingUrl: string,
) {
  await page.goto("/t");
  await page.getByLabel("Your tracking link or code").fill(trackingUrl);
  await page.getByRole("button", { name: "Open my report" }).click();
  await page.waitForURL(TRACKING_VIEW);
}
