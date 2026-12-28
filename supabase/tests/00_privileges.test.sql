-- Structural security checks: RLS coverage, grants, function exposure.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- RLS ---------------------------------------------------------------------
select is_empty(
  $$ select n.nspname || '.' || c.relname
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'private') and c.relkind in ('r', 'p')
       and not (c.relrowsecurity and c.relforcerowsecurity) $$,
  'every table in public and private has RLS enabled and forced'
);

-- anon -----------------------------------------------------------------------
select is_empty(
  $$ select n.nspname || '.' || c.relname
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f')
       and (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
            or has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')) $$,
  'anon has no table or column privileges in public or private'
);

select ok(not has_schema_privilege('anon', 'private', 'USAGE'), 'anon has no USAGE on the private schema');

select is_empty(
  $$ select p.oid::regprocedure::text
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'EXECUTE') $$,
  'anon cannot execute any function in public or private'
);

-- authenticated --------------------------------------------------------------
select is_empty(
  $$ select n.nspname || '.' || c.relname
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'private') and c.relkind in ('r', 'p')
       and has_table_privilege('authenticated', c.oid, 'TRUNCATE, REFERENCES, TRIGGER') $$,
  'authenticated has no TRUNCATE, REFERENCES or TRIGGER privileges'
);

select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'private' and c.relkind in ('r', 'p')
       and (has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
            or has_any_column_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE')) $$,
  'authenticated has no access to private tables (e.g. platform_staff)'
);

select results_eq(
  -- proname is type `name` (collation "C"); pin the default collation so results_eq can
  -- compare it with the text[] literal (found on the real Supabase stack, GEN-004).
  $$ select (n.nspname || '.' || p.proname)::text collate "default"
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and has_function_privilege('authenticated', p.oid, 'EXECUTE')
     order by 1 $$,
  array[
    -- RLS helper predicates, then M3 operations (DEC-046): each private SECURITY DEFINER
    -- operation has a public SECURITY INVOKER wrapper. Internal helpers stay non-executable.
    'private.building_accept_operations',
    'private.building_go_live_status',
    'private.building_set_emergency',
    'private.building_withdraw_acceptance',
    'private.can_access_building',
    'private.can_manage_ticket',
    'private.can_view_profile',
    'private.capability_allowed',
    'private.company_ticket',
    'private.company_ticket_action',
    'private.company_tickets',
    'private.has_support_grant',
    'private.inbox_search',
    'private.incident_acknowledge',
    'private.incident_acknowledgment_preview',
    'private.incident_add_note',
    'private.incident_create',
    'private.incident_link',
    'private.incident_publish_update',
    'private.incident_resolution_preview',
    'private.incident_resolve',
    'private.incident_set_owner',
    'private.incident_transition',
    'private.incident_unlink',
    'private.is_company_ticket',
    'private.is_org_admin',
    'private.is_org_member',
    'private.is_platform_staff',
    'private.is_tenant_rep_for',
    'private.is_ticket_assignee',
    'private.location_code_for_print',
    'private.my_assigned_ticket_ids',
    'private.my_assignments',
    'private.my_managed_building_ids',
    'private.my_org_ids',
    'private.my_personnel_id',
    'private.occupancy_type_allowed',
    'private.ticket_acknowledge',
    'private.ticket_actor_names',
    'private.ticket_add_note',
    'private.ticket_assign',
    'private.ticket_cancel',
    'private.ticket_close_reviewed',
    'private.ticket_decline_reopen',
    'private.ticket_header',
    'private.ticket_notifications',
    'private.ticket_propose_update',
    'private.ticket_publish_update',
    'private.ticket_record_coordination',
    'private.ticket_reject_resolution',
    'private.ticket_reopen',
    'private.ticket_reporter_contact',
    'private.ticket_resolve',
    'private.ticket_retract_event',
    'private.ticket_revoke_tracking',
    'private.ticket_set_priority',
    'private.ticket_start_work',
    'public.building_accept_operations',
    'public.building_go_live_status',
    'public.building_set_emergency',
    'public.building_withdraw_acceptance',
    'public.company_ticket',
    'public.company_ticket_action',
    'public.company_tickets',
    'public.inbox_search',
    'public.incident_acknowledge',
    'public.incident_acknowledgment_preview',
    'public.incident_add_note',
    'public.incident_create',
    'public.incident_link',
    'public.incident_publish_update',
    'public.incident_resolution_preview',
    'public.incident_resolve',
    'public.incident_set_owner',
    'public.incident_transition',
    'public.incident_unlink',
    'public.location_code_for_print',
    'public.my_assignments',
    'public.ticket_acknowledge',
    'public.ticket_actor_names',
    'public.ticket_add_note',
    'public.ticket_assign',
    'public.ticket_cancel',
    'public.ticket_close_reviewed',
    'public.ticket_decline_reopen',
    'public.ticket_header',
    'public.ticket_notifications',
    'public.ticket_propose_update',
    'public.ticket_publish_update',
    'public.ticket_record_coordination',
    'public.ticket_reject_resolution',
    'public.ticket_reopen',
    'public.ticket_reporter_contact',
    'public.ticket_resolve',
    'public.ticket_retract_event',
    'public.ticket_revoke_tracking',
    'public.ticket_set_priority',
    'public.ticket_start_work'
  ],
  'authenticated can execute only the allow-listed helpers and ticket operations'
);

select ok(
  not has_function_privilege('authenticated', 'private.bootstrap_organization(text, text, uuid, text)', 'EXECUTE'),
  'authenticated cannot bootstrap organizations'
);

-- Tenancy keys are not updatable by authenticated users ------------------------
select is_empty(
  $$ select c.relname || '.' || a.attname
     from pg_attribute a
     join pg_class c on c.oid = a.attrelid
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
       and a.attname in ('id', 'organization_id', 'building_id', 'floor_id', 'space_id', 'user_id',
                         'membership_id', 'platform_user_id', 'granted_by', 'created_at', 'created_by', 'updated_by')
       and has_column_privilege('authenticated', c.oid, a.attnum, 'UPDATE') $$,
  'no tenancy key or provenance column is updatable by authenticated users'
);

-- Function hardening -----------------------------------------------------------
select is_empty(
  $$ select p.oid::regprocedure::text
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef $$,
  'no SECURITY DEFINER function lives in the exposed public schema'
);

select is_empty(
  $$ select p.oid::regprocedure::text
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private')
       and not coalesce(p.proconfig @> array['search_path=""'], false) $$,
  'every function in public and private pins search_path to empty'
);

-- Deny by default for FUTURE objects (GEN-004 finding) -------------------------
-- Functions created later by the migration owner must not be executable by PUBLIC/anon/authenticated.
create function private.zz_default_acl_probe() returns integer language sql set search_path = '' as 'select 1';
create function public.zz_default_acl_probe() returns integer language sql set search_path = '' as 'select 1';
create table public.zz_default_acl_probe (id integer);
select ok(
  not has_function_privilege('anon', 'private.zz_default_acl_probe()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.zz_default_acl_probe()', 'EXECUTE'),
  'new private functions are not executable by anon or authenticated by default'
);
select ok(
  not has_function_privilege('anon', 'public.zz_default_acl_probe()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.zz_default_acl_probe()', 'EXECUTE'),
  'new public (API-exposed) functions are not executable by anon or authenticated by default'
);
select ok(
  not has_table_privilege('anon', 'public.zz_default_acl_probe', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('authenticated', 'public.zz_default_acl_probe', 'SELECT, INSERT, UPDATE, DELETE'),
  'new public tables get no anon or authenticated privileges by default'
);
drop table public.zz_default_acl_probe;
drop function public.zz_default_acl_probe();
drop function private.zz_default_acl_probe();

-- Security-definer ownership (RLS helpers rely on the owner bypassing RLS; otherwise the
-- membership policies would recurse through the helpers) ------------------------------------
select is_empty(
  $$ select p.oid::regprocedure::text || ' owned by ' || r.rolname
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_roles r on r.oid = p.proowner
     where n.nspname = 'private' and p.prosecdef and not (r.rolbypassrls or r.rolsuper) $$,
  'every SECURITY DEFINER function is owned by a role that bypasses RLS (no policy recursion)'
);
select is_empty(
  $$ select p.oid::regprocedure::text
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_roles r on r.oid = p.proowner
     where n.nspname = 'private' and p.prosecdef and r.rolsuper $$,
  'no SECURITY DEFINER function is owned by a superuser'
);
select ok(
  not exists (select 1 from pg_roles where rolname in ('anon', 'authenticated', 'authenticator')
              and (rolbypassrls or rolsuper)),
  'API roles (anon, authenticated, authenticator) cannot bypass RLS'
);

-- Notification worker interface (READINESS-001 WP1) -------------------------------------------
-- The worker role executes exactly the fenced interface; nobody else executes anything in notify.
select results_eq(
  $$ select p.oid::regprocedure::text collate "default"
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'notify' and has_function_privilege('notify_gateway', p.oid, 'EXECUTE')
     order by 1 $$,
  array[
    'notify.claim(integer,integer)',
    'notify.defer(uuid,integer,text,integer)',
    'notify.mark_failed(uuid,integer,text,boolean)',
    'notify.mark_sent(uuid,integer)',
    'notify.mark_skipped(uuid,integer,text)',
    'notify.queue_health()',
    'notify.render(uuid,integer)'
  ]::text[],
  'notify_gateway executes exactly the fenced worker interface'
);
select is_empty(
  $$ select p.oid::regprocedure::text || ' by ' || r
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
          unnest(array['anon', 'authenticated', 'intake_gateway']) r
     where n.nspname = 'notify' and has_function_privilege(r, p.oid, 'EXECUTE') $$,
  'anon, authenticated and the intake gateway execute nothing in notify'
);
select is_empty(
  $$ select p.oid::regprocedure::text
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'notify' and p.prosecdef
       and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""') $$,
  'every SECURITY DEFINER function in notify pins an empty search_path'
);
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'notify' and c.relkind = 'r'
       and has_table_privilege('notify_gateway', c.oid, 'SELECT, INSERT, UPDATE, DELETE') $$,
  'notify_gateway has no direct table access in notify (functions only)'
);

-- Maintenance gateway (READINESS-001 amendment): exactly the cleanup function, nothing else.
-- "Callable" = EXECUTE on the function AND USAGE on its schema (platform functions carry the
-- default PUBLIC execute grant but sit in schemas the gateway cannot use).
select results_eq(
  $$ select p.oid::regprocedure::text collate "default"
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname not in ('pg_catalog', 'information_schema')
       and has_schema_privilege('maintenance_gateway', n.oid, 'USAGE')
       and has_function_privilege('maintenance_gateway', p.oid, 'EXECUTE')
     order by 1 $$,
  array['intake.cleanup(interval)']::text[],
  'maintenance_gateway executes only intake.cleanup(interval)'
);

-- COMM-001: commercial and readiness gateways. "Callable" = EXECUTE AND schema USAGE, including
-- everything inherited through PUBLIC.
select results_eq(
  $$ select p.oid::regprocedure::text collate "default"
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname not in ('pg_catalog', 'information_schema')
       and has_schema_privilege('commercial_gateway', n.oid, 'USAGE')
       and has_function_privilege('commercial_gateway', p.oid, 'EXECUTE')
     order by 1 $$,
  array[
    'commercial.agreement_create(uuid,text,date,date,integer,integer,text,text)',
    'commercial.agreement_set_status(uuid,text,text)',
    'commercial.agreement_terminate(uuid,date,text)',
    'commercial.agreements_list(uuid)',
    'commercial.building_status(uuid)',
    'commercial.buildings(uuid)',
    'commercial.capabilities_list()',
    'commercial.capability_set(uuid,text,boolean,text)',
    'commercial.capacity(uuid)',
    'commercial.changes_list(integer)',
    'commercial.organizations()',
    'commercial.plan_retire(uuid,text)',
    'commercial.plan_set_published(uuid,boolean,text)',
    'commercial.plan_version_create(text,text,integer,integer,bigint,numeric,text[],text)',
    'commercial.plans_list()',
    'commercial.spaces(uuid)',
    'commercial.subscription_cancel(uuid,text)',
    'commercial.subscription_change(uuid,uuid,integer,date,bigint,numeric,text)',
    'commercial.subscription_create(uuid,uuid,uuid,integer,date,date,bigint,numeric,text)',
    'commercial.subscription_end(uuid,date,text)',
    'commercial.subscriptions_list(uuid)',
    'commercial.units_classify(uuid,uuid,text,text,text)',
    'commercial.whoami()'
  ]::text[],
  'commercial_gateway executes exactly the operator functions'
);
select results_eq(
  $$ select p.oid::regprocedure::text collate "default"
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname not in ('pg_catalog', 'information_schema')
       and has_schema_privilege('readiness_gateway', n.oid, 'USAGE')
       and has_function_privilege('readiness_gateway', p.oid, 'EXECUTE')
     order by 1 $$,
  array['readiness.buildings()', 'readiness.record(uuid,jsonb)', 'readiness.status(uuid)',
        'readiness.whoami()', 'readiness.withdraw(uuid,text)']::text[],
  'readiness_gateway executes exactly the readiness functions'
);
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_(temp|toast)'
     and c.relkind in ('r', 'v', 'm', 'p', 'S')
     and ((has_schema_privilege('commercial_gateway', n.oid, 'USAGE')
           and has_table_privilege('commercial_gateway', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES'))
       or (has_schema_privilege('readiness_gateway', n.oid, 'USAGE')
           and has_table_privilege('readiness_gateway', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES')))),
  0, 'the commercial and readiness gateways can reach no table or sequence privilege anywhere (incl. via PUBLIC)');
select is(
  (select count(*)::int from pg_roles r cross join (values ('commercial'), ('readiness')) s(nsp)
   where r.rolname in ('anon', 'authenticated', 'service_role', 'intake_gateway', 'notify_gateway', 'maintenance_gateway', 'authenticator')
     and has_schema_privilege(r.rolname, s.nsp, 'USAGE')),
  0, 'no API, intake, notify or maintenance role can use the commercial or readiness schema');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('commercial', 'readiness') and has_function_privilege('public', p.oid, 'EXECUTE')),
  0, 'no commercial or readiness function carries the default PUBLIC execute grant');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname like 'commercial\_%' escape '\'
     and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or has_function_privilege('commercial_gateway', p.oid, 'EXECUTE'))),
  0, 'the private commercial read helpers are executable by the owner role only');

-- ACTIVATION-001: activation gateway. Exactly the operator functions; no tables; no other role
-- can use the schema; nothing carries PUBLIC execute; the intake gateway gains only the
-- deployment-environment function.
select results_eq(
  $$ select p.oid::regprocedure::text collate "default"
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname not in ('pg_catalog', 'information_schema')
       and has_schema_privilege('activation_gateway', n.oid, 'USAGE')
       and has_function_privilege('activation_gateway', p.oid, 'EXECUTE')
     order by 1 $$,
  array['activation.activate(uuid,uuid,text)',
        'activation.buildings()',
        'activation.deactivate(uuid,uuid,text,text,text,text,text)',
        'activation.history(uuid,uuid)',
        'activation.status(uuid,uuid)',
        'activation.whoami()']::text[],
  'activation_gateway executes exactly the activation operator functions'
);
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_(temp|toast)'
     and c.relkind in ('r', 'v', 'm', 'p', 'S')
     and has_schema_privilege('activation_gateway', n.oid, 'USAGE')
     and has_table_privilege('activation_gateway', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES')),
  0, 'the activation gateway can reach no table or sequence privilege anywhere (incl. via PUBLIC)');
select is(
  (select count(*)::int from pg_roles r
   where r.rolname in ('anon', 'authenticated', 'service_role', 'intake_gateway', 'notify_gateway', 'maintenance_gateway',
                       'authenticator', 'commercial_gateway', 'readiness_gateway')
     and has_schema_privilege(r.rolname, 'activation', 'USAGE')),
  0, 'no API, intake, notify, maintenance, commercial or readiness role can use the activation schema');
select is(
  (select count(*)::int from pg_roles r cross join (values ('commercial'), ('readiness')) s(nsp)
   where r.rolname = 'activation_gateway' and has_schema_privilege(r.rolname, s.nsp, 'USAGE')),
  0, 'the activation gateway cannot use the commercial or readiness schema');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'activation' and has_function_privilege('public', p.oid, 'EXECUTE')),
  0, 'no activation function carries the default PUBLIC execute grant');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'activation' and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""')),
  0, 'every SECURITY DEFINER function in activation pins an empty search_path');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname like 'activation\_%' escape '\'
     and (has_function_privilege('authenticated', p.oid, 'EXECUTE')
          or has_function_privilege('activation_gateway', p.oid, 'EXECUTE')
          or has_function_privilege('commercial_gateway', p.oid, 'EXECUTE'))),
  0, 'the private activation helpers are executable by the owner role only');
select ok(not exists (select 1 from pg_roles where rolname in ('activation_owner', 'activation_gateway') and (rolbypassrls or rolsuper or rolcanlogin)),
  'activation_owner and activation_gateway are NOLOGIN and NOBYPASSRLS');
select results_eq(
  $$ select p.oid::regprocedure::text collate "default"
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'intake' and has_function_privilege('intake_gateway', p.oid, 'EXECUTE')
     order by 1 $$,
  array['intake.deployment_environment()',
        'intake.open_tracking(bytea,bytea)',
        'intake.resolve_location(bytea)',
        'intake.submit_report(bytea,bytea,uuid,bytea,text,text,text,text,text,bytea[],text[],integer[],integer[])',
        'intake.track(bytea)',
        'intake.tracking_action(bytea,text,text,text)']::text[],
  'intake_gateway executes exactly the guest interface plus the deployment environment'
);

select * from finish();
rollback;
