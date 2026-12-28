import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { AUTH_DIR, ORG, OTHER_ORG, SCREENSHOT_DIR, openMore, storageFor } from "./fixtures";

const ids = () =>
  JSON.parse(readFileSync(`${AUTH_DIR}/ids-${process.env.E2E_RUN}.json`, "utf8")) as {
    tower: string;
    annex: string;
  };
const isDesktop = (name: string) => name.startsWith("desktop");

test.describe("administrator setup workflow", () => {
  test.use({ storageState: storageFor("admin") });

  test("create a building, floor, space, tenant and occupancy", async ({ page }, info) => {
    const tag = isDesktop(info.project.name) ? "D" : "M";
    const desktop = isDesktop(info.project.name);
    await page.goto(`/o/${ORG}`);
    await expect(page.getByRole("heading", { level: 1, name: "Buildings" })).toBeVisible();
    await openMore(page); // GEN-013: areas beyond the first four sit under More
    await expect(page.getByRole("navigation", { name: "Workspace" }).getByRole("link")).toHaveText([
      "Home",
      "Requests",
      "Incidents",
      "Buildings",
      "Maintenance team",
      "Tenant companies",
      "Members",
      "Settings",
    ]);
    if (desktop)
      await page.screenshot({
        path: `${SCREENSHOT_DIR}/03-overview-admin-desktop.png`,
        fullPage: true,
      });

    // Validation: empty name → field error, nothing created.
    await page.getByRole("link", { name: "Add building" }).click();
    await page.getByLabel("Building name").fill("");
    await page.getByRole("button", { name: "Add building" }).click();
    await expect(page.getByText("This field is required.")).toBeVisible();

    await page.getByLabel("Building name").fill(`Plaza ${tag}`);
    await page.getByLabel("Address (optional)").fill("Plot 1, Synthetic Road");
    await page.getByRole("button", { name: "Add building" }).click();
    await expect(page.getByRole("heading", { level: 1, name: `Plaza ${tag}` })).toBeVisible();
    await expect(page.getByText("No floors yet")).toBeVisible();

    // Floor
    const addFloor = page.getByRole("region", { name: "Add floor" });
    await addFloor.getByLabel("Floor name").fill("Ground floor");
    await addFloor.getByRole("button", { name: "Add floor" }).click();
    await expect(addFloor.getByRole("status")).toContainText("Floor added.");

    // Duplicate floor → friendly message, no database text.
    await addFloor.getByLabel("Floor name").fill("Ground floor");
    await addFloor.getByRole("button", { name: "Add floor" }).click();
    await expect(addFloor.getByRole("status")).toContainText("already exists");
    await expect(page.locator("body")).not.toContainText(/duplicate key|constraint|floors_/);

    // Space
    await page.reload();
    const addSpace = page.getByRole("region", { name: "Add space" });
    await addSpace.getByLabel("Space name").fill("Suite 101");
    await addSpace.getByLabel("Kind of space").selectOption("office");
    await addSpace.getByRole("button", { name: "Add space" }).click();
    await expect(addSpace.getByRole("status")).toContainText("Space added.");
    await page.reload();
    await expect(page.getByText("Vacant")).toBeVisible();
    if (desktop)
      await page.screenshot({ path: `${SCREENSHOT_DIR}/04-building-desktop.png`, fullPage: true });

    // Tenant company
    await openMore(page);
    await page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("link", { name: "Tenant companies" })
      .click();
    await page.getByLabel("Company name").fill(`Acme Synthetic ${tag}`);
    await page.getByRole("button", { name: "Add tenant company" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Tenant company added." }),
    ).toBeVisible();
    if (desktop)
      await page.screenshot({ path: `${SCREENSHOT_DIR}/05-tenants-desktop.png`, fullPage: true });

    // Occupancy
    await page.goBack();
    await page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("link", { name: "Buildings" })
      .click();
    await page.getByRole("link", { name: `Plaza ${tag}` }).click();
    await page.getByRole("link", { name: "Suite 101" }).click();
    await expect(page.getByText("No occupancy records yet.")).toBeVisible();
    await page.getByLabel("Tenant company").selectOption({ label: `Acme Synthetic ${tag}` });
    await page.getByLabel("Start date").fill("2026-01-01");
    await page.getByRole("button", { name: "Record occupancy" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Occupancy recorded." })).toBeVisible();
    await page.reload();
    await expect(page.getByText(`Acme Synthetic ${tag}`).first()).toBeVisible();
    await expect(
      page.getByRole("listitem").filter({ hasText: `Acme Synthetic ${tag}` }),
    ).toContainText("Current");

    // Overlap is explained in plain language.
    await page.getByLabel("Start date").fill("2026-06-01");
    await page.getByRole("button", { name: "Record occupancy" }).click();
    await expect(page.getByText(/overlaps an existing occupancy/)).toBeVisible();
    if (desktop)
      await page.screenshot({
        path: `${SCREENSHOT_DIR}/06-space-occupancy-desktop.png`,
        fullPage: true,
      });

    // End the occupancy (history kept).
    await page.getByRole("button", { name: "End occupancy" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Occupancy ended." })).toBeVisible();
    await expect(
      page.getByRole("listitem").filter({ hasText: `Acme Synthetic ${tag}` }),
    ).toContainText("Past");
  });

  test("members: manage a building manager's role and building access", async ({ page }, info) => {
    test.skip(!isDesktop(info.project.name), "Mutates shared fixture; runs once.");
    await page.goto(`/o/${ORG}/members`);
    await expect(page.getByText("E2E Admin")).toBeVisible();
    await expect(page.getByText("(You)")).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/07-members-desktop.png`, fullPage: true });

    await page.getByRole("link", { name: "Manage: E2E Manager" }).click();
    await expect(page.getByRole("checkbox", { name: "Tower" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Annex" })).not.toBeChecked();
    await page.screenshot({
      path: `${SCREENSHOT_DIR}/08-member-access-desktop.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Save building access" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Building access saved." }),
    ).toBeVisible();

    // Suspension needs explicit confirmation; the server enforces it too.
    // (Uses the technician: the manager's session is shared with parallel tests.)
    await page.goto(`/o/${ORG}/members`);
    await page.getByRole("link", { name: "Manage: E2E Technician" }).click();
    await page.getByRole("button", { name: "Suspend access" }).click();
    await expect(
      page.getByRole("checkbox", { name: "Yes, remove this person's access now" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/members\//); // browser validation blocked the submit
    await page.getByRole("checkbox", { name: "Yes, remove this person's access now" }).check();
    await page.getByRole("button", { name: "Suspend access" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Access updated." })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Suspended").first()).toBeVisible();
    await page.getByRole("button", { name: "Restore access" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Access updated." })).toBeVisible();
  });

  test("administrators cannot manage themselves", async ({ page }) => {
    await page.goto(`/o/${ORG}/members`);
    await expect(page.getByRole("link", { name: /Manage: E2E Admin/ })).toHaveCount(0);
  });

  test("another organisation's workspace is not found", async ({ page }) => {
    const response = await page.goto(`/o/${OTHER_ORG}`);
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { name: "Not found, or you don't have access" }),
    ).toBeVisible();
  });

  test("a forged building id is not found", async ({ page }) => {
    const response = await page.goto(`/o/${ORG}/b/00000000-0000-4000-8000-000000000000`);
    expect(response?.status()).toBe(404);
    const malformed = await page.goto(`/o/${ORG}/b/not-a-uuid`);
    expect(malformed?.status()).toBe(404);
    expect(ids().tower).toMatch(/[0-9a-f-]{36}/);
  });

  test("organisation settings: edit name and time zone; slug is read-only", async ({
    page,
  }, info) => {
    test.skip(!isDesktop(info.project.name), "Mutates the shared organisation; runs once.");
    await page.goto(`/o/${ORG}/settings`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Organisation settings" }),
    ).toBeVisible();
    await expect(page.getByText(`/o/${ORG}`)).toBeVisible();
    await expect(page.getByRole("textbox", { name: /Workspace address/ })).toHaveCount(0);

    await page.getByLabel("Organisation name").fill("");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("This field is required.")).toBeVisible();

    await page.getByLabel("Organisation name").fill("E2E Properties Renamed (synthetic)");
    await page.getByLabel("Default time zone").selectOption("Africa/Nairobi");
    await expect(page.getByLabel("Language")).toHaveValue("en");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Default time zone")).toHaveValue("Africa/Nairobi");
    await expect(page.getByRole("banner")).toContainText("E2E Properties Renamed (synthetic)");
    await page.screenshot({
      path: `${SCREENSHOT_DIR}/12-organisation-settings-desktop.png`,
      fullPage: true,
    });
  });

  test("a tenant with current occupancy cannot be marked former (plain-language explanation)", async ({
    page,
  }, info) => {
    test.skip(!isDesktop(info.project.name), "Depends on the desktop setup workflow's data.");
    await page.goto(`/o/${ORG}/tenants`);
    await page.getByLabel("Company name").fill("Occupant Synthetic");
    await page.getByRole("button", { name: "Add tenant company" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Tenant company added." }),
    ).toBeVisible();
    // Give it an occupancy (Tower has no spaces yet → create one via the building page).
    await page.goto(`/o/${ORG}/b/${ids().tower}`);
    const addFloor = page.getByRole("region", { name: "Add floor" });
    await addFloor.getByLabel("Floor name").fill("Tower L1");
    await addFloor.getByRole("button", { name: "Add floor" }).click();
    await expect(addFloor.getByRole("status")).toContainText("Floor added.");
    await page.reload();
    const addSpace = page.getByRole("region", { name: "Add space" });
    await addSpace.getByLabel("Space name").fill("Tower Suite");
    await addSpace.getByRole("button", { name: "Add space" }).click();
    await expect(addSpace.getByRole("status")).toContainText("Space added.");
    await page.reload();
    await page.getByRole("link", { name: "Tower Suite" }).click();
    await page.getByLabel("Tenant company").selectOption({ label: "Occupant Synthetic" });
    await page.getByRole("button", { name: "Record occupancy" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Occupancy recorded." })).toBeVisible();

    await page.goto(`/o/${ORG}/tenants`);
    await page.getByRole("button", { name: "Mark as former: Occupant Synthetic" }).click();
    await expect(page.getByText(/still has current or upcoming occupancies/)).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      /tenant company has current|23514|private\./,
    );
  });
});
