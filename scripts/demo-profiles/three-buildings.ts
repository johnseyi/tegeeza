/**
 * COMM-001 generic commercial demonstration: one SYNTHETIC property management organisation with
 * three buildings on different subscribed packages, plus a second synthetic organisation for
 * isolation checks. Nothing here describes a real customer.
 *
 * Non-destructive by construction: every run is a separate copy keyed by DEMO_RUN (own
 * organisation slugs and @example.test staff accounts). It never resets the database. Commercial configuration is done ONLY
 * through the restricted CLI (scripts/commercial.ts) as personal operator logins.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

import {
  assertNotProduction,
  localSql,
  readLocalStatus,
  sqlLiteral,
} from "../lib/local-supabase.ts";
import { provisionStaff } from "../lib/staff-core.ts";

export const RUN = process.env.DEMO_RUN ?? "";
if (!/^[a-z0-9]{1,12}$/.test(RUN))
  throw new Error("DEMO_RUN must be 1-12 lowercase letters or digits.");

const mail = (who: string) => `${who}.tb${RUN}@example.test`;

export const DEMO = {
  slug: `tegeeza-demo-${RUN}`,
  orgName: "Kampala Office Estates (synthetic)",
  otherSlug: `other-estate-${RUN}`,
  otherOrgName: "Other Estate Company (synthetic)",
  operators: { a: "sales_a", b: "sales_b" },
  reviewer: "platform_a",
  buildings: {
    A: {
      name: "Acacia Court (synthetic)",
      plan: "essential@1",
      contracted: 10,
      floors: 2,
      officesPerFloor: 5,
      prefix: "A",
    },
    B: {
      name: "Baobab House (synthetic)",
      plan: "professional@1",
      contracted: 35,
      floors: 5,
      officesPerFloor: 7,
      prefix: "B",
    },
    C: {
      name: "Cedar Plaza (synthetic)",
      plan: "business@1",
      contracted: 90,
      floors: 9,
      officesPerFloor: 10,
      prefix: "C",
    },
  },
  staff: {
    admin: { email: mail("admin"), name: "Estate Administrator (synthetic)" },
    managerA: { email: mail("manager.a"), name: "Acacia Building Manager (synthetic)" },
    managerB: { email: mail("manager.b"), name: "Baobab Building Manager (synthetic)" },
    managerC: { email: mail("manager.c"), name: "Cedar Building Manager (synthetic)" },
    techA1: { email: mail("tech.a1"), name: "Acacia Technician One (synthetic)" },
    techA2: { email: mail("tech.a2"), name: "Acacia Technician Two (synthetic)" },
    techC1: { email: mail("tech.c1"), name: "Cedar Technician (synthetic)" },
    otherAdmin: { email: mail("other.admin"), name: "Other Estate Administrator (synthetic)" },
  },
  personnelB: [
    { name: "Basic Phone Technician (synthetic)", phone: "+256 700 000 301" },
    { name: "No Phone Technician (synthetic)", phone: null },
  ],
  personnelC: [
    {
      name: "Independent Electrician (synthetic)",
      company: null,
      phone: "+256 700 000 302",
      email: "electrician.tb@example.test",
    },
    {
      name: "Duty Contact (synthetic)",
      company: "Cool Air Services (synthetic)",
      phone: "+256 700 000 303",
      email: "dispatch.coolair.tb@example.test",
    },
  ],
} as const;

export type BuildingKey = keyof typeof DEMO.buildings;
export type DemoIds = {
  org: string;
  other: string;
  otherBuilding: string;
  buildings: Record<BuildingKey, string>;
  floors: Record<BuildingKey, string[]>;
  /** Space ids by name. */
  spaces: Record<string, string>;
};

/** Office name for building, floor (1-based) and number. */
export const office = (b: BuildingKey, floor: number, n: number) =>
  `${DEMO.buildings[b].prefix}-${floor}${String(n).padStart(2, "0")}`;

export async function setupThreeBuildings(password: string): Promise<DemoIds> {
  assertNotProduction();
  const status = readLocalStatus();
  if (localSql(`select 1 from public.organizations where slug = ${sqlLiteral(DEMO.slug)}`).length) {
    throw new Error("This demonstration run already exists; use a new DEMO_RUN.");
  }
  const s = DEMO.staff;
  await provisionStaff(
    {
      email: s.admin.email,
      org: DEMO.slug,
      role: "org_admin",
      bootstrapOrgName: DEMO.orgName,
      displayName: s.admin.name,
      password,
    },
    status,
  );
  await provisionStaff(
    {
      email: s.otherAdmin.email,
      org: DEMO.otherSlug,
      role: "org_admin",
      bootstrapOrgName: DEMO.otherOrgName,
      displayName: s.otherAdmin.name,
      password,
    },
    status,
  );
  const org = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(DEMO.slug)}`,
  )[0]!.id;
  const other = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(DEMO.otherSlug)}`,
  )[0]!.id;

  const ids: DemoIds = {
    org,
    other,
    otherBuilding: "",
    buildings: {} as DemoIds["buildings"],
    floors: {} as DemoIds["floors"],
    spaces: {},
  };
  const guidance =
    "For fire, injury or any immediate danger, follow the posted emergency procedures and contact emergency services. (Synthetic demonstration guidance.)";
  for (const key of ["A", "B", "C"] as const) {
    const b = DEMO.buildings[key];
    const building = localSql<{ id: string }>(
      `insert into public.buildings (organization_id, name, address, timezone, emergency_message)
       values ('${org}', ${sqlLiteral(b.name)}, 'Kampala (synthetic address)', 'Africa/Kampala', ${sqlLiteral(guidance)}) returning id`,
    )[0]!.id;
    ids.buildings[key] = building;
    ids.floors[key] = [];
    for (let f = 0; f <= b.floors; f++) {
      const floor = localSql<{ id: string }>(
        `insert into public.floors (organization_id, building_id, label, sort_order)
         values ('${org}', '${building}', ${sqlLiteral(f === 0 ? "Ground floor" : `Level ${f}`)}, ${f}) returning id`,
      )[0]!.id;
      ids.floors[key].push(floor);
    }
    // Offices on every upper floor; shared and service areas on the ground floor (excluded from
    // capacity by default).
    const rows: string[] = [];
    for (let f = 1; f <= b.floors; f++) {
      const count = key === "C" && f === b.floors ? b.officesPerFloor - 1 : b.officesPerFloor;
      for (let n = 1; n <= count; n++) {
        rows.push(
          `('${org}', '${building}', '${ids.floors[key][f]}', ${sqlLiteral(office(key, f, n))}, 'office')`,
        );
      }
    }
    const ground = ids.floors[key][0];
    rows.push(
      `('${org}', '${building}', '${ground}', 'Main entrance and lobby', 'common_area')`,
      `('${org}', '${building}', '${ground}', 'Ground floor restrooms', 'restroom')`,
      `('${org}', '${building}', '${ground}', 'Meeting room', 'meeting_room')`,
    );
    if (key === "C") {
      // One independently managed suite made of three rooms (classified as one unit by the
      // commercial operator), a shared office and parking.
      const top = ids.floors.C[b.floors];
      rows.push(
        `('${org}', '${building}', '${top}', 'Suite 9A front office', 'office')`,
        `('${org}', '${building}', '${top}', 'Suite 9A back office', 'office')`,
        `('${org}', '${building}', '${top}', 'Suite 9A store room', 'office')`,
        `('${org}', '${building}', '${ground}', 'Basement parking', 'parking')`,
      );
    }
    localSql(
      `insert into public.spaces (organization_id, building_id, floor_id, name, kind) values ${rows.join(", ")}`,
    );
    for (const r of localSql<{ id: string; name: string }>(
      `select id, name from public.spaces where building_id = '${building}'`,
    )) {
      ids.spaces[`${key}:${r.name}`] = r.id;
    }
  }
  ids.otherBuilding = localSql<{ id: string }>(
    `insert into public.buildings (organization_id, name) values ('${other}', 'Other Estate Tower (synthetic)') returning id`,
  )[0]!.id;

  // Staff accounts (random password held in memory by the walkthrough; never printed).
  for (const [who, role] of [
    ["managerA", "building_manager"],
    ["managerB", "building_manager"],
    ["managerC", "building_manager"],
    ["techA1", "technician"],
    ["techA2", "technician"],
    ["techC1", "technician"],
  ] as const) {
    await provisionStaff(
      { email: s[who].email, org: DEMO.slug, role, displayName: s[who].name, password },
      status,
    );
  }
  const member = (email: string) =>
    `(select m.id from public.organization_memberships m join auth.users u on u.id = m.user_id
       where m.organization_id = '${org}' and u.email = ${sqlLiteral(email)})`;
  for (const [mgr, key] of [
    ["managerA", "A"],
    ["managerB", "B"],
    ["managerC", "C"],
  ] as const) {
    localSql(`insert into public.building_assignments (organization_id, membership_id, building_id)
              values ('${org}', ${member(s[mgr].email)}, '${ids.buildings[key]}')`);
  }
  // Building-specific workforce configurations.
  const person = (sql: string, building: BuildingKey) => {
    const id = localSql<{ id: string }>(sql + " returning id")[0]!.id;
    localSql(`insert into public.personnel_building_scopes (organization_id, personnel_id, building_id)
              values ('${org}', '${id}', '${ids.buildings[building]}')`);
  };
  for (const [who, key] of [
    ["techA1", "A"],
    ["techA2", "A"],
    ["techC1", "C"],
  ] as const) {
    person(
      `insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name)
            values ('${org}', 'staff', ${member(s[who].email)}, ${sqlLiteral(s[who].name)})`,
      key,
    );
  }
  for (const p of DEMO.personnelB) {
    person(
      `insert into public.maintenance_personnel (organization_id, kind, display_name, phone)
            values ('${org}', 'staff', ${sqlLiteral(p.name)}, ${p.phone ? sqlLiteral(p.phone) : "null"})`,
      "B",
    );
  }
  for (const p of DEMO.personnelC) {
    person(
      `insert into public.maintenance_personnel (organization_id, kind, display_name, company_name, phone, email)
            values ('${org}', 'contractor', ${sqlLiteral(p.name)}, ${p.company ? sqlLiteral(p.company) : "null"},
                    ${sqlLiteral(p.phone)}, ${sqlLiteral(p.email)})`,
      "C",
    );
  }
  return ids;
}

/** Runs one restricted-CLI command as a personal login and records it (no secrets in output). */
export function cli(dir: string, file: string, args: string[], expectFailure = false): string {
  const r = spawnSync("pnpm", ["-s", "commercial", ...args], {
    encoding: "utf8",
    timeout: 120_000,
    killSignal: "SIGKILL",
  });
  const shown = args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ");
  const output = `${r.stdout}${r.stderr}`.trim();
  writeFileSync(`${dir}/${file}`, `$ pnpm commercial ${shown}\n${output}\n(exit ${r.status})\n`);
  if (expectFailure ? r.status === 0 : r.status !== 0) {
    throw new Error(
      `commercial CLI ${expectFailure ? "unexpectedly succeeded" : "failed"}: ${shown}\n${output}`,
    );
  }
  return r.stdout;
}

/** Ensures the synthetic personal operator and reviewer logins exist (password rotated, not stored). */
export function ensurePersonalLogins(dir: string) {
  cli(dir, "c00-operator-a-login.txt", [
    "admin",
    "operator-add",
    DEMO.operators.a,
    "Commercial Operator A (synthetic)",
  ]);
  cli(dir, "c00-operator-b-login.txt", [
    "admin",
    "operator-add",
    DEMO.operators.b,
    "Commercial Operator B (synthetic)",
  ]);
  cli(dir, "c00-reviewer-login.txt", [
    "admin",
    "reviewer-add",
    DEMO.reviewer,
    "Platform Reviewer A (synthetic)",
  ]);
}
