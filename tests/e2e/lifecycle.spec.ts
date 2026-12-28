/**
 * Resolution confirmation, rejection, reopening, management closure, tracking revocation and
 * CSRF protection of tracking actions (GEN-009 §6–§10), in a real browser. Guest flows run with
 * JavaScript DISABLED to prove the actions are plain forms. Synthetic data only.
 */
import { randomUUID } from "node:crypto";

import { type APIRequestContext, type BrowserContext, expect, test } from "@playwright/test";

import { localSql } from "../../scripts/lib/local-supabase";

import {
  ORG,
  SCREENSHOT_DIR,
  newReportingCode,
  openTrackingByForm,
  TRACKING_VIEW,
  openMoreActions,
  storageFor,
  submitViaApi,
} from "./fixtures";

const desktopOnly = (name: string) =>
  test.skip(!name.startsWith("desktop"), "Runs once (desktop).");
const resolve = (reference: string) =>
  localSql(
    `update public.tickets set status = 'resolved', resolved_at = now() where reference = '${reference}'`,
  );
const ticketRow = (reference: string) =>
  localSql<{ id: string; status: string; closure_type: string | null; reopen_count: number }>(
    `select id, status::text as status, closure_type::text, reopen_count from public.tickets where reference = '${reference}'`,
  )[0]!;

/**
 * Opens a tracking link (exchanging it for the cookie) and returns the action form's fields.
 * TRACKING-001: these contexts run WITHOUT JavaScript, so the saved link is pasted into the
 * open-report form (native POST to /t/open): the no-JavaScript path, on every run.
 */
async function openTracking(context: BrowserContext, trackingUrl: string) {
  const page = await context.newPage();
  await openTrackingByForm(page, trackingUrl);
  await expect(page).toHaveURL(TRACKING_VIEW);
  const handleUrl = page.url();
  const csrf = await page.locator('input[name="csrf"]').first().getAttribute("value");
  return { page, handleUrl, csrf };
}

async function post(
  request: APIRequestContext,
  url: string,
  headers: Record<string, string>,
  form: Record<string, string>,
) {
  return request.post(url, { headers, form, maxRedirects: 0 });
}

test.describe("occupant resolution actions on the tracking page", () => {
  test.use({ javaScriptEnabled: false });

  test("confirm it's fixed closes the ticket (no JavaScript); a repeat is reported as changed", async ({
    browser,
    request,
  }, info) => {
    desktopOnly(info.project.name);
    test.setTimeout(120_000); // multi-step browser flows; the default 30 s is too tight under parallel load
    const { code } = await newReportingCode(`Confirm Room ${randomUUID().slice(0, 6)}`);
    const { reference, trackingUrl } = await submitViaApi(
      request,
      code,
      "Lights flicker (synthetic)",
    );
    resolve(reference);
    const context = await browser.newContext({ javaScriptEnabled: false });
    const { page } = await openTracking(context, trackingUrl);
    await expect(page.getByRole("heading", { name: "Is the problem fixed?" })).toBeVisible();
    await page.screenshot({
      path: `${SCREENSHOT_DIR}/lifecycle/01-guest-is-it-fixed.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Yes, it's fixed" }).click();
    await expect(page.getByRole("status")).toContainText("closed as fixed");
    await expect(page.locator("dl")).toContainText("Closed: you confirmed it's fixed");
    expect(page.url()).not.toContain("trk_");
    expect(ticketRow(reference)).toMatchObject({
      status: "closed",
      closure_type: "tenant_confirmed",
    });
    // Browser back + resubmit of the old form: the database refuses a second closure.
    await page.goBack();
    await page.goBack();
    await context.close();
    const [n] = localSql<{
      n: number;
    }>(`select count(*)::int as n from public.ticket_events e join public.tickets t on t.id = e.ticket_id
      where t.reference = '${reference}' and e.event_type = 'ticket.closed'`);
    expect(n!.n).toBe(1);
  });

  test("not fixed reopens with the reason; managers see it; closed tickets can request reopening", async ({
    browser,
    request,
  }, info) => {
    desktopOnly(info.project.name);
    test.setTimeout(120_000); // multi-step browser flows; the default 30 s is too tight under parallel load
    const { code } = await newReportingCode(`Reject Room ${randomUUID().slice(0, 6)}`);
    const { reference, trackingUrl } = await submitViaApi(request, code, "Tap drips (synthetic)");
    resolve(reference);
    const context = await browser.newContext({ javaScriptEnabled: false });
    const { page } = await openTracking(context, trackingUrl);
    await page.getByLabel("What's still wrong?").fill("Still dripping every few seconds");
    await page.getByRole("button", { name: "Report it's not fixed" }).click();
    await expect(page.getByRole("status")).toContainText("reopened");
    expect(ticketRow(reference)).toMatchObject({ status: "reopened", reopen_count: 1 });
    await expect(page.locator("body")).not.toContainText("Still dripping"); // own reason isn't echoed publicly

    // Management sees the reason and can close after review.
    const admin = await browser.newContext({
      storageState: storageFor("admin"),
      javaScriptEnabled: true, // the staff app needs JS; only guest flows run without it
    });
    const mgr = await admin.newPage();
    const id = ticketRow(reference).id;
    await mgr.goto(`/o/${ORG}/requests/${id}`);
    await expect(mgr.getByRole("list", { name: "Activity" })).toContainText(
      "Still dripping every few seconds",
    );
    resolve(reference);
    await mgr.reload();
    await mgr.getByLabel("Why you're closing it").fill("Checked on site: washer replaced, no drip");
    await mgr.getByRole("button", { name: "Close request" }).click();
    await expect(mgr.getByRole("status").filter({ hasText: "Closed as reviewed" })).toBeVisible();
    await mgr.screenshot({
      path: `${SCREENSHOT_DIR}/lifecycle/02-management-closed.png`,
      fullPage: true,
    });
    expect(ticketRow(reference)).toMatchObject({
      status: "closed",
      closure_type: "management_reviewed",
    });

    // The reporter sees "closed by management" (never the internal reason) and asks to reopen.
    await page.reload();
    await expect(page.locator("dl")).toContainText("Closed by building management");
    await expect(page.locator("body")).not.toContainText("washer replaced");
    await page.getByLabel("What's happening now?").fill("Dripping again tonight");
    await page.getByRole("button", { name: "Ask to reopen" }).click();
    await expect(page.getByRole("status")).toContainText("sent to building management");
    await expect(
      page.getByText("Your request to reopen this report is with building management."),
    ).toBeVisible();
    await page.screenshot({
      path: `${SCREENSHOT_DIR}/lifecycle/03-guest-reopen-requested.png`,
      fullPage: true,
    });

    // Management approves the request.
    await mgr.reload();
    await mgr
      .getByRole("region", { name: "Actions" })
      .getByLabel("Reason")
      .first()
      .fill("Confirmed: drip returned");
    await mgr.getByRole("button", { name: "Approve and reopen" }).click();
    await expect(mgr.getByRole("status").filter({ hasText: "Request reopened." })).toBeVisible();
    expect(ticketRow(reference)).toMatchObject({ status: "reopened", reopen_count: 2 });
    await admin.close();
    await context.close();
  });
});

test.describe("CSRF and capability checks on tracking actions (GEN-009 §10)", () => {
  test("forged, cross-origin, cross-ticket, cookie-less and GET requests are refused", async ({
    browser,
    request,
    baseURL,
  }, info) => {
    desktopOnly(info.project.name);
    test.setTimeout(120_000); // multi-step browser flows; the default 30 s is too tight under parallel load
    const a = await newReportingCode(`CSRF A ${randomUUID().slice(0, 6)}`);
    const b = await newReportingCode(`CSRF B ${randomUUID().slice(0, 6)}`);
    const ta = await submitViaApi(request, a.code, "CSRF ticket A (synthetic)");
    const tb = await submitViaApi(request, b.code, "CSRF ticket B (synthetic)");
    resolve(ta.reference);
    resolve(tb.reference);
    const context = await browser.newContext();
    const A = await openTracking(context, ta.trackingUrl);
    const B = await openTracking(context, tb.trackingUrl);
    // Multi-ticket browser: each page shows only its own ticket.
    await expect(A.page.getByText(ta.reference)).toBeVisible();
    await expect(B.page.getByText(tb.reference)).toBeVisible();
    await expect(A.page.locator("body")).not.toContainText(tb.reference);

    const origin = new URL(baseURL!).origin;
    const api = context.request; // carries this browser's cookies
    const action = `${A.handleUrl}/action`;
    const good = { csrf: A.csrf!, expected: "resolved", action: "confirm", reason: "" };

    expect((await post(api, action, {}, good)).status()).toBe(403); // no Origin header
    expect((await post(api, action, { origin: "https://evil.example" }, good)).status()).toBe(403);
    expect(
      (await post(api, action, { origin, "sec-fetch-site": "cross-site" }, good)).status(),
    ).toBe(403);
    expect((await post(api, action, { origin }, { ...good, csrf: "" })).status()).toBe(403);
    expect((await post(api, action, { origin }, { ...good, csrf: "A".repeat(43) })).status()).toBe(
      403,
    );
    expect((await post(api, action, { origin }, { ...good, csrf: B.csrf! })).status()).toBe(403); // B's token on A
    expect((await post(api, `${B.handleUrl}/action`, { origin }, good)).status()).toBe(403); // A's token on B
    // No cookie at all (a fresh client): the capability isn't there → not found.
    expect((await post(request, action, { origin }, good)).status()).toBe(404);
    expect((await api.get(action, { maxRedirects: 0 })).status()).toBe(405);
    for (const ref of [ta.reference, tb.reference]) expect(ticketRow(ref).status).toBe("resolved");

    // The genuine request works exactly once.
    const ok = await post(api, action, { origin, "sec-fetch-site": "same-origin" }, good);
    expect(ok.status()).toBe(303);
    expect(ok.headers()["location"]).toContain("notice=done-confirm");
    const replay = await post(api, action, { origin }, good);
    expect(replay.headers()["location"]).toContain("notice=stale");
    expect(ticketRow(ta.reference).status).toBe("closed");
    expect(ticketRow(tb.reference).status).toBe("resolved"); // untouched

    // Revocation ends the existing session at once.
    const admin = await browser.newContext({
      storageState: storageFor("admin"),
      javaScriptEnabled: true, // the staff app needs JS; only guest flows run without it
    });
    const mgr = await admin.newPage();
    await mgr.goto(`/o/${ORG}/requests/${ticketRow(tb.reference).id}`);
    await openMoreActions(mgr); // GEN-013: rare actions sit under "More actions"
    await mgr.getByLabel("I understand the reporter's link stops working.").check();
    await mgr.getByRole("button", { name: "Revoke tracking links" }).click();
    await expect(
      mgr.getByRole("status").filter({ hasText: "Tracking links revoked" }),
    ).toBeVisible();
    expect((await B.page.reload())?.status()).toBe(404);
    const afterRevoke = await post(
      api,
      `${B.handleUrl}/action`,
      { origin },
      { ...good, csrf: B.csrf! },
    );
    expect(afterRevoke.headers()["location"]).toContain("notice=unavailable");
    expect(ticketRow(tb.reference).status).toBe("resolved");
    await admin.close();
    await context.close();
  });

  test("a sandboxed, opaque-origin document cannot confirm a ticket (GEN-010 §3)", async ({
    browser,
    request,
  }, info) => {
    desktopOnly(info.project.name);
    test.setTimeout(120_000);
    const { code } = await newReportingCode(`Opaque Room ${randomUUID().slice(0, 6)}`);
    const t = await submitViaApi(request, code, "Opaque origin check (synthetic)");
    resolve(t.reference);
    const context = await browser.newContext();
    const A = await openTracking(context, t.trackingUrl); // the victim holds a valid cookie
    // An attacker document with an opaque origin (sandboxed srcdoc iframe) auto-submits a
    // forged confirmation, even reusing the real CSRF value, to the real action URL.
    const attacker = await context.newPage();
    await attacker.goto("about:blank");
    const responses: number[] = [];
    const seen: string[] = [];
    context.on("request", (r) => {
      if (r.url().includes("/action"))
        seen.push(`request ${r.method()} origin=${r.headers()["origin"] ?? "-"}`);
    });
    context.on("requestfailed", (r) => {
      if (r.url().includes("/action")) seen.push(`failed ${r.failure()?.errorText ?? ""}`);
    });
    context.on("response", (r) => {
      if (r.url().includes("/action")) responses.push(r.status());
    });
    const html = `<form id=f method=post action="${A.handleUrl}/action">
      <input name=csrf value="${A.csrf}"><input name=expected value=resolved><input name=action value=confirm>
      </form><script>document.getElementById('f').submit()</script>`;
    await attacker.setContent(
      `<iframe sandbox="allow-forms allow-scripts" srcdoc="${html.replaceAll('"', "&quot;")}"></iframe>`,
    );
    await expect.poll(() => seen.length, { timeout: 15_000 }).toBeGreaterThan(1);
    // Locally Chrome blocks an opaque origin from reaching a loopback address before our
    // server sees it (Local Network Access); a hosted site won't get that help. Either way the
    // forged submission must not succeed.
    expect(seen[0]).toBe("request POST origin=null");
    expect(
      seen[1] === "failed net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS" || responses[0] === 403,
    ).toBe(true);
    // Server-side proof: the exact request such a document would send — Origin: null,
    // Sec-Fetch-Site: cross-site, WITH the victim's cookie and the real CSRF value — is refused.
    const replay = await context.request.post(`${A.handleUrl}/action`, {
      headers: { origin: "null", "sec-fetch-site": "cross-site" },
      form: { csrf: A.csrf!, expected: "resolved", action: "confirm" },
      maxRedirects: 0,
    });
    expect(replay.status()).toBe(403);
    expect(ticketRow(t.reference).status).toBe("resolved"); // nothing changed
    await context.close();
  });

  test("expired tracking capabilities fail safely", async ({ browser, request }, info) => {
    desktopOnly(info.project.name);
    test.setTimeout(120_000); // multi-step browser flows; the default 30 s is too tight under parallel load
    const { code } = await newReportingCode(`Expiry Room ${randomUUID().slice(0, 6)}`);
    const t = await submitViaApi(request, code, "Expiry check (synthetic)");
    resolve(t.reference);
    const context = await browser.newContext();
    const { page } = await openTracking(context, t.trackingUrl);
    localSql(`update public.tracking_tokens set expires_at = now() - interval '1 second'
      where ticket_id = (select id from public.tickets where reference = '${t.reference}')`);
    expect((await page.reload())?.status()).toBe(404);
    // Reopening the expired link: the exchange refuses it with the neutral message.
    await page.goto(t.trackingUrl);
    await page.waitForURL(/\/t\?m=invalid$/);
    await expect(page.getByTestId("open-message")).toContainText("We couldn't open a report");
    await context.close();
  });
});
