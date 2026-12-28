import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

import { chromium, type FullConfig } from "@playwright/test";

import { localSql, readLocalStatus, sqlLiteral } from "../../scripts/lib/local-supabase";
import { provisionStaff } from "../../scripts/lib/staff-core";

import { AUTH_DIR, email, ORG, OTHER_ORG, PASSWORD, SCREENSHOT_DIR, storageFor } from "./fixtures";

/**
 * Provisions per-run synthetic users with the operator tooling (local stack only) and signs
 * the long-lived test roles in once (saved sessions avoid Auth rate limits). Sessions are
 * written under test-results/ (git-ignored) and deleted by global-teardown.
 */
export default async function globalSetup(config: FullConfig) {
  // Screenshots live outside the per-run artifact folder (they are copied into docs/evidence),
  // so clear them here to make sure they always come from THIS run.
  rmSync(SCREENSHOT_DIR, { recursive: true, force: true });
  for (const sub of ["lifecycle", "lite", "demo-001", "demo-002", "demo-003", "demo-004"])
    mkdirSync(`${SCREENSHOT_DIR}/${sub}`, { recursive: true });
  const status = readLocalStatus();
  await provisionStaff(
    {
      email: email("admin"),
      org: ORG,
      role: "org_admin",
      bootstrapOrgName: "E2E Properties (synthetic)",
      displayName: "E2E Admin",
      password: PASSWORD,
    },
    status,
  );
  await provisionStaff(
    {
      email: email("outsider"),
      org: OTHER_ORG,
      role: "org_admin",
      bootstrapOrgName: "E2E Other (synthetic)",
      password: PASSWORD,
    },
    status,
  );
  await provisionStaff(
    {
      email: email("manager"),
      org: ORG,
      role: "building_manager",
      displayName: "E2E Manager",
      password: PASSWORD,
    },
    status,
  );
  await provisionStaff(
    {
      email: email("tech"),
      org: ORG,
      role: "technician",
      displayName: "E2E Technician",
      password: PASSWORD,
    },
    status,
  );
  for (const who of [
    "signout-mobile",
    "signout-desktop",
    "expired-mobile",
    "expired-desktop",
    "redirect-mobile",
    "redirect-desktop",
  ]) {
    await provisionStaff(
      { email: email(who), org: ORG, role: "technician", password: PASSWORD },
      status,
    );
  }

  // Two buildings; the manager is assigned to "Tower" only.
  const [org] = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(ORG)}`,
  );
  const buildings = localSql<{ name: string; id: string }>(
    `insert into public.buildings (organization_id, name) values ('${org!.id}', 'Tower'), ('${org!.id}', 'Annex') returning name, id`,
  );
  const tower = buildings.find((b) => b.name === "Tower")!;
  const annex = buildings.find((b) => b.name === "Annex")!;
  localSql(
    `insert into public.building_assignments (organization_id, membership_id, building_id)
     select '${org!.id}', m.id, '${tower.id}' from public.organization_memberships m join auth.users u on u.id = m.user_id
     where m.organization_id = '${org!.id}' and u.email = ${sqlLiteral(email("manager"))}`,
  );
  // Guest-reporting fixtures (synthetic): floors, spaces, an occupant and reporting codes.
  const floors = localSql<{ name: string; id: string }>(
    `insert into public.floors (organization_id, building_id, label) values
       ('${org!.id}', '${tower.id}', 'Level 1'), ('${org!.id}', '${annex.id}', 'Annex G')
     returning label as name, id`,
  );
  const towerFloor = floors.find((f) => f.name === "Level 1")!;
  const annexFloor = floors.find((f) => f.name === "Annex G")!;
  const spaces = localSql<{ name: string; id: string; building_id: string }>(
    `insert into public.spaces (organization_id, building_id, floor_id, name, kind) values
       ('${org!.id}', '${tower.id}', '${towerFloor.id}', 'Office 101', 'office'),
       ('${org!.id}', '${tower.id}', '${towerFloor.id}', 'Tower Lobby', 'common_area'),
       ('${org!.id}', '${tower.id}', '${towerFloor.id}', 'Office 102', 'office'),
       ('${org!.id}', '${tower.id}', '${towerFloor.id}', 'Office 103', 'office'),
       ('${org!.id}', '${annex.id}', '${annexFloor.id}', 'Annex Office', 'office'),
       ('${org!.id}', '${tower.id}', '${towerFloor.id}', 'Rate Room', 'office')
     returning name, id, building_id`,
  );
  const [tenant] = localSql<{ id: string }>(
    `insert into public.tenant_companies (organization_id, name) values ('${org!.id}', 'Synthetic Occupant Ltd') returning id`,
  );
  const office101 = spaces.find((x) => x.name === "Office 101")!;
  localSql(
    `insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on)
     values ('${org!.id}', '${tower.id}', '${office101.id}', '${tenant!.id}', 'exclusive', date '2026-01-01')`,
  );
  const codes: Record<string, string> = {};
  for (const space of spaces) {
    if (space.name === "Office 103") continue; // left without a code for the QR UI test
    const raw = `loc_${randomBytes(32).toString("base64url")}`;
    const hash = createHash("sha256").update(raw).digest("hex");
    localSql(
      `insert into public.location_tokens (organization_id, building_id, space_id, token_hash)
       values ('${org!.id}', '${space.building_id}', '${space.id}', '\\x${hash}'::bytea)`,
    );
    codes[space.name] = raw;
  }
  // A revoked code for the "revoked" case.
  const revokedRaw = `loc_${randomBytes(32).toString("base64url")}`;
  const office102 = spaces.find((x) => x.name === "Office 102")!;
  localSql(
    `insert into public.location_tokens (organization_id, building_id, space_id, token_hash)
     values ('${org!.id}', '${tower.id}', '${office102.id}', '\\x${createHash("sha256").update(revokedRaw).digest("hex")}'::bytea)`,
  );
  localSql(
    `update public.location_tokens set status = 'revoked' where space_id = '${office102.id}' and status = 'active'`,
  );
  codes["revoked"] = revokedRaw;

  mkdirSync(AUTH_DIR, { recursive: true });
  // Synthetic per-run tokens for tests; removed by global-teardown (test-results is git-ignored).
  writeFileSync(
    `${AUTH_DIR}/ids-${process.env.E2E_RUN}.json`,
    JSON.stringify({
      tower: tower.id,
      annex: annex.id,
      org: org!.id,
      spaces: Object.fromEntries(spaces.map((x) => [x.name, x.id])),
      codes,
    }),
  );

  const baseURL = config.projects[0]?.use.baseURL ?? "http://localhost:3210";
  const browser = await chromium.launch();
  for (const who of ["admin", "manager", "tech"] as const) {
    const page = await browser.newPage({ baseURL });
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(email(who));
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    // Technicians land on their work list (GEN-008 §12); staff with setup roles on the overview.
    await page.waitForURL(new RegExp(`/o/${ORG}${who === "tech" ? "/work" : ""}$`));
    await page.context().storageState({ path: storageFor(who) });
    await page.close();
  }
  await browser.close();
}
