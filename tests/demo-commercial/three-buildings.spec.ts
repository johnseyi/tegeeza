/**
 * COMM-001 generic three-building demonstration (synthetic). Drives the REAL application and the
 * restricted commercial CLI; captures evidence. Every report is marked "(simulated)".
 * Masked in screenshots: tracking links, sign addresses, signed-in email and reporter contact.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";
import { type Browser, type Locator, type Page, devices, expect, test } from "@playwright/test";

import { cli, DEMO, type DemoIds, office } from "../../scripts/demo-profiles/three-buildings.ts";
import { localSql, readLocalStatus, sqlLiteral } from "../../scripts/lib/local-supabase.ts";
import { CLI_DIR, OUT } from "./setup.ts";

const PASSWORD = process.env.THREE_BUILDINGS_PASSWORD!;
const SLUG = DEMO.slug;
const S = DEMO.staff;
const OPA = ["--as", DEMO.operators.a];
const OPB = ["--as", DEMO.operators.b];
const RV = ["--reviewer", DEMO.reviewer];
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const MOBILE = devices["Pixel 7"];
const manifest: { file: string; view: string; part: string; what: string }[] = [];

async function shot(
  page: Page,
  name: string,
  view: "desktop" | "mobile",
  part: string,
  what: string,
  mask: Locator[] = [],
) {
  const file = `${OUT}/${view}/${name}.png`;
  await page.screenshot({
    path: file,
    fullPage: true,
    mask: [
      page
        .locator("header")
        .getByText(/@example\.test/)
        .filter({ visible: true }),
      ...mask,
    ],
    maskColor: "#d9d9d9",
  });
  manifest.push({ file: `${view}/${name}.png`, view, part, what });
}

async function signIn(
  browser: Browser,
  email: string,
  options = DESKTOP,
  slug: string = SLUG,
): Promise<Page> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(new RegExp(`/o/${slug}`));
  return page;
}

async function choose(select: Locator, text: string) {
  const value = await select.locator("option", { hasText: text }).first().getAttribute("value");
  await select.selectOption(value!);
}

type Report = { reference: string; tracking: string; phone: Page; id: string };

async function guestReport(
  browser: Browser,
  url: string,
  category: string,
  description: string,
  capture?: { form: string; done: string; part: string },
): Promise<Report> {
  const context = await browser.newContext({
    ...MOBILE,
    extraHTTPHeaders: {
      "x-test-client-ip": `10.61.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200) + 1}`,
    },
  });
  const phone = await context.newPage();
  await phone.goto(url);
  await phone.getByRole("radio", { name: category }).check();
  await phone.getByLabel("Describe the problem").fill(description);
  if (capture)
    await shot(
      phone,
      capture.form,
      "mobile",
      capture.part,
      "Occupant reporting form (no app, no account)",
    );
  await phone.getByRole("button", { name: "Send report" }).click();
  await expect(phone.getByRole("heading", { name: /Report received/ })).toBeVisible({
    timeout: 60_000,
  });
  const reference = (await phone.getByTestId("reference").textContent())!.trim();
  const tracking = (await phone.getByTestId("tracking-url").textContent())!.trim();
  if (capture)
    await shot(phone, capture.done, "mobile", capture.part, "Report confirmation", [
      phone.getByTestId("tracking-url"),
    ]);
  const id = localSql<{ id: string }>(
    `select id from public.tickets where reference = ${sqlLiteral(reference)}`,
  )[0]!.id;
  return { reference, tracking, phone, id };
}

async function createCode(
  admin: Page,
  ids: DemoIds,
  key: "A" | "B" | "C",
  spaceName: string,
): Promise<string> {
  await admin.goto(
    `/o/${SLUG}/b/${ids.buildings[key]}/spaces/${ids.spaces[`${key}:${spaceName}`]}`,
  );
  const panel = admin.getByRole("region", { name: "Reporting code (QR)" });
  await panel.getByRole("button", { name: "Create reporting code" }).click();
  await expect(admin.getByText(/New sign ready/)).toBeVisible();
  return (await admin.getByTestId("sign-url").textContent())!.trim();
}

const contactMask = (p: Page) => [p.getByRole("region", { name: "Reporter contact" })];

test("Three buildings, mixed packages: commercial configuration and operations", async ({
  browser,
}) => {
  const ids = JSON.parse(readFileSync(`${OUT}/ids.json`, "utf8")) as DemoIds;
  const today = localSql<{ d: string }>(
    "select to_char((now() at time zone 'Africa/Kampala')::date, 'YYYY-MM-DD') as d",
  )[0]!.d;

  // ===== Part 1: commercial configuration through the restricted CLI (personal logins) =====
  cli(CLI_DIR, "c01-whoami-operator-a.txt", [...OPA, "whoami"]);
  cli(CLI_DIR, "c02-plans-unpublished-validation-versions.txt", [...OPA, "plans"]);
  const agreement = (
    JSON.parse(
      cli(CLI_DIR, "c03-master-agreement.txt", [
        ...OPA,
        "agreement-create",
        SLUG,
        "monthly",
        today,
        "-",
        "--status",
        "pilot",
        "--notes",
        "Synthetic demonstration agreement (not a real customer)",
      ]),
    ) as { agreement_id: string }[]
  )[0]!.agreement_id;
  const name = (k: "A" | "B" | "C") => `${SLUG}/${DEMO.buildings[k].name}`;
  cli(CLI_DIR, "c04a-subscribe-A-essential.txt", [
    ...OPA,
    "subscribe",
    agreement,
    name("A"),
    DEMO.buildings.A.plan,
    "10",
    today,
    "-",
    "--reason",
    "Acacia Court: Essential pilot",
  ]);
  cli(CLI_DIR, "c04b-subscribe-B-professional.txt", [
    ...OPB,
    "subscribe",
    agreement,
    name("B"),
    DEMO.buildings.B.plan,
    "35",
    today,
    "-",
    "--reason",
    "Baobab House: Professional pilot",
  ]);
  cli(CLI_DIR, "c04c-subscribe-C-business.txt", [
    ...OPB,
    "subscribe",
    agreement,
    name("C"),
    DEMO.buildings.C.plan,
    "90",
    today,
    "-",
    "--reason",
    "Cedar Plaza: Business pilot",
  ]);
  cli(CLI_DIR, "c05a-capacity-C-before-suite-classification.txt", [...OPA, "capacity", name("C")]);
  for (const room of ["Suite 9A front office", "Suite 9A back office", "Suite 9A store room"]) {
    cli(CLI_DIR, `c05b-classify-${room.split(" ").slice(-2).join("-")}.txt`, [
      ...OPA,
      "classify",
      name("C"),
      ids.spaces[`C:${room}`]!,
      "suite",
      "Suite 9A",
      "--reason",
      "one independently managed suite of three rooms",
    ]);
  }
  for (const k of ["A", "B", "C"] as const)
    cli(CLI_DIR, `c06-capacity-${k}.txt`, [...OPA, "capacity", name(k)]);
  cli(CLI_DIR, "c07-subscriptions-mixed-plans.txt", [...OPA, "subscriptions", SLUG]);
  cli(
    CLI_DIR,
    "c08-planned-capability-refused.txt",
    [
      ...OPA,
      "capability-set",
      agreement,
      "planned.advanced_analytics",
      "true",
      "--reason",
      "probe",
    ],
    true,
  );
  cli(
    CLI_DIR,
    "c09-cross-organisation-subscription-refused.txt",
    [
      ...OPA,
      "subscribe",
      agreement,
      ids.otherBuilding,
      "essential@1",
      "5",
      today,
      "-",
      "--reason",
      "probe",
    ],
    true,
  );
  cli(CLI_DIR, "c10-capabilities-registry.txt", [...OPA, "capabilities"]);
  cli(CLI_DIR, "c11-status-A-before-acceptance.txt", [...OPA, "status", name("A")]);

  // ===== Part 2: setup screens and reporting codes (administrator) =====
  const admin = await signIn(browser, S.admin.email);
  await admin.goto(`/o/${SLUG}`);
  await expect(admin.getByRole("heading", { level: 1 })).toBeVisible();
  await shot(
    admin,
    "01-administrator-overview-three-buildings",
    "desktop",
    "Setup",
    "One organisation, three buildings",
  );
  await admin.goto(`/o/${SLUG}/b/${ids.buildings.C}`);
  await expect(admin.getByText("Suite 9A front office").first()).toBeVisible();
  await shot(
    admin,
    "02-building-C-configuration",
    "desktop",
    "Setup",
    "Cedar Plaza: floors, offices, suite rooms and shared areas",
  );
  const codes = {
    A: await createCode(admin, ids, "A", office("A", 1, 1)),
    B1: await createCode(admin, ids, "B", office("B", 2, 3)),
    B2: await createCode(admin, ids, "B", office("B", 4, 6)),
    C1: await createCode(admin, ids, "C", office("C", 3, 2)),
    C2: await createCode(admin, ids, "C", office("C", 5, 1)),
    C3: await createCode(admin, ids, "C", office("C", 5, 2)),
    C4: await createCode(admin, ids, "C", office("C", 5, 3)),
    Cx: await createCode(admin, ids, "C", office("C", 7, 4)),
  };
  await shot(
    admin,
    "03-reporting-code-sign",
    "desktop",
    "Setup",
    "Printable QR sign (address masked)",
    [admin.getByTestId("sign-url")],
  );

  // ===== Part 3: Building A (Essential) - digital technicians with accounts =====
  const A = await guestReport(
    browser,
    codes.A,
    "Air conditioning and ventilation",
    "(simulated) The air conditioning in A-101 is blowing warm air.",
    { form: "04-A-occupant-report", done: "05-A-report-confirmation", part: "A: digital" },
  );
  const mgrA = await signIn(browser, S.managerA.email);
  await mgrA.goto(`/o/${SLUG}/requests/${A.id}`);
  await mgrA.getByRole("button", { name: "Acknowledge" }).click();
  await expect(mgrA.getByRole("status").filter({ hasText: "Request acknowledged." })).toBeVisible();
  await mgrA.getByLabel("Person or contractor").selectOption({ label: S.techA1.name });
  await mgrA.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(mgrA.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();
  await shot(
    mgrA,
    "06-A-manager-assigns-digital-technician",
    "desktop",
    "A: digital",
    "Assignment to a technician with an account",
    contactMask(mgrA),
  );
  const techA = await signIn(browser, S.techA1.email, MOBILE);
  await techA.waitForURL(new RegExp(`/o/${SLUG}/work$`));
  await techA.getByRole("link", { name: A.reference }).click();
  await expect(techA.getByRole("heading", { level: 1 })).toContainText(A.reference);
  await techA.getByRole("button", { name: "Start work" }).click();
  await expect(techA.getByRole("status").filter({ hasText: "Work started." })).toBeVisible();
  await shot(
    techA,
    "07-A-technician-workspace",
    "mobile",
    "A: digital",
    "Technician works the request on a phone",
  );
  await techA
    .getByLabel("What was done", { exact: true })
    .fill("(simulated) Cleaned the filters and recharged; cooling normally.");
  await techA.getByRole("button", { name: "Mark as resolved" }).click();
  await expect(techA.getByRole("status").filter({ hasText: "Resolution recorded." })).toBeVisible();
  await A.phone.goto(A.tracking);
  await expect(A.phone.getByRole("heading", { name: "Is the problem fixed?" })).toBeVisible();
  await shot(A.phone, "08-A-occupant-tracking", "mobile", "A: digital", "Occupant tracking page");
  await A.phone.getByRole("button", { name: "Yes, it's fixed" }).click();
  await expect(A.phone.locator("dl")).toContainText("Closed: you confirmed it's fixed");
  await shot(
    A.phone,
    "09-A-occupant-confirms-fixed",
    "mobile",
    "A: digital",
    "Resolution confirmed by the occupant",
  );

  // ===== Part 4: Building B (Professional) - internal technicians without accounts =====
  const B1 = await guestReport(
    browser,
    codes.B1,
    "Electrical and lighting",
    "(simulated) Two ceiling lights are out in B-203.",
    { form: "10-B-occupant-report", done: "11-B-report-confirmation", part: "B: manager-assisted" },
  );
  const B2 = await guestReport(
    browser,
    codes.B2,
    "Plumbing and water",
    "(simulated) The kitchenette tap in B-406 is leaking.",
  );
  const mgrB = await signIn(browser, S.managerB.email);
  const [basic, noPhone] = DEMO.personnelB.map((p) => p.name);
  await mgrB.goto(`/o/${SLUG}/requests/${B1.id}`);
  await mgrB.getByRole("button", { name: "Acknowledge" }).click();
  await expect(mgrB.getByRole("status").filter({ hasText: "Request acknowledged." })).toBeVisible();
  await choose(mgrB.getByLabel("Person or contractor"), basic!);
  await mgrB.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(mgrB.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();
  await expect(mgrB.getByText(`${basic} has no account`)).toBeVisible();
  const contact = mgrB.locator("section").filter({ hasText: "Record contact with the assignee" });
  await contact.getByLabel("What happened").selectOption("instructions_given");
  await contact.getByLabel("How").selectOption("phone");
  await contact
    .getByLabel("Details (optional)")
    .fill("(simulated) Called at 09:10; spare tubes are in the B store.");
  await contact.getByRole("button", { name: "Record contact" }).click();
  await expect(mgrB.getByRole("status").filter({ hasText: "Contact recorded." })).toBeVisible();
  await mgrB.getByLabel(`How did ${basic} report this?`).first().selectOption("phone");
  await mgrB.getByRole("button", { name: "Record that the work has started" }).click();
  await expect(mgrB.getByText("Work started.")).toBeVisible();
  await mgrB.getByLabel("What was done").fill("(simulated) Replaced two tubes; lights working.");
  await mgrB.getByLabel(`How did ${basic} report this?`).selectOption("phone");
  await mgrB.getByRole("button", { name: "Mark as resolved" }).click();
  await expect(mgrB.getByText("Resolution recorded.")).toBeVisible();
  const historyB = mgrB.getByRole("list", { name: "Activity" });
  await expect(historyB).toContainText(`for ${basic} (by phone)`);
  await shot(
    mgrB,
    "12-B-manager-assisted-basic-phone",
    "desktop",
    "B: manager-assisted",
    "Basic-phone technician: manager records instructions, start and fix (by phone)",
    contactMask(mgrB),
  );
  await mgrB.goto(`/o/${SLUG}/requests/${B2.id}`);
  await mgrB.getByRole("button", { name: "Acknowledge" }).click();
  await expect(mgrB.getByRole("status").filter({ hasText: "Request acknowledged." })).toBeVisible();
  await choose(mgrB.getByLabel("Person or contractor"), noPhone!);
  await mgrB.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(mgrB.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();
  const contact2 = mgrB.locator("section").filter({ hasText: "Record contact with the assignee" });
  await contact2.getByLabel("What happened").selectOption("instructions_given");
  await contact2.getByLabel("How").selectOption("in_person");
  await contact2
    .getByLabel("Details (optional)")
    .fill("(simulated) Met at the B workshop; showed the leaking tap.");
  await contact2.getByRole("button", { name: "Record contact" }).click();
  await expect(mgrB.getByRole("status").filter({ hasText: "Contact recorded." })).toBeVisible();
  await mgrB.getByLabel(`How did ${noPhone} report this?`).first().selectOption("in_person");
  await mgrB.getByRole("button", { name: "Record that the work has started" }).click();
  await expect(mgrB.getByText("Work started.")).toBeVisible();
  await expect(mgrB.getByRole("list", { name: "Activity" })).toContainText(
    `Instructions given · ${noPhone} · In person`,
  );
  await shot(
    mgrB,
    "13-B-manager-assisted-no-phone",
    "desktop",
    "B: manager-assisted",
    "No-phone technician: in-person coordination recorded by the manager",
    contactMask(mgrB),
  );
  await B1.phone.goto(B1.tracking);
  await expect(B1.phone.locator("body")).not.toContainText(basic!);
  await expect(B1.phone.locator("body")).not.toContainText("spare tubes");
  await shot(
    B1.phone,
    "14-B-occupant-tracking-no-internal-names",
    "mobile",
    "B: manager-assisted",
    "Occupant sees status only: no names, channels or internal notes",
  );

  // ===== Part 5: Building C (Business) - digital staff, independent contractor, external company =====
  const mgrC = await signIn(browser, S.managerC.email);
  const [electrician, company] = DEMO.personnelC;
  const Cx = await guestReport(
    browser,
    codes.Cx,
    "Electrical and lighting",
    "(simulated) Sockets in C-704 have no power.",
  );
  await mgrC.goto(`/o/${SLUG}/requests/${Cx.id}`);
  await mgrC.getByRole("button", { name: "Acknowledge" }).click();
  await expect(mgrC.getByRole("status").filter({ hasText: "Request acknowledged." })).toBeVisible();
  await choose(mgrC.getByLabel("Person or contractor"), electrician!.name);
  await mgrC.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(mgrC.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();
  await shot(
    mgrC,
    "15-C-independent-contractor",
    "desktop",
    "C: mixed workforce",
    "Independent contractor assigned",
    contactMask(mgrC),
  );

  const C = [
    await guestReport(
      browser,
      codes.C2,
      "Air conditioning and ventilation",
      "(simulated) No cooling in C-501 since this morning.",
    ),
    await guestReport(
      browser,
      codes.C3,
      "Air conditioning and ventilation",
      "(simulated) C-502 is very warm; the AC is not cooling.",
    ),
    await guestReport(
      browser,
      codes.C4,
      "Air conditioning and ventilation",
      "(simulated) Warm air from the vents in C-503.",
    ),
  ];
  await mgrC.goto(`/o/${SLUG}/requests`);
  for (const r of C)
    await mgrC
      .getByRole("checkbox", { name: `Select ${r.reference}` })
      .first()
      .check();
  await mgrC.getByRole("button", { name: "Group selected into incident" }).click();
  await mgrC.getByLabel("Incident title").fill("Level 5 cooling failure (simulated)");
  await mgrC
    .getByLabel(/Description/)
    .fill("(simulated) Shared chiller fault affecting several Level 5 offices (internal).");
  await mgrC.getByRole("button", { name: "Create incident" }).click();
  await expect(mgrC.getByRole("status").filter({ hasText: "Incident created." })).toBeVisible();
  await choose(mgrC.getByLabel("Owner", { exact: true }), company!.name);
  await mgrC.getByRole("button", { name: "Save owner" }).click();
  await expect(mgrC.getByRole("status").filter({ hasText: "Owner saved." })).toBeVisible();
  await mgrC.getByRole("button", { name: "Start work on incident" }).click();
  await expect(mgrC.getByRole("status").filter({ hasText: "Work started" })).toBeVisible();
  await mgrC
    .getByLabel("Update text")
    .fill(
      "Our cooling contractor is repairing the shared system serving Level 5. We expect cooling back this afternoon.",
    );
  await mgrC.getByRole("button", { name: "Publish to linked reports" }).click();
  await expect(
    mgrC.getByRole("status").filter({ hasText: "Update published to 3 linked reports." }),
  ).toBeVisible();
  await shot(
    mgrC,
    "16-C-shared-incident-external-company",
    "desktop",
    "C: shared incident",
    "Shared incident owned by an external maintenance company contact",
  );
  for (const r of C) {
    await r.phone.goto(r.tracking);
    await expect(r.phone.getByText(/expect cooling back this afternoon/)).toBeVisible();
    const body = (await r.phone.locator("body").textContent()) ?? "";
    for (const other of C.filter((x) => x !== r)) expect(body).not.toContain(other.reference);
  }
  await shot(
    C[1]!.phone,
    "17-C-occupant-sees-shared-update",
    "mobile",
    "C: shared incident",
    "Each occupant sees the shared update on their own report only",
  );
  const C1 = await guestReport(
    browser,
    codes.C1,
    "Doors, windows and locks",
    "(simulated) The C-302 door lock is stiff.",
  );
  await mgrC.goto(`/o/${SLUG}/requests/${C1.id}`);
  await mgrC.getByRole("button", { name: "Acknowledge" }).click();
  await expect(mgrC.getByRole("status").filter({ hasText: "Request acknowledged." })).toBeVisible();
  await mgrC.getByLabel("Person or contractor").selectOption({ label: S.techC1.name });
  await mgrC.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(mgrC.getByRole("status").filter({ hasText: "Assigned." })).toBeVisible();
  const techC = await signIn(browser, S.techC1.email, MOBILE);
  await techC.waitForURL(new RegExp(`/o/${SLUG}/work$`));
  await expect(techC.getByRole("link", { name: C1.reference })).toBeVisible();
  await expect(techC.getByRole("link", { name: A.reference })).toHaveCount(0);
  await shot(
    techC,
    "18-C-digital-technician-work-list",
    "mobile",
    "C: mixed workforce",
    "Cedar technician sees only their own building's work",
  );

  // ===== Part 6: isolation =====
  await mgrA.goto(`/o/${SLUG}/requests?status=all`);
  await expect(mgrA.getByRole("row").filter({ hasText: A.reference })).toBeVisible();
  for (const r of [B1, B2, Cx, ...C])
    await expect(mgrA.getByRole("row").filter({ hasText: r.reference })).toHaveCount(0);
  await mgrA.goto(`/o/${SLUG}/requests/${B1.id}`);
  await expect(mgrA.locator("body")).not.toContainText("Two ceiling lights are out");
  await shot(
    mgrA,
    "19-cross-building-request-refused",
    "desktop",
    "Isolation",
    "Acacia manager opening a Baobab request: not available",
  );
  const other = await signIn(browser, S.otherAdmin.email, DESKTOP, DEMO.otherSlug);
  await other.goto(`/o/${SLUG}/requests/${A.id}`);
  await expect(other.locator("body")).not.toContainText("blowing warm air");
  await shot(
    other,
    "20-cross-organisation-refused",
    "desktop",
    "Isolation",
    "Another organisation's administrator cannot open this organisation's requests",
  );

  // ===== Part 7: capacity overage without interruption (Building A) =====
  await admin.goto(`/o/${SLUG}/b/${ids.buildings.A}`);
  for (const n of ["A-111 (new fit-out)", "A-112 (new fit-out)"]) {
    const add = admin.getByRole("region", { name: "Add space" });
    await add.getByLabel("Space name").fill(n);
    await add.getByLabel("Kind of space").selectOption("office");
    const floor = add.getByLabel("Floor");
    if (await floor.count()) await choose(floor, "Level 1");
    await add.getByRole("button", { name: "Add space" }).click();
    await expect(add.getByRole("status")).toContainText("Space added.");
    await admin.reload();
  }
  ids.spaces["A:A-111 (new fit-out)"] = localSql<{ id: string }>(
    `select id from public.spaces where building_id = '${ids.buildings.A}' and name = 'A-111 (new fit-out)'`,
  )[0]!.id;
  await shot(
    admin,
    "21-A-two-offices-added-after-contracting",
    "desktop",
    "Capacity",
    "Two offices added after contracting 10 units",
  );
  const overage = JSON.parse(
    cli(CLI_DIR, "c12-capacity-A-above-contracted.txt", [...OPA, "capacity", name("A")]),
  ) as {
    calculated_units: number;
    contracted_units: number;
    position: string;
  };
  expect(overage).toMatchObject({
    calculated_units: 12,
    contracted_units: 10,
    position: "above_contracted",
  });
  const newCode = await createCode(admin, ids, "A", "A-111 (new fit-out)");
  const N = await guestReport(
    browser,
    newCode,
    "Something else",
    "(simulated) The new office in A-111 has no blinds yet.",
    {
      form: "22-A-report-from-office-above-capacity",
      done: "23-A-confirmation-above-capacity",
      part: "Capacity",
    },
  );
  expect(N.reference).toMatch(/^R-/);

  // ===== Part 8: customer acceptance (API, as the customer administrator) and platform readiness =====
  const status = readLocalStatus();
  const customer = createClient(status.apiUrl, status.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInError } = await customer.auth.signInWithPassword({
    email: S.admin.email,
    password: PASSWORD,
  });
  expect(signInError).toBeNull();
  const accepted = await customer.rpc(
    "building_accept_operations" as never,
    { p_organization_id: ids.org, p_building_id: ids.buildings.B } as never,
  );
  expect(accepted.error).toBeNull();
  writeFileSync(
    `${CLI_DIR}/c13-customer-acceptance-B.txt`,
    `Customer administrator (${S.admin.name}) calls public.building_accept_operations for ${DEMO.buildings.B.name} as an authenticated user.\nResult: acceptance id ${String(accepted.data)}\n`,
  );
  cli(CLI_DIR, "c14-status-B-after-acceptance-only.txt", [...OPA, "status", name("B")]);
  // First record: a real verified check fails while the local notification queue has a backlog
  // (no delivery worker runs during the walkthrough). Then deliver to LOCAL Mailpit only and
  // record again.
  cli(CLI_DIR, "c15a-readiness-B-queue-backlog-check-fails.txt", [...RV, "record", name("B")]);
  cli(CLI_DIR, "c15b-status-B-readiness-check-failed.txt", [...RV, "status", name("B")]);
  const worker = spawnSync("pnpm", ["-s", "notify:worker", "--once"], {
    timeout: 120_000,
    killSignal: "SIGKILL",
    encoding: "utf8",
  });
  expect(worker.status, "local notification worker (Mailpit only)").toBe(0);
  cli(CLI_DIR, "c15c-readiness-B-after-local-delivery.txt", [...RV, "record", name("B")]);
  cli(CLI_DIR, "c16-status-B-all-three-records.txt", [...RV, "status", name("B")]);
  expect(readFileSync(`${CLI_DIR}/c16-status-B-all-three-records.txt`, "utf8")).toContain(
    '"all_three_recorded": true',
  );
  const { data: customerView } = await customer.rpc(
    "building_go_live_status" as never,
    { p_organization_id: ids.org, p_building_id: ids.buildings.B } as never,
  );
  writeFileSync(
    `${CLI_DIR}/c17-customer-view-status-B.json`,
    JSON.stringify(customerView, null, 2),
  );
  cli(CLI_DIR, "c18-status-C-no-acceptance.txt", [...OPA, "status", name("C")]);
  cli(CLI_DIR, "c19-reviewer-identity.txt", ["--reviewer", DEMO.reviewer, "whoami"]);

  // ===== Part 9: commercial audit attribution =====
  cli(CLI_DIR, "c20-commercial-audit-log.txt", [...OPA, "changes", "40"]);
  const audit = readFileSync(`${CLI_DIR}/c20-commercial-audit-log.txt`, "utf8");
  expect(audit).toContain(`op_local_${DEMO.operators.a}`);
  expect(audit).toContain(`op_local_${DEMO.operators.b}`);

  const unmarked = localSql<{ n: number }>(
    `select count(*)::int as n from public.tickets where organization_id = '${ids.org}' and description not like '(simulated)%'`,
  );
  expect(unmarked[0]!.n).toBe(0);
  writeFileSync(
    `${OUT}/capture-log.json`,
    JSON.stringify(
      { capturedAt: new Date().toISOString(), run: process.env.DEMO_RUN, screenshots: manifest },
      null,
      2,
    ),
  );
});
