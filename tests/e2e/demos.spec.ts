/**
 * Demo scenarios 001 and 002, run serially (they share the demo organisation).
 *
 * Demo Scenario 001 — "The Broken AC" (GEN-007 §15), automated with screenshots.
 * Uses scripts/demo.ts with per-run synthetic passwords (memory only). Desktop project only;
 * the occupant uses a phone-sized context.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

import { expect, test } from "@playwright/test";

import { localSql } from "../../scripts/lib/local-supabase";

import { DEMO, ensureDemoTeam, setupDemo } from "../../scripts/demo";
import { openComposer, PASSWORD, SCREENSHOT_DIR } from "./fixtures";

const shot = (name: string) => `${SCREENSHOT_DIR}/demo-001/${name}.png`;

test.describe.configure({ mode: "serial" });

test("Demo 001 — The Broken AC", async ({ browser }, info) => {
  test.skip(
    !info.project.name.startsWith("desktop"),
    "The demo runs once (desktop manager, phone occupant).",
  );
  test.setTimeout(180_000);
  // Fresh demo data (the scenario expects a clean database: `pnpm db:reset`).
  const exists =
    localSql(`select 1 from public.organizations where slug = '${DEMO.org}'`).length > 0;
  test.skip(exists, "Demo organisation already exists — run `pnpm db:reset` first.");
  await setupDemo({ password: PASSWORD });

  // 1. Sign in as the authorised property manager.
  const manager = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await manager.newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(DEMO.manager);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.screenshot({ path: shot("01-sign-in") });
  await page.getByRole("button", { name: "Sign in" }).click();

  // 2. Select the demonstration building.
  await expect(page.getByRole("heading", { level: 1, name: "Buildings" })).toBeVisible();
  await page.screenshot({ path: shot("02-buildings"), fullPage: true });
  await page.getByRole("link", { name: DEMO.building }).click();

  // 3. Open Office 204.
  await page.getByRole("link", { name: DEMO.space }).click();
  await expect(page.getByRole("heading", { level: 1, name: DEMO.space })).toBeVisible();
  await page.screenshot({ path: shot("03-office-204"), fullPage: true });

  // 4. Generate and preview its QR signage.
  await page.getByRole("button", { name: "Create reporting code" }).click();
  await expect(page.getByText(/New sign ready/)).toBeVisible();
  await page
    .getByRole("article", { name: "Report a maintenance problem" })
    .scrollIntoViewIfNeeded();
  // Evidence must not contain readable bearer tokens: mask the printed address text.
  await page.screenshot({
    path: shot("04-qr-sign-preview"),
    fullPage: true,
    mask: [page.getByTestId("sign-url")],
  });
  const reportUrl = (await page.getByTestId("sign-url").textContent())!.trim();

  // 5. Open the guest page as an unauthenticated occupant (phone).
  const occupant = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    extraHTTPHeaders: { "x-test-client-ip": "10.204.0.1" },
  });
  const phone = await occupant.newPage();
  await phone.goto(reportUrl);
  await expect(phone.getByText(`${DEMO.floor} · ${DEMO.space}`)).toBeVisible();
  await expect(phone.locator("body")).not.toContainText(DEMO.tenant); // no private tenant identity
  await phone.screenshot({ path: shot("05-guest-location"), fullPage: true });

  // 6. Report a broken air conditioner (anonymously).
  await phone.getByRole("radio", { name: "Air conditioning and ventilation" }).check();
  const description =
    "The air conditioner in Office 204 is blowing warm air and making a rattling noise.";
  await phone.getByLabel("Describe the problem").fill(description);
  await phone.getByRole("button", { name: "Review report" }).click();
  await phone.screenshot({ path: shot("06-guest-review"), fullPage: true });

  // 10 (shown here). The first send loses its response; the retry returns the same report.
  let dropped = false;
  await phone.route("**/submit", async (route) => {
    if (!dropped) {
      dropped = true;
      await route.fetch();
      await route.abort("connectionreset");
    } else {
      await route.continue();
    }
  });
  await phone.getByRole("button", { name: "Send report" }).click();
  await expect(phone.getByText(/may not have been sent/)).toBeVisible();
  await phone.screenshot({ path: shot("10a-retry-after-lost-response"), fullPage: true });
  await phone.getByRole("button", { name: "Send report" }).click();

  // 7. Receive a reference and tracking link.
  await expect(phone.getByRole("heading", { name: /Report received/ })).toBeVisible();
  const reference = (await phone.getByTestId("reference").textContent())!.trim();
  const trackingUrl = (await phone.getByTestId("tracking-url").textContent())!.trim();
  await phone.screenshot({
    path: shot("07-guest-confirmation"),
    fullPage: true,
    mask: [phone.getByTestId("tracking-url")],
  });
  const count = localSql<{ n: number }>(
    `select count(*)::int as n from public.tickets where description = '${description}'`,
  );
  expect(count[0]!.n).toBe(1); // 10. no duplicate despite the retry
  await phone.goto(trackingUrl);
  await expect(phone.getByText(reference)).toBeVisible();
  await phone.screenshot({ path: shot("07b-guest-tracking"), fullPage: true });

  // 8. Verify the ticket in the correct management workspace.
  await page.getByRole("link", { name: /Back to building/ }).click();
  await page.getByRole("link", { name: "View reports" }).click();
  const item = page.getByRole("row").filter({ hasText: reference }); // requests inbox (GEN-008)
  await expect(item).toContainText("Air conditioning and ventilation");
  await expect(item).toContainText(`${DEMO.floor} · ${DEMO.space}`);
  await expect(item).toContainText(description);
  await page.screenshot({ path: shot("08-management-receipt"), fullPage: true });

  // 9. Another organisation's staff cannot see it.
  const other = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const otherPage = await other.newPage();
  await otherPage.goto("/sign-in");
  await otherPage.getByLabel("Email").fill(DEMO.otherStaff);
  await otherPage.getByLabel("Password").fill(PASSWORD);
  await otherPage.getByRole("button", { name: "Sign in" }).click();
  await expect(otherPage.getByRole("heading", { level: 1, name: "Buildings" })).toBeVisible();
  await expect(otherPage.locator("body")).not.toContainText(DEMO.building);
  const denied = await otherPage.goto(`/o/${DEMO.org}`);
  expect(denied?.status()).toBe(404);
  await otherPage.screenshot({ path: shot("09-other-organisation-denied"), fullPage: true });

  await Promise.all([manager.close(), occupant.close(), other.close()]);
});

/**
 * Demo Scenario 002 — "From complaint to repair" (GEN-008 §18). Continues in the demo
 * organisation (created by Demo 001 or by `node scripts/demo.ts setup`). Desktop manager,
 * phone-sized guest and technician. Nothing here marks the ticket tenant-confirmed or closed.
 */
test("Demo 002 — From complaint to repair", async ({ browser }, info) => {
  test.skip(!info.project.name.startsWith("desktop"), "The demo runs once.");
  test.setTimeout(240_000);
  if (localSql(`select 1 from public.organizations where slug = '${DEMO.org}'`).length === 0) {
    await setupDemo({ password: PASSWORD });
  }
  await ensureDemoTeam({ password: PASSWORD });
  const shot2 = (name: string) => `${SCREENSHOT_DIR}/demo-002/${name}.png`;
  const phoneSize = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

  // A fresh reporting code for Office 204 (same hashing as the app; raw value in memory only).
  const raw = `loc_${randomBytes(32).toString("base64url")}`;
  const hash = createHash("sha256").update(raw).digest("hex");
  localSql(`
    update public.location_tokens set status = 'revoked', revoked_at = now()
    where status = 'active' and space_id = (select s.id from public.spaces s join public.organizations o on o.id = s.organization_id
                                            where o.slug = '${DEMO.org}' and s.name = '${DEMO.space}')`);
  localSql(`
    insert into public.location_tokens (organization_id, building_id, space_id, token_hash)
    select s.organization_id, s.building_id, s.id, '\\x${hash}'::bytea from public.spaces s
    join public.organizations o on o.id = s.organization_id where o.slug = '${DEMO.org}' and s.name = '${DEMO.space}'`);

  // 1. A guest reports a broken AC using the location QR code.
  const guest = await browser.newContext(phoneSize);
  const phone = await guest.newPage();
  const description = `The AC in ${DEMO.space} is blowing warm air (demo 002 ${randomBytes(3).toString("hex")}).`;
  await phone.goto(`/r/${raw}`);
  await phone.getByRole("radio", { name: "Air conditioning and ventilation" }).check();
  await phone.getByLabel("Describe the problem").fill(description);
  await phone.getByRole("button", { name: "Review report" }).click();
  await phone.getByRole("button", { name: "Send report" }).click();
  await expect(phone.getByRole("heading", { name: /Report received/ })).toBeVisible();
  const reference = (await phone.getByTestId("reference").textContent())!.trim();
  const trackingUrl = (await phone.getByTestId("tracking-url").textContent())!.trim();
  await phone.screenshot({
    path: shot2("01-guest-report-received"),
    fullPage: true,
    mask: [phone.getByTestId("tracking-url")],
  });

  // 2. The request appears in management's inbox.
  const manager = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await manager.newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(DEMO.manager);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Requests" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Requests" })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: reference });
  await expect(row).toContainText("New");
  await page.screenshot({ path: shot2("02-management-inbox"), fullPage: true });
  await row.getByRole("link", { name: reference }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(reference);
  const ticketUrl = page.url();

  // 3. Management acknowledges the request.
  await page.getByRole("button", { name: "Acknowledge" }).click();
  await expect(page.getByText("Request acknowledged.")).toBeVisible();

  // 4. Management sets priority and assigns an eligible technician.
  await page.getByLabel("Priority", { exact: true }).selectOption("high");
  await page.getByRole("button", { name: "Save priority" }).click();
  await expect(page.getByText("Priority saved.")).toBeVisible();
  await page.getByLabel("Person or contractor").selectOption({ label: DEMO.technicianName });
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();
  await expect(page.locator("main")).toContainText(DEMO.technicianName);
  await page.screenshot({ path: shot2("03-acknowledged-and-assigned"), fullPage: true });

  // 5. The technician signs in and views the assignment (phone).
  const techContext = await browser.newContext(phoneSize);
  const tech = await techContext.newPage();
  await tech.goto("/sign-in");
  await tech.getByLabel("Email").fill(DEMO.technician);
  await tech.getByLabel("Password").fill(PASSWORD);
  await tech.getByRole("button", { name: "Sign in" }).click();
  // Technicians land on their own work list after sign-in (no setup screens).
  await tech.waitForURL(new RegExp(`/o/${DEMO.org}/work$`));
  await expect(tech.getByRole("heading", { level: 1, name: "My work" })).toBeVisible();
  await expect(tech.getByRole("link", { name: reference })).toBeVisible();
  await tech.screenshot({ path: shot2("04-technician-my-work"), fullPage: true });
  await tech.getByRole("link", { name: reference }).click();
  await expect(tech.locator("main")).toContainText(description);
  await expect(tech.locator("main")).not.toContainText(DEMO.tenant); // no tenant information

  // 6. The technician starts work.
  await tech.getByRole("button", { name: "Start work" }).click();
  await expect(tech.getByText("Work started.")).toBeVisible();

  // 7. The technician adds an internal note and suggests a public update.
  const internal = "Compressor start capacitor failed; replacement part ordered (internal).";
  await openComposer(tech, "Add internal note");
  await tech.getByLabel("Internal note", { exact: true }).fill(internal);
  await tech.getByRole("button", { name: "Add note" }).click();
  await expect(tech.getByText("Note added.")).toBeVisible();
  await openComposer(tech, "Suggest an update for the reporter");
  await tech
    .getByLabel("Update text", { exact: true })
    .fill("A replacement part has been ordered.");
  await tech.getByRole("button", { name: "Send suggestion" }).click();
  await expect(tech.getByText("Suggestion sent to building management.")).toBeVisible();
  await tech.screenshot({ path: shot2("05-technician-working"), fullPage: true });

  // 8. Management publishes a safe public update (from the suggestion).
  await page.goto(ticketUrl);
  const review = page.getByRole("region", { name: "Review and publish" });
  await expect(review.getByLabel("Update text")).toHaveValue(
    "A replacement part has been ordered.",
  );
  await review
    .getByLabel("Update text")
    .fill("A replacement part has been ordered. We expect to finish tomorrow.");
  await review.getByRole("button", { name: "Publish update" }).click();
  await expect(page.getByText("Update published.")).toBeVisible();
  await page.screenshot({ path: shot2("06-management-published-update"), fullPage: true });

  // 9. The guest sees the approved status and update — never the internal note.
  await phone.goto(trackingUrl);
  expect(phone.url()).not.toContain("trk_");
  await expect(phone.locator("dl")).toContainText("Work in progress");
  await expect(phone.getByText("We expect to finish tomorrow.")).toBeVisible();
  await expect(phone.locator("body")).not.toContainText("capacitor");
  await expect(phone.locator("body")).not.toContainText(DEMO.technicianName);
  await phone.screenshot({ path: shot2("07-guest-tracking-update"), fullPage: true });

  // 10. The technician records a resolution.
  await tech.reload();
  await tech
    .getByLabel("What was done")
    .fill("Replaced the start capacitor; cooling verified at 18 °C.");
  await tech.getByRole("button", { name: "Mark as resolved" }).click();
  await expect(tech.getByText("Resolution recorded.")).toBeVisible();
  await tech.screenshot({ path: shot2("08-technician-resolved"), fullPage: true });

  // 11. Management reviews the resulting activity history (resolved, NOT closed or confirmed).
  await page.goto(ticketUrl);
  await expect(page.locator("main")).toContainText("Resolved");
  const ticketId = ticketUrl.split("/").pop()!.split("?")[0]!;
  const [stored] = localSql<{ status: string }>(
    `select status from public.tickets where id = '${ticketId}'`,
  );
  expect(stored!.status).toBe("resolved"); // resolved, not closed: no automatic closure
  const timeline = page.getByRole("list", { name: "Activity" });
  for (const entry of [
    "Request reported",
    "Status changed",
    "Priority changed",
    "Assigned",
    "Internal note",
    "Update suggested",
    "Update published",
    "Resolution recorded",
  ]) {
    await expect(timeline).toContainText(entry);
  }
  await expect(timeline).not.toContainText(/closed|confirmed/i); // no automatic closure
  await page.screenshot({ path: shot2("09-management-activity-history"), fullPage: true });
  await phone.reload();
  await expect(phone.locator("dl")).toContainText("Reported as fixed");

  // 12. Another organisation's staff cannot access any part of the ticket.
  const other = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const otherPage = await other.newPage();
  await otherPage.goto("/sign-in");
  await otherPage.getByLabel("Email").fill(DEMO.otherStaff);
  await otherPage.getByLabel("Password").fill(PASSWORD);
  await otherPage.getByRole("button", { name: "Sign in" }).click();
  await expect(otherPage.getByRole("heading", { level: 1, name: "Buildings" })).toBeVisible();
  for (const path of [
    `/o/${DEMO.org}/requests/${ticketId}`,
    `/o/${DEMO.org}/work/${ticketId}`,
    `/o/${DEMO.org}/requests`,
  ]) {
    expect((await otherPage.goto(path))?.status()).toBe(404);
  }
  await otherPage.screenshot({ path: shot2("10-other-organisation-denied"), fullPage: true });

  await Promise.all([guest.close(), manager.close(), techContext.close(), other.close()]);
});

// ---------------------------------------------------------------------------------------------
// Demo Scenario 003 — "The complete resolution loop" (GEN-009 §17), plus a separate
// management-reviewed closure. Local notifications are delivered by running the worker once
// and verified in Mailpit (http://127.0.0.1:54324). Nothing here is a live service.
// ---------------------------------------------------------------------------------------------
const MAILPIT = "http://127.0.0.1:54324";

/** Runs the local notification worker once (restricted DB login; Mailpit on loopback only). */
function deliverNotifications() {
  const r = spawnSync("pnpm", ["-s", "notify:worker", "--once"], {
    encoding: "utf8",
    timeout: 60_000,
  });
  if (r.status !== 0) throw new Error(`notification worker failed: ${r.stderr.slice(0, 200)}`);
  return r.stdout;
}

async function mail(subject: string, to: string) {
  const res = await fetch(
    `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`subject:"${subject}" to:${to}`)}`,
  );
  return ((await res.json()) as { messages: { ID: string; Subject: string }[] }).messages;
}

async function signIn(page: import("@playwright/test").Page, email: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("Demo 003 — The complete resolution loop", async ({ browser }, info) => {
  test.skip(!info.project.name.startsWith("desktop"), "The demo runs once.");
  test.setTimeout(300_000);
  if (localSql(`select 1 from public.organizations where slug = '${DEMO.org}'`).length === 0) {
    await setupDemo({ password: PASSWORD });
  }
  await ensureDemoTeam({ password: PASSWORD });
  const shot3 = (name: string) => `${SCREENSHOT_DIR}/demo-003/${name}.png`;
  const phoneSize = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const reporterEmail = `demo.reporter.${randomBytes(3).toString("hex")}@example.test`;

  // 1. Generate a reprintable QR sign, then reprint the SAME sign.
  const manager = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await manager.newPage();
  await signIn(page, DEMO.manager);
  await page.getByRole("link", { name: DEMO.building }).click();
  await page.getByRole("link", { name: DEMO.space }).click();
  const replace = page.getByRole("button", { name: "Replace code and print a new sign" });
  // Wait for the panel (streamed) before deciding: isVisible() doesn't wait.
  await expect(
    page.getByRole("button", {
      name: /^(Replace code and print a new sign|Create reporting code)$/,
    }),
  ).toBeVisible();
  if (await replace.isVisible()) {
    await page.getByLabel("I understand the current printed sign will stop working").check();
    await replace.click();
  } else {
    await page.getByRole("button", { name: "Create reporting code" }).click();
  }
  const signUrl = (await page.getByTestId("sign-url").textContent())!.trim();
  await page.reload();
  await page.getByRole("button", { name: "Reprint this sign" }).click();
  await expect(page.getByText("Sign ready to reprint")).toBeVisible();
  expect((await page.getByTestId("sign-url").textContent())!.trim()).toBe(signUrl); // same code
  await page.screenshot({
    path: shot3("01-reprint-same-sign"),
    fullPage: true,
    mask: [page.getByTestId("sign-url")],
  });

  // 2–3. A guest reports (with an email for updates) and receives confirmation and tracking.
  const guest = await browser.newContext(phoneSize);
  const phone = await guest.newPage();
  await phone.goto(signUrl);
  await phone.getByRole("radio", { name: "Air conditioning and ventilation" }).check();
  await phone
    .getByLabel("Describe the problem")
    .fill("The AC in Office 204 is blowing warm air again (demo 003).");
  // Contact fields belong to the edit step (they're hidden on the review step).
  await phone.getByLabel("Email").fill(reporterEmail);
  await phone.getByRole("button", { name: "Review report" }).click();
  await phone.getByRole("button", { name: "Send report" }).click();
  await expect(phone.getByRole("heading", { name: /Report received/ })).toBeVisible();
  const reference = (await phone.getByTestId("reference").textContent())!.trim();
  const trackingUrl = (await phone.getByTestId("tracking-url").textContent())!.trim();
  await phone.screenshot({
    path: shot3("02-guest-confirmation"),
    fullPage: true,
    mask: [phone.getByTestId("tracking-url")],
  });

  // 4–5. Management reviews and assigns the technician.
  await page.getByRole("link", { name: "Requests" }).click();
  await page
    .getByRole("row")
    .filter({ hasText: reference })
    .getByRole("link", { name: reference })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(reference); // navigation done
  const ticketUrl = page.url().split("?")[0]!;
  await page.getByRole("button", { name: "Acknowledge" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Request acknowledged." })).toBeVisible();
  await page.getByLabel("Person or contractor").selectOption({ label: DEMO.technicianName });
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();

  // 6. The local assignment notification is delivered to the technician.
  deliverNotifications();
  expect(await mail(`Assigned to you: ${reference}`, DEMO.technician)).toHaveLength(1);
  const inbox = await manager.newPage();
  await inbox.goto(`${MAILPIT}/`);
  await inbox.getByText(`Assigned to you: ${reference}`).first().click();
  await expect(inbox.getByText(/has been assigned to you/).first()).toBeVisible();
  await inbox.screenshot({ path: shot3("03-assignment-notification-mailpit") });
  await inbox.close();

  // 7. The technician starts work and records progress.
  const techContext = await browser.newContext(phoneSize);
  const tech = await techContext.newPage();
  await signIn(tech, DEMO.technician);
  await tech.waitForURL(new RegExp(`/o/${DEMO.org}/work$`));
  await tech.getByRole("link", { name: reference }).click();
  await expect(tech.getByRole("heading", { level: 1 })).toContainText(reference);
  const techUrl = tech.url().split("?")[0]!;
  await tech.getByRole("button", { name: "Start work" }).click();
  await expect(tech.getByRole("status").filter({ hasText: "Work started." })).toBeVisible();
  await openComposer(tech, "Add internal note");
  await tech
    .getByLabel("Internal note", { exact: true })
    .fill("Refrigerant low; leak found at the flare joint (internal).");
  await tech.getByRole("button", { name: "Add note" }).click();
  await expect(tech.getByRole("status").filter({ hasText: "Note added." })).toBeVisible();

  // 8–9. Management publishes an occupant update; the reporter's notification is delivered.
  await page.goto(ticketUrl);
  await openComposer(page, "Publish occupant update");
  await page
    .getByRole("region", { name: "Publish update for the reporter" })
    .getByLabel("Update text")
    .fill("A technician is repairing the unit today.");
  await page.getByRole("button", { name: "Publish update" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Update published." })).toBeVisible();
  deliverNotifications();
  const updateMail = await mail(`Update on your report ${reference}`, reporterEmail);
  expect(updateMail).toHaveLength(1);
  const body = (await (await fetch(`${MAILPIT}/api/v1/message/${updateMail[0]!.ID}`)).json()) as {
    Text: string;
  };
  expect(body.Text).toContain("A technician is repairing the unit today.");
  expect(body.Text).not.toContain("flare joint"); // internal note never reaches the occupant

  // 10. First resolution.
  await tech.goto(techUrl);
  await tech
    .getByLabel("What was done", { exact: true })
    .fill("Tightened the flare joint and recharged refrigerant.");
  await tech.getByRole("button", { name: "Mark as resolved" }).click();
  await expect(tech.getByRole("status").filter({ hasText: "Resolution recorded." })).toBeVisible();

  // 11. The guest rejects the first resolution on the tracking page.
  await phone.goto(trackingUrl);
  await expect(phone.getByRole("heading", { name: "Is the problem fixed?" })).toBeVisible();
  await phone.getByLabel("What's still wrong?").fill("Cool for an hour, then warm air again.");
  await phone.getByRole("button", { name: "Report it's not fixed" }).click();
  await expect(phone.getByRole("status")).toContainText("reopened");
  await phone.screenshot({ path: shot3("04-guest-rejected-first-resolution"), fullPage: true });

  // 12–13. Work continues (same assignee) and a second resolution is recorded.
  await tech.goto(techUrl);
  await tech.getByRole("button", { name: "Start work" }).click();
  await expect(tech.getByRole("status").filter({ hasText: "Work started." })).toBeVisible();
  await tech
    .getByLabel("What was done", { exact: true })
    .fill("Replaced the leaking flare fitting; stable for two hours.");
  await tech.getByRole("button", { name: "Mark as resolved" }).click();
  await expect(tech.getByRole("status").filter({ hasText: "Resolution recorded." })).toBeVisible();

  // 14. The guest confirms the issue is fixed.
  await phone.reload();
  await phone.getByRole("button", { name: "Yes, it's fixed" }).click();
  await expect(phone.locator("dl")).toContainText("Closed: you confirmed it's fixed");
  await phone.screenshot({ path: shot3("05-guest-confirmed-fixed"), fullPage: true });

  // 15. Tenant-confirmed closure and the complete audit history.
  await page.goto(ticketUrl);
  await expect(page.getByRole("region", { name: "Closure" })).toContainText(
    "Confirmed fixed by the occupant",
  );
  await expect(page.getByRole("region", { name: "Closure" })).toContainText("1"); // reopened once
  const timeline = page.getByRole("list", { name: "Activity" });
  for (const entry of [
    "Request reported",
    "Assigned",
    "Internal note",
    "Update published",
    "Resolution recorded",
    "Resolution not accepted",
    "Closed",
  ]) {
    await expect(timeline).toContainText(entry);
  }
  await expect(timeline).toContainText(DEMO.technicianName); // staff names in management history
  await page.screenshot({
    path: shot3("06-management-audit-history"),
    fullPage: true,
    mask: [page.getByRole("region", { name: "Reporter contact" })], // evidence: no contact details
  });
  const [stored] = localSql<{ status: string; closure: string; by: string; reopens: number }>(
    `select status::text as status, closure_type::text as closure, closed_by_kind as by, reopen_count as reopens from public.tickets where reference = '${reference}'`,
  );
  expect(stored).toEqual({
    status: "closed",
    closure: "tenant_confirmed",
    by: "guest",
    reopens: 1,
  });

  // 16. Another organisation's staff cannot access any part of it.
  const other = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const otherPage = await other.newPage();
  await signIn(otherPage, DEMO.otherStaff);
  await expect(otherPage.getByRole("heading", { level: 1, name: "Buildings" })).toBeVisible();
  const ticketId = ticketUrl.split("/").pop()!;
  for (const path of [
    `/o/${DEMO.org}/requests/${ticketId}`,
    `/o/${DEMO.org}/work/${ticketId}`,
    `/o/${DEMO.org}/requests`,
  ]) {
    expect((await otherPage.goto(path))?.status()).toBe(404);
  }
  await Promise.all([guest.close(), manager.close(), techContext.close(), other.close()]);
});

test("Demo 003b — Management-reviewed closure (not occupant satisfaction)", async ({
  browser,
}, info) => {
  test.skip(!info.project.name.startsWith("desktop"), "The demo runs once.");
  test.setTimeout(180_000);
  if (localSql(`select 1 from public.organizations where slug = '${DEMO.org}'`).length === 0) {
    await setupDemo({ password: PASSWORD });
  }
  await ensureDemoTeam({ password: PASSWORD });
  const shot3 = (name: string) => `${SCREENSHOT_DIR}/demo-003/${name}.png`;
  const reporterEmail = `demo.closure.${randomBytes(3).toString("hex")}@example.test`;
  const raw = `loc_${randomBytes(32).toString("base64url")}`;
  const hash = createHash("sha256").update(raw).digest("hex");
  localSql(`
    insert into public.location_tokens (organization_id, building_id, space_id, token_hash, public_code)
    select s.organization_id, s.building_id, s.id, '\\x${hash}'::bytea, '${raw}' from public.spaces s
    join public.organizations o on o.id = s.organization_id where o.slug = '${DEMO.org}' and s.name = '${DEMO.space}'`);

  const guest = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const phone = await guest.newPage();
  await phone.goto(`/r/${raw}`);
  await phone.getByRole("radio", { name: "Something else" }).check();
  await phone.getByLabel("Describe the problem").fill("Door closer squeaks loudly (demo 003b).");
  // Contact fields belong to the edit step (they're hidden on the review step).
  await phone.getByLabel("Email").fill(reporterEmail);
  await phone.getByRole("button", { name: "Review report" }).click();
  await phone.getByRole("button", { name: "Send report" }).click();
  const reference = (await phone.getByTestId("reference").textContent())!.trim();
  const trackingUrl = (await phone.getByTestId("tracking-url").textContent())!.trim();
  // The repair is recorded (operator shortcut for the demo), then reviewed by management.
  localSql(
    `update public.tickets set status = 'resolved', resolved_at = now() where reference = '${reference}'`,
  );

  const manager = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await manager.newPage();
  await signIn(page, DEMO.manager);
  await page.getByRole("link", { name: "Requests" }).click();
  await page.getByLabel("Status").selectOption("resolved");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page
    .getByRole("row")
    .filter({ hasText: reference })
    .getByRole("link", { name: reference })
    .click();
  await page
    .getByLabel("Why you're closing it")
    .fill("Checked on site: closer lubricated, no squeak. Occupant not reachable.");
  await page.getByRole("button", { name: "Close request" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Closed as reviewed" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Closure" })).toContainText(
    "Closed after management review",
  );
  await page.screenshot({
    path: shot3("07-management-reviewed-closure"),
    fullPage: true,
    mask: [page.getByRole("region", { name: "Reporter contact" })], // evidence: no contact details
  });

  // The reporter sees "closed by building management" (never the internal reason) and is told by email.
  await phone.goto(trackingUrl);
  await expect(phone.locator("dl")).toContainText("Closed by building management");
  await expect(phone.locator("body")).not.toContainText("Occupant not reachable");
  await phone.screenshot({ path: shot3("08-guest-sees-management-closure"), fullPage: true });
  deliverNotifications();
  const closed = await mail(`Report ${reference} has been closed`, reporterEmail);
  expect(closed).toHaveLength(1);
  const body = (await (await fetch(`${MAILPIT}/api/v1/message/${closed[0]!.ID}`)).json()) as {
    Text: string;
  };
  expect(body.Text).not.toContain("Occupant not reachable");
  const [stored] = localSql<{ closure: string; by: string }>(
    `select closure_type::text as closure, closed_by_kind as by from public.tickets where reference = '${reference}'`,
  );
  expect(stored).toEqual({ closure: "management_reviewed", by: "staff" }); // never tenant_confirmed
  await Promise.all([guest.close(), manager.close()]);
});

// ---------------------------------------------------------------------------------------------
// Demo Scenario 004 — "One incident, multiple occupants" (GEN-010 §18). Guests use the
// lightweight /g page (the intended default). Synthetic offices 205–207 are added next to 204.
// ---------------------------------------------------------------------------------------------
test("Demo 004 — One incident, multiple occupants", async ({ browser }, info) => {
  test.skip(!info.project.name.startsWith("desktop"), "The demo runs once.");
  test.setTimeout(420_000);
  if (localSql(`select 1 from public.organizations where slug = '${DEMO.org}'`).length === 0) {
    await setupDemo({ password: PASSWORD });
  }
  await ensureDemoTeam({ password: PASSWORD });
  const shot4 = (name: string) => `${SCREENSHOT_DIR}/demo-004/${name}.png`;
  const tag = randomBytes(3).toString("hex");
  const offices = [
    `Office 205-${tag}`,
    `Office 206-${tag}`,
    `Office 207-${tag}`,
    `Office 208-${tag}`,
  ];
  const codes: Record<string, string> = {};
  for (const name of offices) {
    const raw = `loc_${randomBytes(32).toString("base64url")}`;
    const hash = createHash("sha256").update(raw).digest("hex");
    localSql(`insert into public.spaces (organization_id, building_id, floor_id, name, kind)
      select s.organization_id, s.building_id, s.floor_id, '${name}', 'office' from public.spaces s
      join public.organizations o on o.id = s.organization_id where o.slug = '${DEMO.org}' and s.name = '${DEMO.space}'`);
    localSql(`insert into public.location_tokens (organization_id, building_id, space_id, token_hash, public_code)
      select s.organization_id, s.building_id, s.id, '\\x${hash}'::bytea, '${raw}' from public.spaces s
      join public.organizations o on o.id = s.organization_id where o.slug = '${DEMO.org}' and s.name = '${name}'`);
    codes[name] = raw;
  }

  // 1. Three independent AC reports from offices on the same floor (+1 unrelated lights report).
  const reports: { office: string; reference: string; tracking: string; email: string }[] = [];
  for (const [i, office] of offices.entries()) {
    const guest = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
    });
    const phone = await guest.newPage();
    const email = `demo4.occupant${i + 1}.${tag}@example.test`;
    await phone.goto(`/g/${codes[office]}`);
    await phone
      .getByRole("radio", {
        name: i < 3 ? "Air conditioning and ventilation" : "Electrical and lighting",
      })
      .check();
    await phone
      .getByLabel("Describe the problem")
      .fill(
        i < 3
          ? `No cooling in ${office.split("-")[0]} (demo 004).`
          : "Ceiling light flickers (demo 004).",
      );
    await phone.getByLabel("Email").fill(email);
    await phone.getByRole("button", { name: "Send report" }).click();
    await expect(phone.getByRole("heading", { name: /Report received/ })).toBeVisible();
    reports.push({
      office,
      email,
      reference: (await phone.getByTestId("reference").textContent())!.trim(),
      tracking: (await phone.getByTestId("tracking-url").textContent())!.trim(),
    });
    if (i === 0)
      await phone.screenshot({
        path: shot4("01-guest-report-lite"),
        fullPage: true,
        mask: [phone.getByTestId("tracking-url")],
      });
    await guest.close();
  }
  const [r1, r2, r3, r4] = reports as [
    (typeof reports)[0],
    (typeof reports)[0],
    (typeof reports)[0],
    (typeof reports)[0],
  ];

  // 2. Each appears independently in the inbox.
  const manager = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await manager.newPage();
  await signIn(page, DEMO.manager);
  await page.getByRole("link", { name: "Requests" }).click();
  for (const r of reports)
    await expect(page.getByRole("row").filter({ hasText: r.reference })).toBeVisible();

  // 3. Group the reports (including, by mistake, the lights report) into one cooling incident.
  for (const r of reports)
    await page
      .getByRole("checkbox", { name: `Select ${r.reference}` })
      .first()
      .check();
  await page.screenshot({ path: shot4("02-inbox-selection"), fullPage: true });
  await page.getByRole("button", { name: "Group selected into incident" }).click();
  await page.getByLabel("Incident title").fill("Level 2 cooling failure");
  await page
    .getByLabel(/Description/)
    .fill("Rooftop chiller tripped; affects Level 2 offices (internal).");
  await page.getByRole("button", { name: "Create incident" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Incident created." })).toBeVisible();
  await expect(page.locator("main")).toContainText("4 reports");
  const incidentUrl = page.url().split("?")[0]!;

  // 13 (early). Unlink the incorrectly grouped lights report — its own history stays intact.
  const unlinkBox = page.locator("details", {
    has: page.locator("summary", { hasText: r4.reference }),
  });
  await unlinkBox.locator("summary").click(); // <details> disclosure for this report only
  await unlinkBox
    .getByLabel("Why it doesn't belong")
    .fill("Different fault: lighting, not cooling");
  await unlinkBox.getByRole("button", { name: "Unlink", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Report unlinked" })).toBeVisible();

  // 4. Incident ownership.
  await page.getByLabel("Owner", { exact: true }).selectOption({ label: DEMO.technicianName });
  await page.getByRole("button", { name: "Save owner" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Owner saved." })).toBeVisible();
  await page.getByRole("button", { name: "Start work on incident" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Work started" })).toBeVisible();

  // 4b (GEN-013C). Explicit bulk acknowledgment: linking changed nothing; the manager selects
  // which waiting reports to acknowledge and must confirm what acknowledging means.
  const ack = page.getByRole("region", { name: "Acknowledge linked reports" });
  await expect(ack).toContainText("does not mean work has started");
  await expect(ack).toContainText("Will be acknowledged (3)");
  for (const r of [r1, r2, r3])
    await expect(ack.getByRole("checkbox", { name: new RegExp(r.reference) })).toBeChecked();
  await ack.getByRole("checkbox", { name: new RegExp(r3.reference) }).uncheck();
  await ack.getByRole("button", { name: "Acknowledge selected reports" }).click();
  await expect(
    ack.getByText("Confirm that you understand what acknowledging means."),
  ).toBeVisible();
  await expect(ack.getByRole("checkbox", { name: new RegExp(r3.reference) })).not.toBeChecked();
  await ack.getByRole("checkbox", { name: /only records that management has seen/ }).check();
  await ack.getByRole("button", { name: "Acknowledge selected reports" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 reports acknowledged." }),
  ).toBeVisible();
  const statusNow = (ref: string) =>
    localSql<{ status: string }>(
      `select status::text from public.tickets where reference = '${ref}'`,
    )[0]!.status;
  expect([statusNow(r1.reference), statusNow(r2.reference), statusNow(r3.reference)]).toEqual([
    "acknowledged",
    "acknowledged",
    "reported",
  ]);
  await expect(page.getByRole("region", { name: "Acknowledge linked reports" })).toContainText(
    "Will be acknowledged (1)",
  );

  // 5. Publish one approved occupant-facing update to the linked reports.
  await expect(page.getByText("Will be added to 3 open linked reports.")).toBeVisible();
  await page
    .getByLabel("Update text")
    .fill("Engineers are repairing the building's cooling system. We expect cooling back by 3 pm.");
  await page.getByRole("button", { name: "Publish to linked reports" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Update published to 3 linked reports." }),
  ).toBeVisible();
  await page.screenshot({ path: shot4("03-incident-published"), fullPage: true });

  // 6. Each tracking page shows the update — and nothing about the incident or other reports.
  const occupant = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
  });
  const op = await occupant.newPage();
  for (const r of [r1, r2, r3]) {
    await op.goto(r.tracking);
    await expect(op.getByText("We expect cooling back by 3 pm.")).toBeVisible();
    const body = (await op.locator("body").textContent()) ?? "";
    for (const other of reports.filter((x) => x !== r)) expect(body).not.toContain(other.reference);
    expect(body).not.toMatch(/Level 2 cooling failure|chiller|incident/i);
  }
  await op.goto(r4.tracking);
  await expect(op.locator("body")).not.toContainText("We expect cooling back by 3 pm."); // unlinked before publication
  await op.goto(r1.tracking);
  await op.screenshot({ path: shot4("04-occupant-sees-own-update"), fullPage: true });

  // 7. One notification per linked occupant, delivered locally.
  deliverNotifications();
  for (const r of [r1, r2, r3])
    expect(await mail(`Update on your report ${r.reference}`, r.email)).toHaveLength(1);
  expect(await mail(`Update on your report ${r4.reference}`, r4.email)).toHaveLength(0);

  // 8–9. Work is assigned per report, then the incident is resolved, explicitly applying the
  // resolution to the eligible linked reports.
  for (const r of [r1, r2, r3]) {
    await page.goto(`/o/${DEMO.org}/requests`);
    await page
      .getByRole("row")
      .filter({ hasText: r.reference })
      .getByRole("link", { name: r.reference })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(r.reference);
    await page.getByLabel("Person or contractor").selectOption({ label: DEMO.technicianName });
    await page.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();
  }
  await page.goto(incidentUrl);
  for (const r of [r1, r2, r3])
    await expect(page.getByRole("checkbox", { name: new RegExp(r.reference) })).toBeChecked();
  await page
    .getByLabel("Resolution note")
    .fill("Chiller compressor contactor replaced; cooling verified on Level 2.");
  await page.screenshot({ path: shot4("05-resolution-preview"), fullPage: true });
  await page.getByRole("button", { name: "Resolve incident and selected reports" }).click();
  for (const r of [r1, r2, r3])
    await expect(page.getByText(`${r.reference}: resolved`)).toBeVisible();

  // 10–12. One occupant confirms, another rejects: only that report reopens.
  await op.goto(r1.tracking);
  await op.getByRole("button", { name: "Yes, it's fixed" }).click();
  await expect(op.locator("dl")).toContainText("Closed: you confirmed it's fixed");
  await op.goto(r2.tracking);
  await op.getByLabel("What's still wrong?").fill("Office is still warm in the afternoon.");
  await op.getByRole("button", { name: "Report it's not fixed" }).click();
  await expect(op.getByRole("status")).toContainText("reopened");
  const statusOf = (ref: string) =>
    localSql<{ s: string }>(
      `select status::text as s from public.tickets where reference = '${ref}'`,
    )[0]!.s;
  expect([
    statusOf(r1.reference),
    statusOf(r2.reference),
    statusOf(r3.reference),
    statusOf(r4.reference),
  ]).toEqual(["closed", "reopened", "resolved", "reported"]);

  // Management reassesses the incident because one report is unresolved.
  await page.goto(incidentUrl);
  await page.getByLabel("Reason").fill("Office reopened: afternoon heat load still too high");
  await page.getByRole("button", { name: "Reassess incident" }).click();
  await expect(page.getByRole("status").filter({ hasText: "reassessed" })).toBeVisible();

  // 14. Complete incident and ticket audit histories.
  const activity = page.getByRole("list", { name: "Incident activity" });
  for (const e of [
    "Incident created",
    "Report linked",
    "Report unlinked",
    "Owner set",
    "Work started",
    "Update published to occupants",
    "Incident resolved",
    "Report resolved by incident",
    "Reassessed",
  ])
    await expect(activity).toContainText(e);
  await page.screenshot({ path: shot4("06-incident-history"), fullPage: true });
  await page.getByRole("link", { name: r2.reference }).click();
  const ticketHistory = page.getByRole("list", { name: "Activity" });
  for (const e of [
    "Update published",
    "Resolution recorded",
    "Resolution not accepted",
    "Added to an incident",
  ])
    await expect(ticketHistory).toContainText(e);
  await expect(ticketHistory).not.toContainText(/\bticket\.[a-z_]+/); // every event has a label
  await expect(page.getByText("Part of incident")).toBeVisible();
  await page.screenshot({
    path: shot4("07-ticket-history"),
    fullPage: true,
    mask: [page.getByRole("region", { name: "Reporter contact" })],
  });

  // 15. Another organisation cannot access the incident or its reports.
  const incidentId = incidentUrl.split("/").pop()!;
  const ticketId = page.url().split("/").pop()!.split("?")[0]!;
  const other = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const otherPage = await other.newPage();
  await signIn(otherPage, DEMO.otherStaff);
  await expect(otherPage.getByRole("heading", { level: 1, name: "Buildings" })).toBeVisible();
  for (const path of [
    `/o/${DEMO.org}/incidents/${incidentId}`,
    `/o/${DEMO.org}/incidents`,
    `/o/${DEMO.org}/requests/${ticketId}`,
  ]) {
    expect((await otherPage.goto(path))?.status()).toBe(404);
  }
  await Promise.all([manager.close(), occupant.close(), other.close()]);
});
