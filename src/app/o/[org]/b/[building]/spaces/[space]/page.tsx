import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { Avatar, Notice, PageHeader, Section, StatusBadge } from "@/components/ui/layout";
import { EmptyArt } from "@/components/ui/visuals";
import {
  allowedOccupancyType,
  formatDate,
  occupancyPhase,
  type OccupancyPhase,
  todayIn,
} from "@/features/setup/domain";
import { ReportingCodePanel } from "@/features/reporting/panel";
import { EndOccupancyForm, OccupancyForm, SpaceForm } from "@/features/setup/forms";
import { can } from "@/features/workspace/permissions";
import { getBuilding, getWorkspace, idSchema } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { intakeEnabled } from "@/lib/intake/db";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: "Space" };

const phaseLabel: Record<OccupancyPhase, string> = {
  current: m.space.current,
  upcoming: m.space.upcoming,
  past: m.space.past,
};

export default async function SpacePage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; building: string; space: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org, building: buildingParam, space: spaceParam } = await params;
  const { notice } = await searchParams;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "buildings.view")) return <AccessDenied />;
  const building = await getBuilding(workspace, buildingParam);
  const spaceId = idSchema.safeParse(spaceParam);
  if (!spaceId.success) notFound();

  const orgId = workspace.organization.id;
  const supabase = await createClient();
  const { data: space, error: spaceError } = await supabase
    .from("spaces")
    .select("id, name, kind, is_reportable, floor:floors!spaces_floor_same_building(label)")
    .eq("organization_id", orgId)
    .eq("building_id", building.id)
    .eq("id", spaceId.data)
    .maybeSingle();
  if (spaceError) throw new Error(toSafeError(spaceError, "space.load").message);
  if (!space) notFound();

  const [occupancies, tenants, reportingCode] = await Promise.all([
    supabase
      .from("occupancies")
      .select(
        "id, starts_on, ends_on, occupancy_type, tenant:tenant_companies!occupancies_tenant_same_org(name)",
      )
      .eq("organization_id", orgId)
      .eq("space_id", space.id)
      .order("starts_on", { ascending: false }),
    supabase
      .from("tenant_companies")
      .select("id, name")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .order("name"),
    supabase
      .from("location_tokens")
      .select("id, created_at, public_label, reprintable")
      .eq("organization_id", orgId)
      .eq("space_id", space.id)
      .eq("status", "active")
      .maybeSingle(),
  ]);
  const firstError = [occupancies, tenants, reportingCode].find((r) => r.error)?.error;
  if (firstError) throw new Error(toSafeError(firstError, "space.occupancy").message);

  const today = todayIn(building.timezone);
  const type = allowedOccupancyType(space.kind);
  const canOccupancy = can(workspace.role, "occupancy.manage");
  const base = `/o/${workspace.organization.slug}/b/${building.id}`;
  const history = (occupancies.data ?? []).map((o) => ({
    ...o,
    phase: occupancyPhase(o.starts_on, o.ends_on, today),
  }));

  const current = history.filter((o) => o.phase === "current");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={space.name}
        description={`${building.name} · ${space.floor.label} · ${m.spaceKinds[space.kind]}`}
        meta={
          <>
            {type !== null ? (
              <StatusBadge tone={current.length > 0 ? "positive" : "neutral"}>
                {current.length > 0 ? m.space.occupied : m.space.vacant}
              </StatusBadge>
            ) : null}
            {space.is_reportable ? null : (
              <StatusBadge tone="warning">{m.space.notReportable}</StatusBadge>
            )}
          </>
        }
        backLink={
          <Link href={base} className="inline-flex min-h-6 items-center gap-1 text-link">
            <Icon name="chevronLeft" className="size-3.5" />
            {m.space.back}
          </Link>
        }
      />

      {notice === "occupancy-ended" ? <Notice tone="info" title={m.space.ended} /> : null}

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <div className="flex flex-col gap-4 lg:gap-5">
          <Section title={m.space.occupancyTitle} description={m.space.occupancyIntro} flush>
            {type === null ? (
              <div className="px-4 pb-4 sm:px-5 sm:pb-5">
                <Notice tone="info" title={m.space.occupancyNone} />
              </div>
            ) : history.length === 0 ? (
              <div className="flex flex-col items-center gap-1 px-4 pt-1 pb-6 text-center sm:px-5">
                <EmptyArt icon="tenants" />
                <p className="text-[13px] text-muted-foreground">{m.space.noHistory}</p>
              </div>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {history.map((occupancy) => {
                  const period = `${formatDate(occupancy.starts_on)} – ${occupancy.ends_on ? formatDate(occupancy.ends_on) : m.space.openEnded}`;
                  return (
                    <li key={occupancy.id} className="px-4 py-3 sm:px-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={occupancy.tenant.name} />
                          <div className="min-w-0">
                            <p className="font-medium break-words">{occupancy.tenant.name}</p>
                            <p className="text-[13px] text-muted-foreground">
                              {period} ·{" "}
                              {occupancy.occupancy_type === "shared"
                                ? m.space.shared
                                : m.space.exclusive}
                            </p>
                          </div>
                        </div>
                        <StatusBadge tone={occupancy.phase === "current" ? "positive" : "neutral"}>
                          {phaseLabel[occupancy.phase]}
                        </StatusBadge>
                      </div>
                      {canOccupancy && occupancy.phase !== "past" && occupancy.ends_on === null ? (
                        <EndOccupancyForm
                          org={workspace.organization.slug}
                          buildingId={building.id}
                          spaceId={space.id}
                          occupancyId={occupancy.id}
                          defaultEnd={today > occupancy.starts_on ? today : ""}
                          label={occupancy.tenant.name}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {canOccupancy && type !== null ? (
              <p className="border-t border-line px-4 py-3 text-[13px] text-muted-foreground sm:px-5">
                {m.space.endHelp}
              </p>
            ) : null}
          </Section>

          {canOccupancy && type !== null ? (
            <Section title={m.space.record} description={m.space.recordIntro}>
              {(tenants.data ?? []).length === 0 ? (
                <Notice tone="info" title={m.space.noActiveTenants} />
              ) : (
                <OccupancyForm
                  org={workspace.organization.slug}
                  buildingId={building.id}
                  spaceId={space.id}
                  tenants={tenants.data ?? []}
                  defaultStart={today}
                />
              )}
            </Section>
          ) : null}
        </div>

        {can(workspace.role, "reporting.manage") ? (
          <Section title={m.reporting.title} description={m.reporting.intro}>
            <ReportingCodePanel
              org={workspace.organization.slug}
              buildingId={building.id}
              spaceId={space.id}
              active={
                reportingCode.data
                  ? {
                      id: reportingCode.data.id,
                      reprintable: Boolean(reportingCode.data.reprintable),
                      since: new Intl.DateTimeFormat("en-GB", {
                        dateStyle: "medium",
                        timeZone: building.timezone,
                      }).format(new Date(reportingCode.data.created_at)),
                      label: reportingCode.data.public_label,
                    }
                  : null
              }
              reportable={space.is_reportable}
              guestEnabled={intakeEnabled()}
              defaultLabel={`${space.floor.label} · ${space.name}`}
            />
          </Section>
        ) : null}
      </div>

      {can(workspace.role, "structure.manage") ? (
        <section
          aria-labelledby="section-space-details"
          className="grid gap-3 border-t border-line pt-5 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-6"
        >
          <div>
            <h2 id="section-space-details" className="text-[15px] leading-6 font-semibold">
              {m.space.details}
            </h2>
            <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
              {m.space.detailsIntro}
            </p>
          </div>
          <div className="rounded-xl bg-surface p-4 shadow-card sm:p-5">
            <SpaceForm org={workspace.organization.slug} buildingId={building.id} space={space} />
          </div>
        </section>
      ) : null}
    </div>
  );
}
