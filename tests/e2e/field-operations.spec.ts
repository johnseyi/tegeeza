/**
 * FIELD-001 G1 to G3 through the real UI: an internal technician without an account or phone,
 * coordinated by a manager. Assignment, communication, acceptance and progress are separate
 * records; the manager stays the actor, the technician is named as the source; the occupant
 * sees no names, channels or internal records. Synthetic data only.
 */
import { randomBytes } from "node:crypto";

import { expect, test } from "@playwright/test";

import { localSql, sqlLiteral } from "../../scripts/lib/local-supabase";
import {
  fixtureIds,
  newReportingCode,
  ORG,
  RUN,
  SCREENSHOT_DIR,
  storageFor,
  submitViaApi,
} from "./fixtures";

test.skip(({ isMobile }) => isMobile, "management workflow: laptop project");

test("a manager coordinates an internal technician who has no account and no phone", async ({
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const ids = await fixtureIds();
  const name = `No Phone Technician ${RUN}-${randomBytes(2).toString("hex")}`;

  // 1. The administrator adds an internal person without an account (no phone, no email).
  const adminCtx = await browser.newContext({ storageState: storageFor("admin") });
  const admin = await adminCtx.newPage();
  await admin.goto(`/o/${ORG}/personnel`);
  const add = admin.locator("section").filter({ hasText: "Add someone without an account" });
  await add.getByLabel("Relationship").selectOption("internal");
  await add.getByLabel("Name").fill(name);
  await add.getByRole("button", { name: "Add someone without an account" }).click();
  await expect(admin.getByText("Added to the maintenance team.")).toBeVisible();
  const person = admin.getByRole("listitem").filter({ hasText: name });
  await expect(person).toContainText("Internal · No account");
  const [p] = localSql<{ id: string; kind: string; membership_id: string | null }>(
    `select id, kind, membership_id from public.maintenance_personnel where display_name = ${sqlLiteral(name)}`,
  );
  expect(p).toMatchObject({ kind: "staff", membership_id: null });
  // Building scope (its own existing screen is covered elsewhere).
  localSql(`insert into public.personnel_building_scopes (organization_id, personnel_id, building_id)
    values ('${ids.org}', '${p!.id}', '${ids.tower}')`);
  await adminCtx.close();

  // 2. An occupant reports a problem.
  const { code } = await newReportingCode(`Field ops ${RUN}`);
  const { reference, trackingUrl } = await submitViaApi(request, code, "Ceiling light flickers");
  const [t] = localSql<{ id: string }>(
    `select id from public.tickets where reference = ${sqlLiteral(reference)}`,
  );

  // 3. The building manager acknowledges and assigns it.
  const mgrCtx = await browser.newContext({ storageState: storageFor("manager") });
  const mgr = await mgrCtx.newPage();
  await mgr.goto(`/o/${ORG}/requests/${t!.id}`);
  await mgr.getByRole("button", { name: "Acknowledge" }).click();
  await expect(mgr.getByText("Request acknowledged.")).toBeVisible();
  await mgr.getByLabel("Person or contractor").selectOption(p!.id);
  await mgr.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(mgr.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();
  // Assignment is not notification: with no account and no email, the page says so.
  await expect(mgr.getByText(`${name} has no account and no email on record`)).toBeVisible();
  expect(
    localSql<{ n: number }>(
      `select count(*)::int as n from notify.outbox where ticket_id = '${t!.id}' and event_type = 'assignment_created'`,
    )[0]!.n,
  ).toBe(0);

  // 4. Instructions given in person (an optional, separate record; status unchanged).
  const contact = mgr.locator("section").filter({ hasText: "Record contact with the assignee" });
  await contact.getByLabel("What happened").selectOption("instructions_given");
  await contact.getByLabel("How").selectOption("in_person");
  await contact.getByLabel("Details (optional)").fill("Showed the faulty light at 08:30");
  await contact.getByRole("button", { name: "Record contact" }).click();
  await expect(mgr.getByRole("status").filter({ hasText: "Contact recorded." })).toBeVisible();
  await mgr.screenshot({
    path: `${SCREENSHOT_DIR}/field/01-assignment-and-contact-record.png`,
    fullPage: true,
  });
  expect(
    localSql<{ s: string }>(
      `select status::text as s from public.tickets where id = '${t!.id}'`,
    )[0]!.s,
  ).toBe("assigned");

  // 5. The technician reports in person that work started; later, the fix by phone relayed.
  await mgr.getByLabel(`How did ${name} report this?`).first().selectOption("in_person");
  await mgr.getByRole("button", { name: "Record that the work has started" }).click();
  await expect(mgr.getByText("Work started.")).toBeVisible();
  await mgr.getByLabel("What was done").fill("Replaced the starter; light steady");
  await mgr.getByLabel(`How did ${name} report this?`).selectOption("phone");
  await mgr.getByRole("button", { name: "Mark as resolved" }).click();
  await expect(mgr.getByText("Resolution recorded.")).toBeVisible();

  // 6. History: the manager is the actor, the technician the source, with the channel.
  const activity = mgr.getByRole("list", { name: "Activity" });
  await expect(activity).toContainText(`for ${name} (by phone)`);
  await expect(activity).toContainText(`Instructions given · ${name} · In person`);
  await expect(activity).toContainText(`Progress reported · work started · ${name} · In person`);
  await activity.screenshot({
    path: `${SCREENSHOT_DIR}/field/02-history-recorded-for-technician.png`,
  });
  const [ev] = localSql<{ actor: string; source: string }>(
    `select u.email as actor, e.data->'on_behalf'->>'name' as source from public.ticket_events e
       join auth.users u on u.id = e.actor_user_id
      where e.ticket_id = '${t!.id}' and e.event_type = 'ticket.resolved'`,
  );
  expect(ev).toEqual({ actor: `manager.${RUN}@e2e.test`, source: name });
  await mgrCtx.close();

  // 7. The occupant's tracking page works as always and shows no names or channels.
  const guest = await browser.newContext();
  const g = await guest.newPage();
  await g.goto(trackingUrl);
  await expect(g.getByText(reference)).toBeVisible();
  await expect(g.locator("body")).not.toContainText(name);
  await expect(g.locator("body")).not.toContainText("In person");
  await expect(g.locator("body")).not.toContainText("Showed the faulty light");
  await guest.close();
});
