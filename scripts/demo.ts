/**
 * Demo scenarios 001 "The Broken AC" (GEN-007 §15) and 002 "From complaint to repair"
 * (GEN-008 §18). LOCAL ONLY, synthetic data only.
 *
 *   node scripts/demo.ts setup     # demo organisations, building, Office 204, staff and team
 *
 * Staff accounts receive a "choose your password" email in Mailpit (http://127.0.0.1:54324);
 * no passwords are printed or shared. See docs/DEMO_001.md for the full walkthrough.
 */
import {
  assertNotProduction,
  localSql,
  readLocalStatus,
  sqlLiteral,
} from "./lib/local-supabase.ts";
import { provisionStaff, setLocalTestPassword } from "./lib/staff-core.ts";

export const DEMO = {
  org: "demo-properties",
  orgName: "Kampala Demo Properties (synthetic)",
  otherOrg: "lakeside-estates",
  otherOrgName: "Lakeside Estates (synthetic)",
  building: "Nakasero Business Centre (synthetic)",
  floor: "Level 2",
  space: "Office 204",
  tenant: "Synthetic Traders Ltd",
  admin: "demo.admin@example.test",
  manager: "grace.manager@example.test",
  technician: "demo.technician@example.test",
  technicianName: "Demo Technician (synthetic)",
  contractorName: "Cool Air Services (synthetic)",
  otherStaff: "lakeside.admin@example.test",
};

/**
 * Maintenance team for Demo 002 (idempotent): a technician account (operator workflow) linked
 * as staff personnel, and a contractor contact without an account, both eligible for the demo
 * building.
 */
export async function ensureDemoTeam(options: { password?: string } = {}) {
  assertNotProduction();
  const status = readLocalStatus();
  const [ctx] = localSql<{ org: string; building: string }>(
    `select o.id as org, b.id as building from public.organizations o
     join public.buildings b on b.organization_id = o.id and b.name = ${sqlLiteral(DEMO.building)}
     where o.slug = ${sqlLiteral(DEMO.org)}`,
  );
  if (!ctx) throw new Error("Run the demo setup first.");
  const hasTech = localSql(
    `select 1 from public.organization_memberships m join auth.users u on u.id = m.user_id
     where m.organization_id = '${ctx.org}' and u.email = ${sqlLiteral(DEMO.technician)}`,
  );
  if (hasTech.length === 0) {
    await provisionStaff(
      {
        email: DEMO.technician,
        org: DEMO.org,
        role: "technician",
        displayName: DEMO.technicianName,
        ...(options.password ? { password: options.password } : {}),
      },
      status,
    );
  }
  localSql(`
    insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name)
    select '${ctx.org}', 'staff', m.id, ${sqlLiteral(DEMO.technicianName)}
    from public.organization_memberships m join auth.users u on u.id = m.user_id
    where m.organization_id = '${ctx.org}' and u.email = ${sqlLiteral(DEMO.technician)}
    on conflict do nothing`);
  localSql(`
    insert into public.maintenance_personnel (organization_id, kind, display_name, company_name, phone)
    select '${ctx.org}', 'contractor', ${sqlLiteral(DEMO.contractorName)}, ${sqlLiteral(DEMO.contractorName)}, '+256 700 000 000'
    where not exists (select 1 from public.maintenance_personnel where organization_id = '${ctx.org}' and display_name = ${sqlLiteral(DEMO.contractorName)})`);
  localSql(`
    insert into public.personnel_building_scopes (organization_id, personnel_id, building_id)
    select '${ctx.org}', p.id, '${ctx.building}' from public.maintenance_personnel p
    where p.organization_id = '${ctx.org}' on conflict do nothing`);
  // Repeatable runs: accounts created by an earlier run get THIS run's password (synthetic only).
  if (options.password) {
    for (const email of [DEMO.admin, DEMO.manager, DEMO.technician, DEMO.otherStaff]) {
      await setLocalTestPassword(email, options.password, status);
    }
  }
  return ctx;
}

export async function setupDemo(options: { password?: string } = {}) {
  assertNotProduction();
  const status = readLocalStatus();
  const exists = localSql(
    `select 1 from public.organizations where slug = ${sqlLiteral(DEMO.org)}`,
  );
  if (exists.length > 0) return { created: false };

  await provisionStaff(
    {
      email: DEMO.admin,
      org: DEMO.org,
      role: "org_admin",
      bootstrapOrgName: DEMO.orgName,
      displayName: "Demo Admin",
      password: options.password,
    },
    status,
  );
  await provisionStaff(
    {
      email: DEMO.otherStaff,
      org: DEMO.otherOrg,
      role: "org_admin",
      bootstrapOrgName: DEMO.otherOrgName,
      displayName: "Lakeside Admin",
      password: options.password,
    },
    status,
  );
  await provisionStaff(
    {
      email: DEMO.manager,
      org: DEMO.org,
      role: "building_manager",
      displayName: "Grace Manager",
      password: options.password,
    },
    status,
  );

  const [org] = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(DEMO.org)}`,
  );
  const [building] = localSql<{ id: string }>(
    `insert into public.buildings (organization_id, name, address) values ('${org!.id}', ${sqlLiteral(DEMO.building)}, 'Plot 0, Synthetic Avenue, Kampala') returning id`,
  );
  const [floor] = localSql<{ id: string }>(
    `insert into public.floors (organization_id, building_id, label, sort_order) values ('${org!.id}', '${building!.id}', ${sqlLiteral(DEMO.floor)}, 2) returning id`,
  );
  const [space] = localSql<{ id: string }>(
    `insert into public.spaces (organization_id, building_id, floor_id, name, kind) values ('${org!.id}', '${building!.id}', '${floor!.id}', ${sqlLiteral(DEMO.space)}, 'office') returning id`,
  );
  localSql(
    `insert into public.spaces (organization_id, building_id, floor_id, name, kind) values ('${org!.id}', '${building!.id}', '${floor!.id}', 'Level 2 Lobby', 'common_area')`,
  );
  const [tenant] = localSql<{ id: string }>(
    `insert into public.tenant_companies (organization_id, name) values ('${org!.id}', ${sqlLiteral(DEMO.tenant)}) returning id`,
  );
  localSql(
    `insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on) values ('${org!.id}', '${building!.id}', '${space!.id}', '${tenant!.id}', 'exclusive', date '2026-01-01')`,
  );
  localSql(
    `insert into public.building_assignments (organization_id, membership_id, building_id)
     select '${org!.id}', m.id, '${building!.id}' from public.organization_memberships m join auth.users u on u.id = m.user_id
     where m.organization_id = '${org!.id}' and u.email = ${sqlLiteral(DEMO.manager)}`,
  );
  await ensureDemoTeam(options);
  return { created: true, orgId: org!.id, buildingId: building!.id, spaceId: space!.id };
}

if (process.argv[2] === "setup") {
  setupDemo()
    .then((result) => {
      console.log(
        result.created
          ? `Demo created. Password links for ${DEMO.manager}, ${DEMO.technician}, ${DEMO.admin} and ${DEMO.otherStaff} are in Mailpit: http://127.0.0.1:54324`
          : "Demo already exists (run `pnpm db:reset` to start over).",
      );
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : "Demo setup failed.");
      process.exit(1);
    });
}
