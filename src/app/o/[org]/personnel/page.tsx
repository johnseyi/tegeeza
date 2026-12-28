import type { Metadata } from "next";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import {
  Avatar,
  EmptyState,
  Notice,
  PageHeader,
  Section,
  StatusBadge,
} from "@/components/ui/layout";
import { EmptyArt } from "@/components/ui/visuals";
import {
  ActiveToggleForm,
  AddContractorForm,
  AddStaffForm,
  BuildingsForm,
} from "@/features/personnel/forms";
import { can, roleLabels } from "@/features/workspace/permissions";
import { endSessionIfRejected, getWorkspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.personnel.title };

/**
 * Maintenance team (GEN-008 §9). Administrators manage it; building managers can view it (they
 * assign from it). Eligibility is per building; inactive people can't receive new assignments.
 */
export default async function PersonnelPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "personnel.view")) return <AccessDenied />;
  const admin = can(workspace.role, "personnel.manage");
  const orgId = workspace.organization.id;
  const slug = workspace.organization.slug;
  const supabase = await createClient();

  const [people, buildings, memberships] = await Promise.all([
    supabase
      .from("maintenance_personnel")
      .select(
        "id, kind, membership_id, display_name, company_name, phone, email, is_active, scopes:personnel_building_scopes!scopes_personnel_same_org(building_id)",
      )
      .eq("organization_id", orgId)
      .order("is_active", { ascending: false })
      .order("display_name"),
    supabase.from("buildings").select("id, name").eq("organization_id", orgId).order("name"),
    admin
      ? supabase
          .from("organization_memberships")
          .select("id, user_id, role")
          .eq("organization_id", orgId)
          .eq("status", "active")
          .in("role", ["technician", "building_manager"])
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const r of [people, buildings, memberships]) {
    endSessionIfRejected(r.error);
    if (r.error) throw new Error(toSafeError(r.error, "personnel.list").message);
  }
  const buildingName = new Map((buildings.data ?? []).map((b) => [b.id, b.name]));
  const linked = new Set((people.data ?? []).map((p) => p.membership_id).filter(Boolean));
  const candidates = (memberships.data ?? []).filter((mb) => !linked.has(mb.id));
  const { data: profiles } =
    candidates.length > 0
      ? await supabase
          .from("profiles")
          .select("user_id, display_name")
          .in(
            "user_id",
            candidates.map((c) => c.user_id),
          )
      : { data: [] };
  const names = new Map((profiles ?? []).map((p) => [p.user_id, p.display_name]));
  const accounts = candidates.map((c) => ({
    membershipId: c.id,
    name: names.get(c.user_id) || roleLabels[c.role],
    role: roleLabels[c.role],
  }));

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader title={m.personnel.title} description={m.personnel.intro} />
      {!admin ? <Notice tone="info" title={m.personnel.readOnly} /> : null}

      {(people.data ?? []).length === 0 ? (
        <EmptyState title={m.personnel.none} illustration={<EmptyArt icon="team" />}>
          {m.personnel.noneHelp}
        </EmptyState>
      ) : (
        <Section
          title={m.personnel.listTitle}
          description={m.personnel.count((people.data ?? []).length)}
          flush
        >
          <ul className="divide-y divide-line border-t border-line" aria-label={m.personnel.title}>
            {(people.data ?? []).map((p) => {
              const scoped = p.scopes.map((s) => s.building_id);
              const scopedNames =
                scoped.length === 0
                  ? m.personnel.noBuildings
                  : scoped
                      .map((b) => buildingName.get(b) ?? m.personnel.unknownBuilding)
                      .join(", ");
              return (
                <li key={p.id} className="px-4 py-3.5 sm:px-5">
                  <div className="flex items-start gap-3">
                    <Avatar name={p.display_name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="font-semibold break-words">{p.display_name}</h3>
                        <StatusBadge tone={p.is_active ? "positive" : "neutral"}>
                          {p.is_active ? m.personnel.active : m.personnel.inactive}
                        </StatusBadge>
                      </div>
                      <p className="text-[13px] leading-5 text-muted-foreground">
                        {p.kind === "staff" ? m.personnel.internal : m.personnel.external}
                        {" · "}
                        {p.membership_id ? m.personnel.signsIn : m.personnel.noAccount}
                        {p.company_name ? ` · ${p.company_name}` : ""}
                      </p>
                      {p.phone || p.email ? (
                        <p className="mt-0.5 text-[13px] leading-5 break-words">
                          {[p.phone, p.email].filter(Boolean).join(" · ")}
                        </p>
                      ) : null}
                      <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-5">
                        <Icon
                          name="buildings"
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 break-words">
                          <span className="sr-only">{m.personnel.buildings}: </span>
                          {scopedNames}
                        </span>
                      </p>
                      {admin ? (
                        <details className="group mt-2">
                          <summary className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md text-[13px] font-medium text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
                            {m.personnel.manage}
                            <span className="sr-only">: {p.display_name}</span>
                          </summary>
                          <div className="mt-2 grid gap-4 rounded-lg bg-muted p-3 sm:grid-cols-2 sm:p-4">
                            <BuildingsForm
                              org={slug}
                              personnelId={p.id}
                              name={p.display_name}
                              buildings={buildings.data ?? []}
                              selected={scoped}
                            />
                            <div className="sm:justify-self-end">
                              <ActiveToggleForm
                                org={slug}
                                personnelId={p.id}
                                active={p.is_active}
                                name={p.display_name}
                              />
                            </div>
                          </div>
                        </details>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {admin ? (
        <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
          <Section title={m.personnel.addStaff}>
            <AddStaffForm org={slug} accounts={accounts} />
          </Section>
          <Section title={m.personnel.addContractor}>
            <AddContractorForm org={slug} />
          </Section>
        </div>
      ) : null}
    </div>
  );
}
