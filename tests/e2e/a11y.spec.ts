/**
 * Automated WCAG 2.2 AA checks for objectively measurable criteria (GEN-006 §4).
 * This is NOT an accessibility certification: no screen reader, no cognitive review,
 * no full axe-core rule set (dependency not approved). See docs/ACCESSIBILITY.md.
 */
import { readFileSync } from "node:fs";

import { expect, type Page, test } from "@playwright/test";

import { randomUUID } from "node:crypto";

import { localSql } from "../../scripts/lib/local-supabase";
import { audit } from "./a11y-audit";
import {
  AUTH_DIR,
  email,
  fixtureIds,
  newReportingCode,
  ORG,
  storageFor,
  submitViaApi,
  testClientIp,
} from "./fixtures";

const ids = () =>
  JSON.parse(readFileSync(`${AUTH_DIR}/ids-${process.env.E2E_RUN}.json`, "utf8")) as {
    tower: string;
    annex: string;
  };

/** Tabs through the page; every focused element must look different from its unfocused state. */
async function focusAudit(page: Page, maxTabs = 60) {
  const problems: string[] = [];
  await page.locator("body").focus();
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press("Tab");
    const result = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return { done: true, ok: true, name: "" };
      const style = (e: HTMLElement) => {
        const cs = getComputedStyle(e);
        return [
          cs.outlineStyle,
          cs.outlineWidth,
          cs.boxShadow,
          cs.borderColor,
          cs.backgroundColor,
          cs.textDecorationLine,
        ].join("|");
      };
      const focused = style(el);
      el.blur();
      const unfocused = style(el);
      el.focus();
      return {
        done: false,
        ok: focused !== unfocused,
        name: `${el.tagName.toLowerCase()}[${(el.textContent ?? (el as HTMLInputElement).name ?? "").trim().slice(0, 30)}]`,
      };
    });
    if (result.done) break;
    if (!result.ok) problems.push(`no visible focus: ${result.name}`);
  }
  return [...new Set(problems)];
}

const pages = (tower: string) => [
  { name: "overview", url: `/o/${ORG}` },
  { name: "building", url: `/o/${ORG}/b/${tower}` },
  { name: "tenants", url: `/o/${ORG}/tenants` },
  { name: "members", url: `/o/${ORG}/members` },
  { name: "settings", url: `/o/${ORG}/settings` },
  { name: "new building", url: `/o/${ORG}/buildings/new` },
  { name: "requests inbox", url: `/o/${ORG}/requests` },
  { name: "requests inbox (no matches)", url: `/o/${ORG}/requests?q=zz-no-match-zz` },
  { name: "maintenance team", url: `/o/${ORG}/personnel` },
];

/**
 * An assigned ticket for the E2E technician in Tower (operator SQL; synthetic). Returns its id.
 * Personnel record and building eligibility are created once per run.
 */
function assignedTicketForTech(): string {
  const { org, tower } = ids() as unknown as { org: string; tower: string };
  localSql(`insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name)
    select m.organization_id, 'staff', m.id, 'E2E Technician' from public.organization_memberships m
    join auth.users u on u.id = m.user_id where m.organization_id = '${org}' and u.email = '${email("tech")}'
    on conflict do nothing`);
  localSql(`insert into public.personnel_building_scopes (organization_id, personnel_id, building_id)
    select p.organization_id, p.id, '${tower}' from public.maintenance_personnel p
    where p.organization_id = '${org}' and p.display_name = 'E2E Technician' on conflict do nothing`);
  const ref = `R-${randomUUID()
    .replace(/[^0-9]/g, "")
    .slice(0, 6)
    .padEnd(6, "7")}`;
  const [t] = localSql<{
    id: string;
  }>(`insert into public.tickets (organization_id, building_id, space_id, category_id, reference, source, description, reporter_email)
    select '${org}', '${tower}', s.id, c.id, '${ref}', 'staff', 'Accessibility audit ticket (synthetic)', 'a11y@example.test'
    from public.spaces s, public.issue_categories c
    where s.building_id = '${tower}' and c.organization_id = '${org}' limit 1 returning id`);
  localSql(`insert into public.ticket_events (organization_id, ticket_id, event_type, visibility, actor_kind) values
    ('${org}', '${t!.id}', 'ticket.reported', 'public', 'guest')`);
  localSql(`insert into public.ticket_assignments (organization_id, ticket_id, personnel_id, assigned_by)
    select '${org}', '${t!.id}', p.id, (select m.user_id from public.organization_memberships m where m.id = p.membership_id)
    from public.maintenance_personnel p where p.organization_id = '${org}' and p.display_name = 'E2E Technician'`);
  localSql(`update public.tickets set status = 'assigned' where id = '${t!.id}'`);
  return t!.id;
}

test.describe("accessibility (automated WCAG 2.2 AA subset)", () => {
  test("public pages", async ({ page }) => {
    for (const url of ["/sign-in", "/auth/confirm?token_hash=x&type=recovery"]) {
      await page.goto(url);
      expect.soft(await audit(page), url).toEqual([]);
      expect.soft(await focusAudit(page), url).toEqual([]);
    }
  });

  test.describe("signed-in administrator pages", () => {
    test.use({ storageState: storageFor("admin") });
    test("setup pages", async ({ page }) => {
      for (const target of pages(ids().tower)) {
        await page.goto(target.url);
        expect.soft(await audit(page), target.name).toEqual([]);
        expect.soft(await focusAudit(page), target.name).toEqual([]);
      }
    });

    // Deterministic regression (READINESS-001 investigation): the inbox audit used to depend on
    // whether parallel specs had left open requests in this run's organisation. With rows the
    // selection checkboxes and reference links render; this case guarantees rows exist.
    test("requests inbox with open requests", async ({ page, request }) => {
      const { code } = await newReportingCode(`A11y inbox rows ${randomUUID().slice(0, 6)}`);
      await submitViaApi(request, code, "A11y inbox row: tap target check");
      await page.goto(`/o/${ORG}/requests`);
      await expect(page.locator('input[name="ticket"]:visible').first()).toBeVisible();
      expect.soft(await audit(page), "requests inbox (with rows)").toEqual([]);
    });

    test("dark colour scheme meets the same checks", async ({ page }) => {
      await page.emulateMedia({ colorScheme: "dark" });
      for (const target of pages(ids().tower)) {
        await page.goto(target.url);
        expect.soft(await audit(page), `${target.name} (dark)`).toEqual([]);
      }
      await page.goto("/sign-in");
      expect.soft(await audit(page), "sign-in (dark)").toEqual([]);
    });

    test("validation errors are announced and linked to their fields", async ({ page }) => {
      await page.goto(`/o/${ORG}/buildings/new`);
      await page.getByLabel("Building name").fill("");
      await page.getByRole("button", { name: "Add building" }).click();
      const field = page.getByLabel("Building name");
      await expect(field).toHaveAttribute("aria-invalid", "true");
      const describedBy = (await field.getAttribute("aria-describedby")) ?? "";
      expect(describedBy).toContain("-error");
      await expect(
        page.locator(`#${describedBy.split(" ").find((id) => id.endsWith("-error"))}`),
      ).toHaveText(/required/);
    });
  });

  test.describe("maintenance operations pages (GEN-008 §16)", () => {
    test("manager ticket workspace and technician pages, light, dark and 320 px", async ({
      browser,
    }) => {
      const ticket = assignedTicketForTech();
      const targets: { who: "admin" | "tech"; name: string; url: string }[] = [
        { who: "admin", name: "ticket workspace", url: `/o/${ORG}/requests/${ticket}` },
        { who: "tech", name: "my work", url: `/o/${ORG}/work` },
        { who: "tech", name: "technician job", url: `/o/${ORG}/work/${ticket}` },
      ];
      for (const t of targets) {
        for (const scheme of ["light", "dark"] as const) {
          const context = await browser.newContext({
            storageState: storageFor(t.who),
            colorScheme: scheme,
          });
          const page = await context.newPage();
          await page.goto(t.url);
          expect.soft(await audit(page), `${t.name} (${scheme})`).toEqual([]);
          if (scheme === "light")
            expect.soft(await focusAudit(page), `${t.name} focus`).toEqual([]);
          await context.close();
        }
        const narrow = await browser.newContext({
          storageState: storageFor(t.who),
          viewport: { width: 320, height: 640 },
        });
        const page = await narrow.newPage();
        await page.goto(t.url);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect.soft(overflow, `${t.name} at 320 px`).toBeLessThanOrEqual(0);
        await narrow.close();
      }
    });

    test("keyboard only: a manager acknowledges and assigns", async ({ browser }, info) => {
      test.skip(!info.project.name.startsWith("desktop"), "Keyboard walkthrough on desktop.");
      const { org, tower } = ids() as unknown as { org: string; tower: string };
      assignedTicketForTech(); // ensures the technician is on the team for Tower
      const ref = `R-${randomUUID()
        .replace(/[^0-9]/g, "")
        .slice(0, 6)
        .padEnd(6, "8")}`;
      const [t] = localSql<{
        id: string;
      }>(`insert into public.tickets (organization_id, building_id, space_id, category_id, reference, source, description)
        select '${org}', '${tower}', s.id, c.id, '${ref}', 'staff', 'Keyboard walkthrough (synthetic)'
        from public.spaces s, public.issue_categories c where s.building_id = '${tower}' and c.organization_id = '${org}' limit 1 returning id`);
      const context = await browser.newContext({ storageState: storageFor("admin") });
      const page = await context.newPage();
      await page.goto(`/o/${ORG}/requests/${t!.id}`);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(ref); // streamed content ready
      const tabTo = async (name: RegExp) => {
        for (let i = 0; i < 60; i++) {
          await page.keyboard.press("Tab");
          const label = await page.evaluate(() => {
            const el = document.activeElement as HTMLElement | null;
            return el
              ? `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""} ${(el as HTMLInputElement).labels?.[0]?.textContent ?? ""}`
              : "";
          });
          if (name.test(label)) return;
        }
        throw new Error(`could not reach ${name} by keyboard`);
      };
      await tabTo(/^\s*Acknowledge\s*$/);
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("status").filter({ hasText: "Request acknowledged." }),
      ).toBeVisible();
      await tabTo(/Person or contractor/);
      await page.keyboard.type("E2E Tech"); // type-ahead selection works on every platform
      await tabTo(/^\s*Assign\s*$/);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();
      await context.close();
    });

    test("operations pages reflow at 640 CSS px (≈ 200% zoom of a 1280 px window)", async ({
      browser,
    }) => {
      const ticket = assignedTicketForTech();
      for (const [who, url] of [
        ["admin", `/o/${ORG}/requests`],
        ["admin", `/o/${ORG}/requests/${ticket}`],
        ["admin", `/o/${ORG}/personnel`],
        ["tech", `/o/${ORG}/work/${ticket}`],
      ] as const) {
        const context = await browser.newContext({
          storageState: storageFor(who),
          viewport: { width: 640, height: 720 },
        });
        const page = await context.newPage();
        await page.goto(url);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect.soft(overflow, `${url} at 640 px`).toBeLessThanOrEqual(0);
        await context.close();
      }
    });

    test("incident list, creation and workspace pages (light, dark, 320 px)", async ({
      browser,
    }) => {
      const ticket = assignedTicketForTech();
      const { org, tower } = ids() as unknown as { org: string; tower: string };
      const [inc] = localSql<{
        id: string;
      }>(`insert into public.incidents (organization_id, building_id, title, description)
        values ('${org}', '${tower}', 'Accessibility incident (synthetic)', 'Internal description') returning id`);
      localSql(
        `insert into public.incident_tickets (organization_id, incident_id, ticket_id) values ('${org}', '${inc!.id}', '${ticket}')`,
      );
      localSql(
        `insert into public.incident_events (organization_id, incident_id, event_type, data) values ('${org}', '${inc!.id}', 'incident.created', '{}')`,
      );
      const targets = [
        { name: "incidents list", url: `/o/${ORG}/incidents` },
        { name: "incident workspace", url: `/o/${ORG}/incidents/${inc!.id}` },
        { name: "group into incident", url: `/o/${ORG}/incidents/new?ticket=${ticket}` },
      ];
      for (const t of targets) {
        for (const scheme of ["light", "dark"] as const) {
          const context = await browser.newContext({
            storageState: storageFor("admin"),
            colorScheme: scheme,
          });
          const page = await context.newPage();
          await page.goto(t.url);
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          expect.soft(await audit(page), `${t.name} (${scheme})`).toEqual([]);
          if (scheme === "light")
            expect.soft(await focusAudit(page), `${t.name} focus`).toEqual([]);
          await context.close();
        }
        const narrow = await browser.newContext({
          storageState: storageFor("admin"),
          viewport: { width: 320, height: 640 },
        });
        const page = await narrow.newPage();
        await page.goto(t.url);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect.soft(overflow, `${t.name} at 320 px`).toBeLessThanOrEqual(0);
        await narrow.close();
      }
    });

    test("action validation errors are linked to their fields; success is announced", async ({
      browser,
    }) => {
      const ticket = assignedTicketForTech();
      const context = await browser.newContext({ storageState: storageFor("tech") });
      const page = await context.newPage();
      await page.goto(`/o/${ORG}/work/${ticket}`);
      await page.getByRole("button", { name: "Mark as resolved" }).click();
      const field = page.getByLabel("What was done", { exact: true });
      await expect(field).toHaveAttribute("aria-invalid", "true");
      expect((await field.getAttribute("aria-describedby")) ?? "").toContain("-error");
      await page.getByRole("button", { name: "Start work" }).click();
      // The page announces the outcome even though the Start work form is gone afterwards.
      await expect(page.getByRole("status").filter({ hasText: "Work started." })).toBeVisible();
      await expect(page.getByRole("button", { name: "Start work" })).toHaveCount(0);
      await context.close();
    });
  });

  test.describe("guest reporting pages", () => {
    test.use({ extraHTTPHeaders: { "x-test-client-ip": testClientIp() } });

    test("report form, review, confirmation, tracking and unavailable pages", async ({
      page,
      request,
    }) => {
      const { codes } = await fixtureIds();
      await page.goto(`/r/${codes["Tower Lobby"]}`);
      expect.soft(await audit(page), "guest form").toEqual([]);
      expect.soft(await focusAudit(page), "guest form focus").toEqual([]);
      // Validation errors are linked to the fields and visible.
      await page.getByRole("button", { name: "Review report" }).click();
      expect.soft(await audit(page), "guest form with errors").toEqual([]);
      await page.getByRole("radio", { name: "Something else" }).check();
      await page.getByLabel("Describe the problem").fill(`Accessibility check ${randomUUID()}`);
      await page.getByRole("button", { name: "Review report" }).click();
      await expect(page.getByRole("heading", { name: "Check your report" })).toBeFocused();
      expect.soft(await audit(page), "guest review").toEqual([]);
      await page.getByRole("button", { name: "Send report" }).click();
      await expect(page.getByRole("heading", { name: /Report received/ })).toBeFocused();
      expect.soft(await audit(page), "guest confirmation").toEqual([]);
      expect.soft(await focusAudit(page), "guest confirmation focus").toEqual([]);
      const tracking = (await page.getByTestId("tracking-url").textContent())!.trim();
      await page.goto(tracking);
      // TRACKING-001: the script navigates to the view; audit only once that page has loaded.
      await page.waitForURL(/\/t\/v\/[A-Za-z0-9_-]{24}$/, { waitUntil: "load" });
      expect.soft(await audit(page), "tracking").toEqual([]);
      await page.goto(`/r/loc_${"Z".repeat(43)}`);
      expect.soft(await audit(page), "unavailable code").toEqual([]);
      void request;
    });

    test("lightweight form, its errors, and the tracking page's resolution actions (light, dark, 320 px)", async ({
      browser,
      request,
    }) => {
      const { code } = await newReportingCode(`A11y Lite ${randomUUID().slice(0, 6)}`);
      const { reference, trackingUrl } = await submitViaApi(
        request,
        code,
        "Accessibility lifecycle check (synthetic)",
      );
      localSql(
        `update public.tickets set status = 'resolved', resolved_at = now() where reference = '${reference}'`,
      );
      for (const scheme of ["light", "dark"] as const) {
        const context = await browser.newContext({
          colorScheme: scheme,
          extraHTTPHeaders: { "x-test-client-ip": testClientIp() },
        });
        const page = await context.newPage();
        await page.goto(`/g/${code}`);
        expect.soft(await audit(page), `lite form (${scheme})`).toEqual([]);
        if (scheme === "light") expect.soft(await focusAudit(page), "lite form focus").toEqual([]);
        await page.getByRole("button", { name: "Send report" }).click();
        await expect(page.getByRole("alert")).toBeVisible();
        expect.soft(await audit(page), `lite form with errors (${scheme})`).toEqual([]);
        await page.goto(trackingUrl);
        // TRACKING-001: the script navigates to the view; audit only once that page has loaded.
        await page.waitForURL(/\/t\/v\/[A-Za-z0-9_-]{24}$/, { waitUntil: "load" });
        await expect(page.getByRole("heading", { name: "Is the problem fixed?" })).toBeVisible();
        expect.soft(await audit(page), `tracking with actions (${scheme})`).toEqual([]);
        if (scheme === "light")
          expect.soft(await focusAudit(page), "tracking actions focus").toEqual([]);
        await context.close();
      }
      const narrow = await browser.newContext({ viewport: { width: 320, height: 640 } });
      const page = await narrow.newPage();
      for (const url of [`/g/${code}`, trackingUrl]) {
        await page.goto(url);
        if (url === trackingUrl) await page.waitForURL(/\/t\/v\/[A-Za-z0-9_-]{24}$/);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect.soft(overflow, `${url.slice(0, 20)} at 320 px`).toBeLessThanOrEqual(0);
      }
      await narrow.close();
    });

    test("guest pages reflow at 320 CSS px", async ({ browser }) => {
      const { codes } = await fixtureIds();
      const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
      const page = await context.newPage();
      for (const url of [
        `/r/${codes["Tower Lobby"]}`,
        `/r/loc_${"Z".repeat(43)}`,
        "/t", // TRACKING-001 open-report page
        "/t?m=invalid",
      ]) {
        await page.goto(url);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, url).toBeLessThanOrEqual(0);
      }
      await context.close();
    });
  });

  test("no horizontal scrolling at 320 CSS px (reflow, 1.4.10)", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 320, height: 640 },
      storageState: storageFor("admin"),
    });
    const page = await context.newPage();
    for (const target of [{ name: "sign-in", url: "/sign-in" }, ...pages(ids().tower)]) {
      await page.goto(target.url);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, target.name).toBeLessThanOrEqual(0);
    }
    await context.close();
  });
});
