import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { AUTH_DIR, ORG, SCREENSHOT_DIR, openMore, storageFor } from "./fixtures";

const ids = () =>
  JSON.parse(readFileSync(`${AUTH_DIR}/ids-${process.env.E2E_RUN}.json`, "utf8")) as {
    tower: string;
    annex: string;
  };

test.describe("building manager authorisation", () => {
  test.use({ storageState: storageFor("manager") });

  test("navigation shows only permitted areas and only the assigned building", async ({
    page,
  }, info) => {
    await page.goto(`/o/${ORG}`);
    await openMore(page); // GEN-013: areas beyond the first four sit under More
    await expect(page.getByRole("navigation", { name: "Workspace" }).getByRole("link")).toHaveText([
      "Home",
      "Requests",
      "Incidents",
      "Buildings",
      "Maintenance team",
      "Tenant companies",
    ]);
    await expect(page.getByRole("link", { name: "Tower" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Annex" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Add building" })).toHaveCount(0);
    if (info.project.name.startsWith("mobile")) {
      await page.screenshot({
        path: `${SCREENSHOT_DIR}/09-overview-manager-mobile.png`,
        fullPage: true,
      });
    }
  });

  test("an unassigned building is not found even with its real id", async ({ page }) => {
    const response = await page.goto(`/o/${ORG}/b/${ids().annex}`);
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { name: "Not found, or you don't have access" }),
    ).toBeVisible();
  });

  test("the assigned building is manageable but building details are admin-only", async ({
    page,
  }, info) => {
    await page.goto(`/o/${ORG}/b/${ids().tower}`);
    await expect(page.getByRole("heading", { level: 1, name: "Tower" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Add floor" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Building details" })).toHaveCount(0);
    if (info.project.name.startsWith("mobile")) {
      await page.screenshot({
        path: `${SCREENSHOT_DIR}/10-building-manager-mobile.png`,
        fullPage: true,
      });
    }
  });

  test("admin-only areas show an access-denied state", async ({ page }) => {
    await page.goto(`/o/${ORG}/members`);
    await expect(
      page.getByRole("alert").filter({ hasText: "Your role doesn't include this" }),
    ).toBeVisible();
    await page.goto(`/o/${ORG}/settings`);
    await expect(
      page.getByRole("alert").filter({ hasText: "Your role doesn't include this" }),
    ).toBeVisible();
    await page.goto(`/o/${ORG}/buildings/new`);
    await expect(
      page.getByRole("alert").filter({ hasText: "Your role doesn't include this" }),
    ).toBeVisible();
  });

  test("tenant companies are read-only", async ({ page }) => {
    await page.goto(`/o/${ORG}/tenants`);
    await expect(
      page.getByText("Only organisation administrators can add or change tenant companies."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Add tenant company" })).toHaveCount(0);
  });
});
