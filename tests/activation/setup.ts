import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

import { localSql } from "../../scripts/lib/local-supabase.ts";

export const RUN = process.env.ACTIVATION_RUN!;
export const OUT = `test-results/activation-${RUN}`;
export const ORG_SLUG = `act-demo-${RUN}`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Runs one activation CLI command and keeps its transcript (no secrets are printed). */
export function cli(file: string, args: string[], expectFailure = false): string {
  const r = spawnSync("pnpm", ["-s", "activation", ...args], {
    encoding: "utf8",
    timeout: 120_000,
    killSignal: "SIGKILL",
  });
  const shown = args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ");
  const output = `${r.stdout}${r.stderr}`.trim();
  writeFileSync(
    `${OUT}/cli/${file}`,
    `$ pnpm activation ${shown}\n${output}\n(exit ${r.status})\n`,
  );
  if (expectFailure ? r.status === 0 : r.status !== 0)
    throw new Error(
      `activation CLI ${expectFailure ? "unexpectedly succeeded" : "failed"}: ${shown}\n${output}`,
    );
  return r.stdout;
}

/**
 * One synthetic organisation, two buildings: "Acacia Court" with all three prerequisites recorded,
 * "Baobab House" with none. Neither is activated. The LOCAL database is switched to enforce for
 * this run (teardown restores observe). Raw location codes stay in memory (process environment).
 */
export default function globalSetup() {
  for (const dir of [`${OUT}/desktop`, `${OUT}/mobile`, `${OUT}/cli`])
    mkdirSync(dir, { recursive: true });
  const [org] = localSql<{ id: string }>(
    `insert into public.organizations (slug, name) values ('${ORG_SLUG}', 'Kampala Office Estates (synthetic)') returning id`,
  );
  const o = org!.id;
  const admin = randomUUID();
  const manager = randomUUID();
  localSql(`insert into auth.users (id, email, aud, role) values
    ('${admin}', 'admin.${RUN}@example.test', 'authenticated', 'authenticated'),
    ('${manager}', 'manager.${RUN}@example.test', 'authenticated', 'authenticated')`);
  localSql(`insert into public.organization_memberships (organization_id, user_id, role)
            values ('${o}', '${admin}', 'org_admin')`);
  const [m] = localSql<{ id: string }>(
    `insert into public.organization_memberships (organization_id, user_id, role)
     values ('${o}', '${manager}', 'building_manager') returning id`,
  );
  localSql(`insert into public.issue_categories (organization_id, key, label, sort_order) values
    ('${o}', 'plumbing', 'Plumbing and water', 1), ('${o}', 'electrical', 'Electrical and lighting', 2), ('${o}', 'other', 'Something else', 9)`);
  const agreement = randomUUID();
  localSql(`begin; set local role commercial_owner;
    select set_config('commercial.reason', 'ACTIVATION-001 browser run (synthetic)', true);
    insert into commercial.agreements (id, organization_id, status, billing_preference, starts_on)
    values ('${agreement}', '${o}', 'active', 'monthly', (now() at time zone 'Africa/Kampala')::date - 10);
    commit;`);
  for (const [key, name, complete] of [
    ["A", "Acacia Court (synthetic)", true],
    ["B", "Baobab House (synthetic)", false],
  ] as const) {
    const [b] = localSql<{ id: string }>(
      `insert into public.buildings (organization_id, name, timezone, emergency_message, emergency_phone)
       values ('${o}', '${name}', 'Africa/Kampala',
               'For fire, injury or any immediate danger, leave by the marked exits and call the security desk. (Synthetic demonstration guidance.)',
               '+256 700 000 381') returning id`,
    );
    const [f] = localSql<{ id: string }>(
      `insert into public.floors (organization_id, building_id, label, sort_order) values ('${o}', '${b!.id}', 'Level 1', 1) returning id`,
    );
    const [s] = localSql<{ id: string }>(
      `insert into public.spaces (organization_id, building_id, floor_id, name, kind)
       values ('${o}', '${b!.id}', '${f!.id}', '${key}-101', 'office') returning id`,
    );
    const raw = `loc_${randomBytes(32).toString("base64url")}`;
    localSql(`insert into public.location_tokens (organization_id, building_id, space_id, token_hash)
              values ('${o}', '${b!.id}', '${s!.id}', '\\x${sha(raw)}'::bytea)`);
    process.env[`ACTIVATION_LOC_${key}`] = raw;
    process.env[`ACTIVATION_BUILDING_${key}`] = b!.id;
    if (!complete) continue;
    localSql(`insert into public.building_assignments (organization_id, membership_id, building_id)
              values ('${o}', '${m!.id}', '${b!.id}')`);
    const [p] = localSql<{ id: string }>(
      `insert into public.maintenance_personnel (organization_id, kind, display_name)
       values ('${o}', 'staff', 'Acacia Technician (synthetic)') returning id`,
    );
    localSql(`insert into public.personnel_building_scopes (organization_id, personnel_id, building_id)
              values ('${o}', '${p!.id}', '${b!.id}')`);
    localSql(`begin; set local role commercial_owner;
      select set_config('commercial.reason', 'ACTIVATION-001 browser run (synthetic)', true);
      insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from)
      values ('${agreement}', '${o}', '${b!.id}', (select id from commercial.plans where key = 'essential' and version = 1), 10,
              (now() at time zone 'Africa/Kampala')::date);
      commit;`);
    localSql(`begin; set local role authenticated;
      set local request.jwt.claims to '{"sub":"${admin}","role":"authenticated"}';
      select public.building_accept_operations('${o}', '${b!.id}'); commit;`);
    localSql(`begin; set local role readiness_owner;
      insert into readiness.technical_readiness (organization_id, building_id, verified_checks, verified_passed)
      values ('${o}', '${b!.id}', '{"synthetic_probe": {"value": "browser run", "passed": true}}', true);
      commit;`);
  }
  cli("c00-operator-add.txt", [
    "admin",
    "operator-add",
    "platform_a",
    "Platform Activation Operator A (synthetic)",
  ]);
  cli("c01-deployment-enforce.txt", [
    "admin",
    "deployment-set",
    "local",
    "enforce",
    "--reason",
    "ACTIVATION-001 browser run (restored to observe afterwards)",
  ]);
}
