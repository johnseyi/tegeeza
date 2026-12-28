-- SYNTHETIC DEVELOPMENT DATA ONLY. No real people, companies or buildings.
-- All emails use the reserved `.test` TLD. Users have no passwords and cannot sign in.
-- Applied by `supabase db reset` after migrations.

-- ---------------------------------------------------------------------------
-- Synthetic auth users (fixed ids for reproducibility)
-- ---------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change
)
values
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
   'admin.alpha@example.test', '{}', '{"display_name":"Alpha Admin (synthetic)"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated',
   'manager.alpha@example.test', '{}', '{"display_name":"Alpha Manager (synthetic)"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated',
   'tech.alpha@example.test', '{}', '{"display_name":"Alpha Technician (synthetic)"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated',
   'rep.alpha@example.test', '{}', '{"display_name":"Alpha Tenant Rep (synthetic)"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '20000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
   'admin.beta@example.test', '{}', '{"display_name":"Beta Admin (synthetic)"}', now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '90000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
   'support@example.test', '{}', '{"display_name":"Platform Support (synthetic)"}', now(), now(), '', '', '', '');

insert into private.platform_staff (user_id, role)
values ('90000000-0000-4000-8000-000000000001', 'support');

-- ---------------------------------------------------------------------------
-- Organisations via the controlled bootstrap procedure
-- ---------------------------------------------------------------------------
do $$
declare
  v_alpha uuid;
  v_beta uuid;
  v_tower uuid;
  v_annex uuid;
  v_plaza uuid;
  v_f1 uuid;
  v_f2 uuid;
  v_g uuid;
  v_tenant_a uuid;
  v_tenant_b uuid;
  v_manager_membership uuid;
  v_office uuid;
  v_shared uuid;
begin
  v_alpha := private.bootstrap_organization('alpha-properties', 'Alpha Properties (synthetic)',
    '10000000-0000-4000-8000-000000000001');
  v_beta := private.bootstrap_organization('beta-estates', 'Beta Estates (synthetic)',
    '20000000-0000-4000-8000-000000000001');

  insert into public.buildings (organization_id, name, address)
  values (v_alpha, 'Demo Tower', '1 Example Road (synthetic)') returning id into v_tower;
  insert into public.buildings (organization_id, name, address)
  values (v_alpha, 'Demo Annex', '3 Example Road (synthetic)') returning id into v_annex;
  insert into public.buildings (organization_id, name, address)
  values (v_beta, 'Sample Plaza', '9 Sample Avenue (synthetic)') returning id into v_plaza;

  insert into public.floors (organization_id, building_id, label, sort_order)
  values (v_alpha, v_tower, 'Ground', 0) returning id into v_g;
  insert into public.floors (organization_id, building_id, label, sort_order)
  values (v_alpha, v_tower, 'Level 1', 1) returning id into v_f1;
  insert into public.floors (organization_id, building_id, label, sort_order)
  values (v_alpha, v_tower, 'Level 2', 2) returning id into v_f2;
  insert into public.floors (organization_id, building_id, label, sort_order)
  values (v_alpha, v_annex, 'Ground', 0);
  insert into public.floors (organization_id, building_id, label, sort_order)
  values (v_beta, v_plaza, 'Ground', 0);

  insert into public.spaces (organization_id, building_id, floor_id, name, kind)
  values
    (v_alpha, v_tower, v_g, 'Main Lobby', 'common_area'),
    (v_alpha, v_tower, v_g, 'Ground Restroom', 'restroom'),
    (v_alpha, v_tower, v_f2, 'Suite 204 (vacant)', 'office');
  insert into public.spaces (organization_id, building_id, floor_id, name, kind)
  values (v_alpha, v_tower, v_f1, 'Suite 101', 'office') returning id into v_office;
  insert into public.spaces (organization_id, building_id, floor_id, name, kind)
  values (v_alpha, v_tower, v_f1, 'Co-working Room', 'shared_office') returning id into v_shared;

  insert into public.tenant_companies (organization_id, name)
  values (v_alpha, 'Example Tenant One (synthetic)') returning id into v_tenant_a;
  insert into public.tenant_companies (organization_id, name)
  values (v_alpha, 'Example Tenant Two (synthetic)') returning id into v_tenant_b;

  insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on)
  values
    (v_alpha, v_tower, v_office, v_tenant_a, 'exclusive', date '2026-01-01'),
    (v_alpha, v_tower, v_shared, v_tenant_a, 'shared', date '2026-01-01'),
    (v_alpha, v_tower, v_shared, v_tenant_b, 'shared', date '2026-03-01');

  insert into public.organization_memberships (organization_id, user_id, role)
  values (v_alpha, '10000000-0000-4000-8000-000000000002', 'building_manager')
  returning id into v_manager_membership;
  insert into public.organization_memberships (organization_id, user_id, role)
  values (v_alpha, '10000000-0000-4000-8000-000000000003', 'technician');
  insert into public.organization_memberships (organization_id, user_id, role, tenant_company_id)
  values (v_alpha, '10000000-0000-4000-8000-000000000004', 'tenant_rep', v_tenant_a);

  insert into public.building_assignments (organization_id, membership_id, building_id)
  values (v_alpha, v_manager_membership, v_tower);
end;
$$;

-- ACTIVATION-001: a LOCAL database records itself as local/observe, so local demonstrations and
-- test fixtures keep accepting reports without activation. Seed data is never applied to a hosted
-- project; a hosted database without this record enforces activation (fail closed).
select activation.deployment_configure('local', 'observe', 'local development seed (observe only; never production)');
