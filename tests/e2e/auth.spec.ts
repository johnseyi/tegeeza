import { expect, type Page, test } from "@playwright/test";

import { provisionStaff } from "../../scripts/lib/staff-core";

import { ORG, PASSWORD, SCREENSHOT_DIR, email, openAccountMenu, storageFor } from "./fixtures";

const variant = (projectName: string) => (projectName.startsWith("mobile") ? "mobile" : "desktop");

async function signIn(page: Page, who: string, next?: string) {
  await page.goto(next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in");
  await page.getByLabel("Email").fill(email(who));
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("authentication", () => {
  test("protected pages redirect anonymous visitors to sign-in and back", async ({ page }) => {
    await page.goto(`/o/${ORG}/tenants`);
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=%2Fo%2F${ORG}%2Ftenants$`));
    await expect(page.getByRole("status").filter({ hasText: "expired" })).toHaveCount(0);
  });

  test("wrong credentials show one generic message (no account enumeration)", async ({
    page,
  }, info) => {
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(email("admin"));
    await page.getByLabel("Password").fill("definitely-not-the-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Email or password is incorrect.")).toBeVisible();

    await page.getByLabel("Email").fill(`nobody.${Date.now()}@e2e.test`);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(
      /invalid_credentials|AuthApiError|supabase/i,
    );
    if (variant(info.project.name) === "desktop") {
      await page.screenshot({
        path: `${SCREENSHOT_DIR}/01-sign-in-error-desktop.png`,
        fullPage: true,
      });
    }
  });

  test("open redirects are refused after sign-in", async ({ page }, info) => {
    await signIn(page, `redirect-${variant(info.project.name)}`, "//evil.example/steal");
    await expect(page).toHaveURL(new RegExp(`/o/${ORG}/work$`)); // default: workspaces → single workspace
    expect(new URL(page.url()).host).toBe(new URL(info.project.use.baseURL!).host);
  });

  test("sign-out ends the session and protected pages require sign-in again", async ({
    page,
  }, info) => {
    await signIn(page, `signout-${variant(info.project.name)}`);
    await expect(page).toHaveURL(new RegExp(`/o/${ORG}/work$`));
    await openAccountMenu(page); // GEN-013: account actions sit in the top bar's menu
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in\?reason=signed-out$/);
    await expect(page.getByText("You have signed out.")).toBeVisible();
    await page.goto(`/o/${ORG}`);
    await expect(page).toHaveURL(/\/sign-in\?next=/);
  });

  test("an invalid or expired session is detected and explained", async ({
    page,
    context,
  }, info) => {
    await signIn(page, `expired-${variant(info.project.name)}`);
    await expect(page).toHaveURL(new RegExp(`/o/${ORG}/work$`));
    const cookies = await context.cookies();
    const auth = cookies.filter((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
    expect(auth.length).toBeGreaterThan(0);
    // Session cookies are httpOnly (page scripts cannot read the tokens) and SameSite=Lax.
    for (const cookie of auth) {
      expect(cookie.httpOnly).toBe(true);
      expect(cookie.sameSite).toBe("Lax");
    }
    // Corrupt the session (simulates an expired/revoked session that cannot be refreshed).
    await context.clearCookies();
    await context.addCookies(auth.map((c) => ({ ...c, value: "base64-eyJpbnZhbGlkIjp0cnVlfQ" })));
    await page.goto(`/o/${ORG}`);
    await expect(page).toHaveURL(/reason=session-expired/);
    await expect(
      page.getByText("Your session has expired. Sign in again to continue."),
    ).toBeVisible();
  });

  test("operator-provisioned staff choose their own password via the Mailpit link", async ({
    page,
    request,
  }, info) => {
    test.skip(
      variant(info.project.name) === "mobile",
      "Runs once: provisioning sends a single email.",
    );
    const who = `newstaff.${process.env.E2E_RUN}@e2e.test`;
    const result = await provisionStaff({
      email: who,
      org: ORG,
      role: "technician",
      displayName: "New Staff",
    });
    expect(result.recoverySent).toBe(true);

    // Find the email in local Mailpit and follow its link on this test server.
    let link = "";
    for (let attempt = 0; attempt < 20 && !link; attempt++) {
      const list = await (
        await request.get(
          `http://127.0.0.1:54324/api/v1/search?query=${encodeURIComponent(`to:${who}`)}`,
        )
      ).json();
      const id = list.messages?.[0]?.ID;
      if (id) {
        const message = await (
          await request.get(`http://127.0.0.1:54324/api/v1/message/${id}`)
        ).json();
        link =
          /href="([^"]*\/auth\/confirm\?[^"]+)"/
            .exec(message.HTML ?? "")?.[1]
            ?.replaceAll("&amp;", "&") ?? "";
      }
      if (!link) await page.waitForTimeout(250);
    }
    expect(link).toContain("type=recovery");
    const url = new URL(link);
    // Opening the link (GET) changes nothing; the token is used only on Continue (POST).
    const landing = await page.goto(`${url.pathname}${url.search}`);
    expect(landing?.headers()["referrer-policy"]).toBe("no-referrer");
    expect(landing?.headers()["cache-control"]).toContain("no-store");
    await page.reload(); // a second GET (e.g. an email link scanner) must not consume the token
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/account\/set-password$/);
    await page.screenshot({
      path: `${SCREENSHOT_DIR}/02-set-password-desktop.png`,
      fullPage: true,
    });

    await page.getByLabel("New password", { exact: true }).fill("short");
    await page.getByLabel("Confirm new password").fill("short");
    await page.getByRole("button", { name: "Save password" }).click();
    // The page introduction repeats this sentence, so check the field error itself.
    await expect(page.locator("#password-error")).toContainText("Use at least 12 characters.");
    // Password fields are cleared after an error (never preserved); wait for that before retyping.
    await expect(page.getByLabel("New password", { exact: true })).toHaveValue("");

    const chosen = `${PASSWORD}-own`;
    await page.getByLabel("New password", { exact: true }).fill(chosen);
    await page.getByLabel("Confirm new password").fill(chosen);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page).toHaveURL(new RegExp(`/o/${ORG}/work$`));

    // The link is single-use.
    await page.context().clearCookies();
    await page.goto(`${url.pathname}${url.search}`);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/reason=link-invalid/);
  });

  test("an open password session cannot change the password", async ({ browser }, info) => {
    const context = await browser.newContext({ storageState: storageFor("admin") });
    const page = await context.newPage();
    await page.goto("/account/set-password");
    await expect(page.getByText(/open the latest password link from your email/)).toBeVisible();
    await expect(page.getByLabel("New password", { exact: true })).toHaveCount(0);
    if (variant(info.project.name) === "desktop") {
      await page.screenshot({ path: `${SCREENSHOT_DIR}/11-set-password-blocked-desktop.png` });
    }
    await context.close();
  });

  test("a malformed password link shows a neutral error", async ({ page }) => {
    await page.goto("/auth/confirm?token_hash=x&type=signup");
    await expect(
      page.getByRole("alert").filter({ hasText: "invalid or has expired" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(0);
  });
});
