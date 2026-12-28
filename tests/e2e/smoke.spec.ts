import { expect, test } from "@playwright/test";

test.describe("foundation smoke", () => {
  test("health endpoint responds without caching and with an execute-nothing CSP", async ({
    request,
  }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(response.headers()["content-security-policy"]).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
  });

  test("sign-in page has a nonce CSP without unsafe-inline scripts", async ({ page }) => {
    const response = await page.goto("/sign-in");
    expect(response?.status()).toBe(200);
    const headers = response?.headers() ?? {};
    const csp = headers["content-security-policy"] ?? "";
    const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
    expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(scriptSrc).not.toContain("unsafe-inline");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-powered-by"]).toBeUndefined();

    // Every script element carries the request's nonce (otherwise it would be blocked).
    const nonce = /'nonce-([^']+)'/.exec(scriptSrc)?.[1];
    const scripts = await page
      .locator("script")
      .evaluateAll((els) => els.map((el) => (el as HTMLScriptElement).nonce));
    expect(scripts.length).toBeGreaterThan(0);
    for (const value of scripts) expect(value).toBe(nonce);

    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test("nonces differ per request", async ({ request }) => {
    const a = (await request.get("/sign-in")).headers()["content-security-policy"];
    const b = (await request.get("/sign-in")).headers()["content-security-policy"];
    expect(a).not.toBe(b);
  });

  test("no CSP violations are reported while the page hydrates", async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (msg) => {
      if (/Content Security Policy|Refused to (execute|load)/i.test(msg.text()))
        violations.push(msg.text());
    });
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill("x@example.test"); // proves client JS ran
    await page.waitForLoadState("networkidle");
    expect(violations).toEqual([]);
  });

  test("primary touch target is at least 44px tall", async ({ page }) => {
    await page.goto("/sign-in");
    const box = await page.getByRole("button", { name: "Sign in" }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  });

  test("no horizontal overflow at the current viewport", async ({ page }) => {
    await page.goto("/sign-in");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("skip link moves focus to main content", async ({ page }) => {
    await page.goto("/sign-in");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#main$/);
  });
});
