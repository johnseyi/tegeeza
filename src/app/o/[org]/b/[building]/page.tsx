import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader, Section, StatusBadge } from "@/components/ui/layout";
import { EmptyArt } from "@/components/ui/visuals";
import { EmergencyForm } from "@/features/emergency/form";
import { openCountsBySpace } from "@/features/operations/overview";
import { formatWhen } from "@/features/operations/ui";
import { allowedOccupancyType, occupancyPhase, todayIn } from "@/features/setup/domain";
import { BuildingForm, FloorForm, SpaceForm } from "@/features/setup/forms";
import { can } from "@/features/workspace/permissions";
import { getBuilding, getWorkspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: "Building" };

export default async function BuildingPage({
  params,
}: {
  params: Promise<{ org: string; building: string }>;
}) {
  const { org, building: buildingParam } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "buildings.view")) return <AccessDenied />;
  const building = await getBuilding(workspace, buildingParam);

  const base = `/o/${workspace.organization.slug}`;
  const supabase = await createClient();
  const orgId = workspace.organization.id;
  const [floors, spaces, occupancies] = await Promise.all([
    supabase
      .from("floors")
      .select("id, label, sort_order")
      .eq("organization_id", orgId)
      .eq("building_id", building.id)
      .order("sort_order")
      .order("label"),
    supabase
      .from("spaces")
      .select("id, floor_id, name, kind, is_reportable")
      .eq("organization_id", orgId)
      .eq("building_id", building.id)
      .order("name"),
    supabase
      .from("occupancies")
      .select(
        "space_id, starts_on, ends_on, tenant:tenant_companies!occupancies_tenant_same_org(name)",
      )
      .eq("organization_id", orgId)
      .eq("building_id", building.id),
  ]);
  const firstError = [floors, spaces, occupancies].find((r) => r.error)?.error;
  if (firstError) throw new Error(toSafeError(firstError, "building.load").message);

  const today = todayIn(building.timezone);
  const currentBySpace = new Map<string, string[]>();
  for (const occupancy of occupancies.data ?? []) {
    if (occupancyPhase(occupancy.starts_on, occupancy.ends_on, today) !== "current") continue;
    const names = currentBySpace.get(occupancy.space_id) ?? [];
    names.push(occupancy.tenant.name);
    currentBySpace.set(occupancy.space_id, names);
  }
  const canStructure = can(workspace.role, "structure.manage");
  const floorList = floors.data ?? [];
  const spaceList = spaces.data ?? [];
  const showRequests = can(workspace.role, "reports.view");
  const openBySpace = showRequests
    ? await openCountsBySpace(workspace, building.id)
    : new Map<string, number>();
  const spaceHref = (id: string) => `${base}/b/${building.id}/spaces/${id}`;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={building.name}
        actions={
          showRequests ? (
            <Link
              href={`${base}/requests?building=${building.id}`}
              className={buttonVariants({ variant: "secondary" })}
            >
              <Icon name="requests" />
              {m.reports.open}
            </Link>
          ) : null
        }
        description={building.address ?? undefined}
        backLink={
          <Link href={base} className="inline-flex min-h-6 items-center gap-1 text-link">
            <Icon name="chevronLeft" className="size-3.5" />
            {m.building.back}
          </Link>
        }
      />

      {floorList.length > 0 ? (
        <Section title={m.building.stackTitle} description={m.building.stackIntro}>
          <FloorStack
            floors={[...floorList].reverse().map((floor) => ({
              id: floor.id,
              label: floor.label,
              spaces: spaceList
                .filter((space) => space.floor_id === floor.id)
                .map((space) => ({
                  id: space.id,
                  name: space.name,
                  href: spaceHref(space.id),
                  occupancy:
                    allowedOccupancyType(space.kind) === null
                      ? ("none" as const)
                      : (currentBySpace.get(space.id) ?? []).length > 0
                        ? ("occupied" as const)
                        : ("vacant" as const),
                  open: openBySpace.get(space.id) ?? 0,
                })),
            }))}
            showRequests={showRequests}
          />
        </Section>
      ) : null}

      <Section title={m.building.floorsTitle} description={m.building.floorsIntro} flush>
        {floorList.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-4 pt-2 pb-8 text-center sm:px-5">
            <EmptyArt icon="floors" />
            <p className="text-[15px] font-semibold">{m.building.noFloors}</p>
            <p className="max-w-[48ch] text-[13px] text-muted-foreground">
              {m.building.noFloorsHelp}
            </p>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-line border-t border-line">
            {floorList.map((floor) => {
              const floorSpaces = spaceList.filter((space) => space.floor_id === floor.id);
              return (
                <div key={floor.id}>
                  <div className="flex items-center gap-2.5 bg-muted px-4 py-2 sm:px-5">
                    <Icon name="floors" className="size-4 text-muted-foreground" />
                    <h3 className="text-sm font-semibold">{floor.label}</h3>
                    <span className="text-[13px] text-muted-foreground">
                      {m.building.floorSpaceCount(floorSpaces.length)}
                    </span>
                  </div>
                  {floorSpaces.length === 0 ? (
                    <p className="px-4 py-3 text-[13px] text-muted-foreground sm:px-5">
                      {m.building.noSpaces}
                    </p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {floorSpaces.map((space) => {
                        const tenantsNow = currentBySpace.get(space.id) ?? [];
                        const occupiable = allowedOccupancyType(space.kind) !== null;
                        const open = openBySpace.get(space.id) ?? 0;
                        return (
                          <li
                            key={space.id}
                            className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                          >
                            <div className="min-w-0">
                              <Link
                                href={spaceHref(space.id)}
                                className="inline-flex min-h-6 items-center font-medium text-link underline-offset-4 hover:underline"
                              >
                                {space.name}
                              </Link>
                              <p className="text-[13px] text-muted-foreground">
                                {m.spaceKinds[space.kind]}
                                {open > 0 ? (
                                  <span className="font-medium text-critical-foreground">
                                    {" · "}
                                    {m.building.openRequests(open)}
                                  </span>
                                ) : null}
                              </p>
                            </div>
                            {occupiable ? (
                              <StatusBadge tone={tenantsNow.length > 0 ? "positive" : "neutral"}>
                                {tenantsNow.length > 0
                                  ? `${m.space.occupied}: ${tenantsNow.join(", ")}`
                                  : m.space.vacant}
                              </StatusBadge>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {canStructure ? (
                    <details className="group px-4 pb-3 sm:px-5">
                      <summary className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-md text-[13px] font-semibold text-link outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
                        {m.building.renameFloor}
                        <Icon
                          name="chevronDown"
                          className="size-3.5 transition-transform duration-150 ease-out group-open:rotate-180"
                        />
                      </summary>
                      <div className="mt-2 rounded-lg bg-muted p-4">
                        <FloorForm
                          org={workspace.organization.slug}
                          buildingId={building.id}
                          floor={floor}
                        />
                      </div>
                    </details>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {canStructure ? (
        <>
          <Annotated title={m.building.addFloor} description={m.building.addFloorIntro}>
            <FloorForm org={workspace.organization.slug} buildingId={building.id} />
          </Annotated>
          <Annotated title={m.building.addSpace} description={m.building.addSpaceIntro}>
            {floorList.length === 0 ? (
              <p className="text-sm text-muted-foreground">{m.building.noFloorsHelp}</p>
            ) : (
              <SpaceForm
                org={workspace.organization.slug}
                buildingId={building.id}
                floors={floorList.map((f) => ({ id: f.id, label: f.label }))}
              />
            )}
          </Annotated>
        </>
      ) : null}

      {can(workspace.role, "emergency.manage") ? (
        <Annotated title={m.emergency.title} description={m.emergency.intro}>
          <EmergencyGuidance building={building} org={workspace.organization.slug} />
        </Annotated>
      ) : null}

      {can(workspace.role, "buildings.edit") ? (
        <Annotated title={m.building.details} description={m.building.detailsIntro}>
          <BuildingForm org={workspace.organization.slug} building={building} />
        </Annotated>
      ) : null}
    </div>
  );
}

/** Polaris "annotated" settings row: title and explanation on the left, the form card right. */
function Annotated({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const id = `section-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section
      aria-labelledby={id}
      className="grid gap-3 border-t border-line pt-5 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-6"
    >
      <div>
        <h2 id={id} className="text-[15px] leading-6 font-semibold">
          {title}
        </h2>
        <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{description}</p>
      </div>
      <div className="rounded-xl bg-surface p-4 shadow-card sm:p-5">{children}</div>
    </section>
  );
}

type StackSpace = {
  id: string;
  name: string;
  href: string;
  occupancy: "occupied" | "vacant" | "none";
  open: number;
};

const OCCUPANCY_SYMBOL = { occupied: "●", vacant: "○", none: "◇" } as const;

/**
 * The building drawn as stacked floor slabs, top floor first. A visual summary for pointer
 * users: the tiles repeat links that the list below gives in full (with words), so the drawing
 * is hidden from assistive technology and its links are out of the tab order. Occupancy is a
 * symbol with a written legend, and open requests a number, never colour alone.
 */
function FloorStack({
  floors,
  showRequests,
}: {
  floors: { id: string; label: string; spaces: StackSpace[] }[];
  showRequests: boolean;
}) {
  return (
    <div>
      <p className="sr-only">{m.building.stackListNote}</p>
      <div aria-hidden="true" className="flex flex-col">
        <div className="mx-6 h-2 rounded-t-md bg-muted-strong" />
        <div className="flex flex-col gap-1 rounded-lg bg-muted p-1.5">
          {floors.map((floor) => (
            <div
              key={floor.id}
              className="flex flex-col gap-2 rounded-md bg-surface px-3 py-2.5 shadow-card sm:flex-row sm:items-center"
            >
              <span className="flex shrink-0 items-center gap-2 text-[13px] font-semibold sm:w-36">
                <Icon name="floors" className="size-4 text-muted-foreground" />
                <span className="min-w-0 break-words">{floor.label}</span>
              </span>
              {floor.spaces.length === 0 ? (
                <span className="text-[13px] text-muted-foreground">
                  {m.building.stackNoSpaces}
                </span>
              ) : (
                <span className="flex flex-wrap gap-1.5">
                  {floor.spaces.map((space) => (
                    <Link
                      key={space.id}
                      href={space.href}
                      tabIndex={-1}
                      title={space.name}
                      className={cn(
                        "relative flex min-h-9 max-w-48 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[13px] leading-4 transition-colors duration-150 ease-out hover:bg-muted",
                        space.occupancy === "occupied"
                          ? "border-tonal-strong bg-tonal text-tonal-foreground"
                          : "border-line bg-surface",
                      )}
                    >
                      <span className="text-[10px]">{OCCUPANCY_SYMBOL[space.occupancy]}</span>
                      <span className="font-medium break-words">{space.name}</span>
                      {showRequests && space.open > 0 ? (
                        <span className="ml-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-critical px-1.5 text-[11px] leading-5 font-semibold text-critical-foreground">
                          {space.open}
                        </span>
                      ) : null}
                    </Link>
                  ))}
                </span>
              )}
            </div>
          ))}
        </div>
        <div className="h-1.5 rounded-b-md bg-muted-strong" />
      </div>
      <ul
        aria-hidden="true"
        className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground"
      >
        <li className="flex items-center gap-1.5">
          <span className="text-[10px]">{OCCUPANCY_SYMBOL.occupied}</span>
          {m.building.stackOccupied}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="text-[10px]">{OCCUPANCY_SYMBOL.vacant}</span>
          {m.building.stackNoTenant}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="text-[10px]">{OCCUPANCY_SYMBOL.none}</span>
          {m.building.stackNotOccupiable}
        </li>
        {showRequests ? (
          <li className="flex items-center gap-1.5">
            <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-critical px-1.5 text-[11px] leading-5 font-semibold text-critical-foreground">
              1
            </span>
            {m.building.stackOpen}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

async function EmergencyGuidance({
  building,
  org,
}: {
  building: { id: string; timezone: string };
  org: string;
}) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("buildings")
    .select("emergency_message, emergency_phone, emergency_updated_at")
    .eq("id", building.id)
    .maybeSingle();
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {data?.emergency_message ? (
          data.emergency_updated_at ? (
            <>
              {m.emergency.lastChanged}{" "}
              <time dateTime={data.emergency_updated_at}>
                {formatWhen(data.emergency_updated_at, building.timezone)}
              </time>
            </>
          ) : null
        ) : (
          m.emergency.neutral
        )}
      </p>
      <EmergencyForm
        org={org}
        buildingId={building.id}
        message={data?.emergency_message ?? null}
        phone={data?.emergency_phone ?? null}
      />
    </div>
  );
}
