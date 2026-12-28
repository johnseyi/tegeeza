import { randomBytes, randomUUID } from "node:crypto";

import { expect, type Page, test } from "@playwright/test";
import sharp from "sharp";

import { localSql } from "../../scripts/lib/local-supabase";

import {
  fixtureIds,
  ORG,
  SCREENSHOT_DIR,
  storageFor,
  testClientIp,
  TRACKING_VIEW,
} from "./fixtures";

const isDesktop = (name: string) => name.startsWith("desktop");
const countTickets = (description: string) =>
  localSql<{ n: number }>(
    `select count(*)::int as n from public.tickets where description = '${description.replaceAll("'", "''")}'`,
  )[0]!.n;

async function fillReport(page: Page, category: string, description: string) {
  await page.getByRole("radio", { name: category }).check();
  await page.getByLabel("Describe the problem").fill(description);
}

test.describe("guest reporting (feature flag on)", () => {
  test.use({ extraHTTPHeaders: { "x-test-client-ip": testClientIp() } });

  test("a valid code shows only public location information and categories", async ({ page }) => {
    const { codes } = await fixtureIds();
    const response = await page.goto(`/r/${codes["Office 101"]}`);
    expect(response?.status()).toBe(200);
    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    expect(response?.headers()["cache-control"]).toContain("no-store");
    expect(response?.headers()["x-robots-tag"]).toContain("noindex");
    await expect(page.getByText("Tower", { exact: true })).toBeVisible();
    await expect(page.getByText("Level 1 · Office 101")).toBeVisible();
    await expect(
      page.getByRole("radio", { name: "Air conditioning and ventilation" }),
    ).toBeVisible();
    await expect(page.getByText(/not an emergency service/)).toBeVisible();
    // No tenant, organisation, staff or internal identifiers on the guest page.
    const html = await page.content();
    expect(html).not.toContain("Synthetic Occupant Ltd");
    expect(html).not.toContain("E2E Properties");
    expect(html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
  });

  for (const [label, token] of [
    ["malformed", "loc_tooshort"],
    ["unknown", `loc_${"A".repeat(43)}`],
    ["wrong purpose", `trk_${"A".repeat(43)}`],
  ] as const) {
    test(`a ${label} code shows the neutral unavailable page`, async ({ page }) => {
      const response = await page.goto(`/r/${token}`);
      expect(response?.status()).toBe(404);
      await expect(
        page.getByRole("heading", { name: "This reporting code isn't active" }),
      ).toBeVisible();
    });
  }

  test("a revoked code shows the same neutral page", async ({ page }) => {
    const { codes } = await fixtureIds();
    const response = await page.goto(`/r/${codes.revoked}`);
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { name: "This reporting code isn't active" }),
    ).toBeVisible();
  });

  test("the whole report can be completed with the keyboard only", async ({ page }, info) => {
    test.skip(!isDesktop(info.project.name), "Physical keyboard scenario.");
    const { codes } = await fixtureIds();
    const description = `Keyboard only ${randomUUID()}`;
    await page.goto(`/r/${codes["Tower Lobby"]}`);
    // Tab to the first category radio, then use arrow keys to choose within the group.
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press("Tab");
      if (
        await page.evaluate(
          () => (document.activeElement as HTMLInputElement | null)?.type === "radio",
        )
      )
        break;
    }
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    const chosen = await page.evaluate(() => (document.activeElement as HTMLInputElement).value);
    expect(chosen).toBeTruthy();
    await page.keyboard.press("Tab"); // → description
    await expect(page.getByLabel("Describe the problem")).toBeFocused();
    await page.keyboard.type(description);
    // Tab through the optional contact fields to the review button and press Enter.
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press("Tab");
      if ((await page.evaluate(() => document.activeElement?.textContent)) === "Review report")
        break;
    }
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Check your report" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Send report" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeFocused();
    expect(countTickets(description)).toBe(1);
  });

  test("validation explains problems without losing the description", async ({ page }) => {
    const { codes } = await fixtureIds();
    await page.goto(`/r/${codes["Tower Lobby"]}`);
    await page.getByRole("button", { name: "Review report" }).click();
    await expect(page.getByText("Choose one of the problem types.")).toBeVisible();
    await expect(page.getByText(/Write at least 3 characters/)).toBeVisible();
    await page.getByLabel("Describe the problem").fill("Light flickering in the corridor");
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByRole("button", { name: "Review report" }).click();
    await expect(page.getByText(/Enter a valid email address/)).toBeVisible();
    await expect(page.getByLabel("Describe the problem")).toHaveValue(
      "Light flickering in the corridor",
    );
  });

  test("anonymous report: one ticket, truthful confirmation, working tracking link", async ({
    page,
    context,
  }, info) => {
    const { codes } = await fixtureIds();
    const description = `Anonymous AC report ${info.project.name} ${randomUUID()}`;
    await page.goto(`/r/${codes["Office 101"]}`);
    await fillReport(page, "Air conditioning and ventilation", description);
    await page.getByRole("button", { name: "Review report" }).click();
    await expect(page.getByRole("heading", { name: "Check your report" })).toBeFocused();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeFocused();
    const reference = (await page.getByTestId("reference").textContent())!.trim();
    expect(reference).toMatch(/^R-[0-9A-Z]{6}$/);
    expect(countTickets(description)).toBe(1);
    const trackingUrl = (await page.getByTestId("tracking-url").textContent())!.trim();
    // TRACKING-001: the credential is only in the fragment (never sent in a request).
    expect(trackingUrl).toMatch(/\/t#trk_[A-Za-z0-9_-]{43}$/);

    const tracking = await context.newPage();
    const response = await tracking.goto(trackingUrl);
    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    expect(response?.headers()["cache-control"]).toContain("no-store");
    // Fragment exchange (TRACKING-001) then DEC-049: the address bar no longer holds the token.
    await tracking.waitForURL(TRACKING_VIEW);
    expect(tracking.url()).not.toContain("trk_");
    const cookie = (await context.cookies()).find((c) => c.name === "trk");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("Lax");
    expect(cookie?.path).toBe(new URL(tracking.url()).pathname);
    await expect(tracking.getByText(reference)).toBeVisible();
    await expect(tracking.locator("dl")).toContainText("Received");
    await expect(tracking.getByText("Air conditioning and ventilation")).toBeVisible();
    await expect(tracking.locator("body")).not.toContainText(description); // description is not public
    if (isDesktop(info.project.name)) {
      await tracking.screenshot({
        path: `${SCREENSHOT_DIR}/guest-tracking-${info.project.name}.png`,
        fullPage: true,
      });
    }
  });

  test("a lost response is recovered by retrying: same reference, no duplicate", async ({
    page,
  }, info) => {
    const { codes } = await fixtureIds();
    const description = `Lost response ${info.project.name} ${randomUUID()}`;
    await page.goto(`/r/${codes["Tower Lobby"]}`);
    await fillReport(page, "Cleaning and waste", description);
    await page.getByRole("button", { name: "Review report" }).click();
    // First attempt: the server commits, but the browser never receives the response.
    let dropped = false;
    await page.route("**/submit", async (route) => {
      if (!dropped) {
        dropped = true;
        await route.fetch();
        await route.abort("connectionreset");
      } else {
        await route.continue();
      }
    });
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText(/may not have been sent/)).toBeVisible();
    expect(countTickets(description)).toBe(1); // it DID commit
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    expect(countTickets(description)).toBe(1); // retry did not duplicate
  });

  test("double-clicking send creates one ticket", async ({ page }, info) => {
    const { codes } = await fixtureIds();
    const description = `Double click ${info.project.name} ${randomUUID()}`;
    await page.goto(`/r/${codes["Tower Lobby"]}`);
    await fillReport(page, "Something else", description);
    await page.getByRole("button", { name: "Review report" }).click();
    await page.getByRole("button", { name: "Send report" }).dblclick();
    await expect(page.getByRole("heading", { name: /Report received/ })).toBeVisible();
    expect(countTickets(description)).toBe(1);
  });

  test("report with contact details reaches the right management workspace only", async ({
    page,
    browser,
  }, info) => {
    test.skip(!isDesktop(info.project.name), "Checks the shared management view once.");
    const { codes, tower } = await fixtureIds();
    const description = `With contact ${randomUUID()}`;
    await page.goto(`/r/${codes["Office 101"]}`);
    await fillReport(page, "Plumbing and water", description);
    await page.getByLabel("Your name").fill("Sam Synthetic");
    await page.getByLabel("Email").fill("sam.synthetic@example.test");
    await page.getByRole("button", { name: "Review report" }).click();
    await expect(page.getByText("sam.synthetic@example.test")).toBeVisible();
    await page.getByRole("button", { name: "Send report" }).click();
    const reference = (await page.getByTestId("reference").textContent())!.trim();

    const admin = await browser.newContext({ storageState: storageFor("admin") });
    const adminPage = await admin.newPage();
    // The old receipt address now opens the requests inbox for that building.
    await adminPage.goto(`/o/${ORG}/b/${tower}/reports`);
    await expect(adminPage).toHaveURL(new RegExp(`/requests\\?building=${tower}$`));
    const link = adminPage.getByRole("link", { name: reference });
    await expect(link).toBeVisible();
    await expect(adminPage.locator("main")).toContainText(description);
    // Contact details are never listed in the inbox; only the ticket page shows them to managers.
    await expect(adminPage.locator("body")).not.toContainText("sam.synthetic@example.test");
    await link.click();
    await expect(adminPage.getByRole("heading", { level: 1 })).toContainText(reference);
    await expect(adminPage.getByText("sam.synthetic@example.test")).toBeVisible();
    await admin.close();
  });

  test("rate limits: per source+location, shared networks and spoofed headers", async ({
    request,
  }, info) => {
    test.skip(!isDesktop(info.project.name), "Uses the shared rate-limit budget once.");
    const { codes } = await fixtureIds();
    const url = `/r/${codes["Rate Room"]}/submit`;
    const send = (ip: string, extra: Record<string, string> = {}) =>
      request.post(url, {
        headers: { "x-test-client-ip": ip, ...extra },
        multipart: {
          idempotencyKey: randomUUID(),
          category: "other",
          description: `Rate test ${randomUUID()}`,
        },
      });
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await send("10.9.9.9")).status());
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429); // per source+location: 10/hour
    // Spoofing X-Forwarded-For does not change the trusted source identity.
    expect((await send("10.9.9.9", { "x-forwarded-for": "203.0.113.7" })).status()).toBe(429);
    // A colleague on another address at the same location is unaffected (shared offices).
    expect((await send("10.9.9.10")).status()).toBe(200);
    const body = await (await send("10.9.9.9")).json();
    expect(body).toEqual({ ok: false, outcome: "rate_limited" });
  });

  test("request validation: invalid category, oversized body, cross-origin", async ({
    request,
  }) => {
    const { codes } = await fixtureIds();
    const url = `/r/${codes["Tower Lobby"]}/submit`;
    const bad = await request.post(url, {
      multipart: {
        idempotencyKey: randomUUID(),
        category: "no_such_category",
        description: "Valid text",
      },
    });
    expect(bad.status()).toBe(422);
    expect(await bad.json()).toEqual({ ok: false, outcome: "invalid_category" });
    const long = await request.post(url, {
      multipart: { idempotencyKey: randomUUID(), category: "other", description: "x".repeat(2001) },
    });
    expect(long.status()).toBe(422);
    // A real 17 MB body is refused before parsing (limit: 16 MB).
    const huge = await request.post(url, {
      multipart: {
        idempotencyKey: randomUUID(),
        category: "other",
        description: "Too big",
        photos: {
          name: "big.jpg",
          mimeType: "image/jpeg",
          buffer: Buffer.alloc(17 * 1024 * 1024, 0xff),
        },
      },
    });
    expect(huge.status()).toBe(413);
    expect(countTickets("Too big")).toBe(0);
    const foreign = await request.post(url, {
      headers: { origin: "https://evil.example" },
      multipart: { idempotencyKey: randomUUID(), category: "other", description: "Cross-site" },
    });
    expect(foreign.status()).toBe(403);
  });

  test("photos: invalid content is rejected atomically; valid photos are re-encoded and access-controlled", async ({
    page,
    browser,
    request,
  }, info) => {
    test.skip(!isDesktop(info.project.name), "Photo pipeline checked once.");
    const { codes, annex } = await fixtureIds();
    const url = `/r/${codes["Annex Office"]}/submit`;
    const gps = await sharp({
      create: { width: 800, height: 600, channels: 3, background: "#c33" },
    })
      .jpeg()
      .withExif({
        IFD0: { Make: "SyntheticCam" },
        IFD3: { GPSLatitudeRef: "N", GPSLatitude: "0/1 20/1 0/1" },
      })
      .toBuffer();
    const disguised = {
      name: "photo.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("<svg><script>alert(1)</script></svg>"),
    };

    const badDescription = `Bad photo ${randomUUID()}`;
    const rejected = await request.post(url, {
      multipart: {
        idempotencyKey: randomUUID(),
        category: "doors_windows",
        description: badDescription,
        photos: disguised,
      },
    });
    expect(rejected.status()).toBe(422);
    expect(await rejected.json()).toMatchObject({
      ok: false,
      outcome: "invalid_photos",
      photo: 1,
      reason: "unsupported_type",
    });
    expect(countTickets(badDescription)).toBe(0); // nothing submitted

    const goodDescription = `Broken window latch ${randomUUID()}`;
    await page.goto(`/r/${codes["Annex Office"]}`);
    await fillReport(page, "Doors, windows and locks", goodDescription);
    await page
      .getByLabel(/^Photos/)
      .setInputFiles({ name: "latch.jpg", mimeType: "image/jpeg", buffer: gps });
    await page.getByRole("button", { name: "Review report" }).click();
    await page.getByRole("button", { name: "Send report" }).click();
    const reference = (await page.getByTestId("reference").textContent())!.trim();
    const [photo] = localSql<{ id: string; content_type: string }>(
      `select a.id, a.content_type from public.ticket_attachments a join public.tickets t on t.id = a.ticket_id where t.reference = '${reference}'`,
    );
    expect(photo?.content_type).toBe("image/jpeg");

    // Admin can view it (re-encoded, metadata stripped).
    const admin = await browser.newContext({ storageState: storageFor("admin") });
    const viewed = await admin.request.get(`/o/${ORG}/attachments/${photo!.id}`);
    expect(viewed.status()).toBe(200);
    expect(viewed.headers()["content-type"]).toBe("image/jpeg");
    expect(viewed.headers()["cache-control"]).toContain("no-store");
    const bytes = Buffer.from(await viewed.body());
    expect((await sharp(bytes).metadata()).exif).toBeUndefined();
    expect(bytes.includes(Buffer.from("SyntheticCam"))).toBe(false);
    const list = await admin.newPage();
    await list.goto(`/o/${ORG}/requests?building=${annex}`);
    await list.getByRole("link", { name: reference }).click();
    await expect(list.getByRole("link", { name: /Photo 1/ })).toBeVisible();
    await admin.close();

    // The building manager is NOT assigned to the Annex → no access; anonymous → sign-in.
    const manager = await browser.newContext({ storageState: storageFor("manager") });
    expect((await manager.request.get(`/o/${ORG}/attachments/${photo!.id}`)).status()).toBe(404);
    await manager.close();
    const anonymous = await request.get(`/o/${ORG}/attachments/${photo!.id}`, { maxRedirects: 0 });
    expect([302, 303, 307]).toContain(anonymous.status());
    expect(anonymous.headers()["location"]).toContain("/sign-in");
  });

  test("three large photos (> 10 MB total) are accepted and stored re-encoded", async ({
    request,
  }, info) => {
    test.skip(!isDesktop(info.project.name), "Large upload checked once.");
    const { codes } = await fixtureIds();
    // Random pixels do not compress: ~4 MB JPEGs, each under the 5 MB per-photo limit.
    const noise = async () =>
      sharp(randomBytes(2000 * 1500 * 3), { raw: { width: 2000, height: 1500, channels: 3 } })
        .jpeg({ quality: 100 })
        .toBuffer();
    const photos = await Promise.all([noise(), noise(), noise()]);
    const total = photos.reduce((sum, p) => sum + p.length, 0);
    expect(total).toBeGreaterThan(10 * 1024 * 1024); // above the proxy's default body buffer
    expect(Math.max(...photos.map((p) => p.length))).toBeLessThanOrEqual(5 * 1024 * 1024);
    const description = `Three big photos ${randomUUID()}`;
    const form = new FormData();
    form.set("idempotencyKey", randomUUID());
    form.set("category", "cleaning");
    form.set("description", description);
    for (const [i, photo] of photos.entries())
      form.append("photos", new Blob([photo], { type: "image/jpeg" }), `p${i}.jpg`);
    const response = await request.post(`/r/${codes["Tower Lobby"]}/submit`, { multipart: form });
    expect(response.status()).toBe(200);
    const [row] = localSql<{ n: number; max_bytes: number }>(
      `select count(*)::int as n, max(a.byte_size)::int as max_bytes from public.ticket_attachments a join public.tickets t on t.id = a.ticket_id where t.description = '${description}'`,
    );
    expect(row?.n).toBe(3);
    expect(row!.max_bytes).toBeLessThan(5 * 1024 * 1024);
  });

  test("tracking: unknown or malformed links reveal nothing", async ({ page }) => {
    // TRACKING-001: an unknown fragment credential gets the neutral answer; malformed fragments are
    // ignored (removed from the address bar, nothing sent). No credential is left in the URL.
    await page.goto(`/t#trk_${"B".repeat(43)}`);
    await page.waitForURL(/\/t\?m=invalid$/);
    await expect(page.getByTestId("open-message")).toContainText("We couldn't open a report");
    for (const token of ["trk_short", `loc_${"B".repeat(43)}`]) {
      await page.goto(`/t#${token}`);
      await expect(page).toHaveURL(/\/t$/);
      await expect(page.getByLabel("Your tracking link or code")).toBeVisible();
    }
    // Retired path links (any token, valid or not): the same neutral guidance, never validated.
    for (const token of [`trk_${"B".repeat(43)}`, "trk_short", `loc_${"B".repeat(43)}`]) {
      await page.goto(`/t/${token}`);
      await page.waitForURL(/\/t\?m=retired$/);
      await expect(page.getByTestId("open-message")).toContainText(
        "This tracking link format no longer works",
      );
    }
  });

  test("guest pages load no third-party resources", async ({ page, baseURL }) => {
    const { codes } = await fixtureIds();
    const origins = new Set<string>();
    page.on("request", (r) => origins.add(new URL(r.url()).origin));
    await page.goto(`/r/${codes["Tower Lobby"]}`);
    await page.waitForLoadState("networkidle");
    expect([...origins]).toEqual([new URL(baseURL!).origin]);
  });
});

test.describe("guest reporting with the feature flag OFF (default)", () => {
  test("the page, submission and tracking routes do not exist", async ({ request }) => {
    const { codes } = await fixtureIds();
    const base = process.env.E2E_FLAG_OFF_URL!;
    expect((await request.get(`${base}/r/${codes["Tower Lobby"]}`)).status()).toBe(404);
    const post = await request.post(`${base}/r/${codes["Tower Lobby"]}/submit`, {
      headers: { origin: base },
      multipart: {
        idempotencyKey: randomUUID(),
        category: "other",
        description: "Flag off attempt",
      },
    });
    expect(post.status()).toBe(404);
    expect(countTickets("Flag off attempt")).toBe(0);
    expect((await request.get(`${base}/t/trk_${"C".repeat(43)}`)).status()).toBe(404);
  });
});
