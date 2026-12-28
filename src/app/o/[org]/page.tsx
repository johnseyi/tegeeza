import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Icon } from "@/components/icons";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Notice, PageHeader, Section, StatusBadge } from "@/components/ui/layout";
import { EmptyArt } from "@/components/ui/visuals";
import { can } from "@/features/workspace/permissions";
import { getWorkspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.overview.title };

export default async function WorkspaceOverview({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  const base = `/o/${workspace.organization.slug}`;

  if (!can(workspace.role, "buildings.view") && can(workspace.role, "work.view"))
    redirect(`${base}/work`);
  if (!can(workspace.role, "buildings.view") && can(workspace.role, "company.view"))
    redirect(`${base}/company`);
  if (!can(workspace.role, "buildings.view")) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={workspace.organization.name} />
        <Notice tone="info" title={m.overview.noSetupRole} />
      </div>
    );
  }

  const isAdmin = workspace.role === "org_admin";
  const orgId = workspace.organization.id;
  const supabase = await createClient();
  // RLS limits every query below to what this user may see (assigned buildings for managers).
  const [buildings, floors, spaces, tenants, occupancies, members] = await Promise.all([
    supabase
      .from("buildings")
      .select("id, name, address")
      .eq("organization_id", orgId)
      .order("name"),
    supabase.from("floors").select("building_id").eq("organization_id", orgId),
    supabase.from("spaces").select("building_id").eq("organization_id", orgId),
    isAdmin
      ? supabase
          .from("tenant_companies")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", orgId)
      : Promise.resolve({ count: null, error: null }),
    isAdmin
      ? supabase
          .from("occupancies")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", orgId)
      : Promise.resolve({ count: null, error: null }),
    isAdmin
      ? supabase
          .from("organization_memberships")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", orgId)
      : Promise.resolve({ count: null, error: null }),
  ]);
  const firstError = [buildings, floors, spaces, tenants, occupancies, members].find(
    (r) => r.error,
  )?.error;
  if (firstError) throw new Error(toSafeError(firstError, "overview.load").message);

  const count = (rows: { building_id: string }[] | null, id: string) =>
    (rows ?? []).filter((r) => r.building_id === id).length;
  const list = buildings.data ?? [];

  const steps = [
    { label: m.overview.steps.building, done: list.length > 0 },
    { label: m.overview.steps.structure, done: (spaces.data?.length ?? 0) > 0 },
    { label: m.overview.steps.tenants, done: (tenants.count ?? 0) > 0 },
    { label: m.overview.steps.occupancy, done: (occupancies.count ?? 0) > 0 },
    { label: m.overview.steps.access, done: (members.count ?? 0) > 1 },
  ];

  const doneCount = steps.filter((s) => s.done).length;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={m.overview.title}
        description={isAdmin ? m.overview.adminIntro : m.overview.managerIntro}
        actions={
          can(workspace.role, "buildings.create") ? (
            <Link href={`${base}/buildings/new`} className={buttonVariants()}>
              <Icon name="plus" />
              {m.overview.addBuilding}
            </Link>
          ) : null
        }
      />

      {isAdmin ? (
        <Section
          title={m.overview.checklist}
          description={m.overview.checklistIntro}
          flush
          actions={
            <span className="text-[13px] font-medium text-muted-foreground">
              {m.overview.checklistProgress(doneCount, steps.length)}
            </span>
          }
        >
          <div className="px-4 sm:px-5">
            <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${(doneCount / steps.length) * 100}%` }}
              />
            </div>
          </div>
          <ol className="mt-3 divide-y divide-line border-t border-line">
            {steps.map((step, index) => (
              <li
                key={step.label}
                className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                      step.done
                        ? "bg-positive text-positive-foreground"
                        : "border border-dashed border-field-border text-muted-foreground",
                    )}
                  >
                    {step.done ? <Icon name="check" className="size-3.5" /> : index + 1}
                  </span>
                  <span className={cn("min-w-0", step.done && "text-muted-foreground")}>
                    <span className="sr-only">{index + 1}. </span>
                    {step.label}
                  </span>
                </span>
                <StatusBadge tone={step.done ? "positive" : "neutral"}>
                  {step.done ? m.overview.done : m.overview.toDo}
                </StatusBadge>
              </li>
            ))}
          </ol>
        </Section>
      ) : null}

      {list.length === 0 ? (
        <EmptyState
          title={isAdmin ? m.overview.noBuildingsAdmin : m.overview.noBuildingsManager}
          illustration={<EmptyArt icon="buildings" />}
        >
          {isAdmin ? m.overview.noBuildingsAdminHelp : m.overview.noBuildingsManagerHelp}
        </EmptyState>
      ) : (
        <Section title={m.overview.listLabel} flush>
          <ul className="divide-y divide-line border-t border-line" aria-label={m.overview.title}>
            {list.map((building) => (
              <li key={building.id}>
                <Link
                  href={`${base}/b/${building.id}`}
                  className="flex items-center gap-3 px-4 py-3 outline-none transition-colors duration-150 ease-out hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5"
                >
                  <span
                    aria-hidden="true"
                    className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-tonal text-tonal-foreground"
                  >
                    <Icon name="buildings" duotone className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold break-words">{building.name}</span>
                    {building.address ? (
                      <span className="block text-[13px] break-words text-muted-foreground">
                        {building.address}
                      </span>
                    ) : null}
                    <span className="mt-0.5 block text-[13px] text-muted-foreground">
                      {m.overview.floorCount(count(floors.data, building.id))} ·{" "}
                      {m.overview.spaceCount(count(spaces.data, building.id))}
                    </span>
                  </span>
                  <Icon name="chevron" className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
