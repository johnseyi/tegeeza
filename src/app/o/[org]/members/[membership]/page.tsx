import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/access-states";
import { Avatar, Notice, PageHeader, StatusBadge } from "@/components/ui/layout";
import { BuildingAccessForm, MemberStatusForm, RoleForm } from "@/features/members/forms";
import { can, roleLabels } from "@/features/workspace/permissions";
import { getWorkspace, idSchema } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.members.detailTitle };

export default async function MemberPage({
  params,
}: {
  params: Promise<{ org: string; membership: string }>;
}) {
  const { org, membership: membershipParam } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "members.manage")) return <AccessDenied />;
  const membershipId = idSchema.safeParse(membershipParam);
  if (!membershipId.success) notFound();

  const orgId = workspace.organization.id;
  const supabase = await createClient();
  const { data: member, error } = await supabase
    .from("organization_memberships")
    .select("id, user_id, role, status, tenant_company_id")
    .eq("organization_id", orgId)
    .eq("id", membershipId.data)
    .maybeSingle();
  if (error) throw new Error(toSafeError(error, "member.load").message);
  if (!member) notFound();

  const [profile, tenants, buildings, assignments] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("user_id", member.user_id).maybeSingle(),
    supabase
      .from("tenant_companies")
      .select("id, name")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .order("name"),
    supabase.from("buildings").select("id, name").eq("organization_id", orgId).order("name"),
    supabase
      .from("building_assignments")
      .select("building_id")
      .eq("organization_id", orgId)
      .eq("membership_id", member.id),
  ]);
  const firstError = [profile, tenants, buildings, assignments].find((r) => r.error)?.error;
  if (firstError) throw new Error(toSafeError(firstError, "member.related").message);

  const name = profile.data?.display_name || m.members.unnamed;
  const isSelf = member.id === workspace.membershipId;
  const slug = workspace.organization.slug;

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader
        title={name}
        meta={
          <StatusBadge tone={member.status === "active" ? "positive" : "warning"}>
            {member.status === "active" ? m.members.active : m.members.suspended}
          </StatusBadge>
        }
        description={
          <span className="inline-flex items-center gap-2">
            <Avatar name={name} size="sm" />
            {roleLabels[member.role]}
          </span>
        }
        backLink={
          <Link
            href={`/o/${slug}/members`}
            className="inline-flex min-h-6 items-center text-link underline underline-offset-4 pointer-coarse:min-h-11"
          >
            ← {m.members.back}
          </Link>
        }
      />
      {isSelf ? (
        <Notice tone="info" title={m.members.selfNote} />
      ) : (
        <div className="flex flex-col gap-6 lg:gap-8">
          <Annotated id="role" title={m.members.changeRole} description={m.members.roleIntro}>
            <RoleForm
              org={slug}
              membershipId={member.id}
              role={member.role}
              tenantCompanyId={member.tenant_company_id}
              tenants={tenants.data ?? []}
            />
          </Annotated>
          <Annotated id="access" title={m.members.accessTitle} description={m.members.accessIntro}>
            {member.role !== "building_manager" ? (
              <p className="text-[13px] leading-5 text-muted-foreground">
                {m.members.accessNotManager}
              </p>
            ) : (buildings.data ?? []).length === 0 ? (
              <p className="text-[13px] leading-5 text-muted-foreground">{m.members.noBuildings}</p>
            ) : (
              <BuildingAccessForm
                org={slug}
                membershipId={member.id}
                buildings={buildings.data ?? []}
                assigned={(assignments.data ?? []).map((a) => a.building_id)}
              />
            )}
          </Annotated>
          <Annotated
            id="status"
            title={member.status === "active" ? m.members.suspend : m.members.reactivate}
            description={m.members.statusIntro}
          >
            <MemberStatusForm org={slug} membershipId={member.id} status={member.status} />
          </Annotated>
        </div>
      )}
    </div>
  );
}

/** Settings-like annotated row: title and explanation left (laptops), the card right. */
function Annotated({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={`member-${id}`}
      className="flex flex-col gap-3 lg:flex-row lg:items-start lg:gap-8"
    >
      <div className="lg:w-72 lg:shrink-0 lg:pt-1">
        <h2 id={`member-${id}`} className="text-[15px] leading-6 font-semibold">
          {title}
        </h2>
        <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{description}</p>
      </div>
      <div className="min-w-0 flex-1 rounded-xl bg-surface p-4 shadow-card sm:p-5">{children}</div>
    </section>
  );
}
