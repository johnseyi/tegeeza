import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { Avatar, EmptyState, PageHeader } from "@/components/ui/layout";
import { EmptyArt } from "@/components/ui/visuals";
import { formatWhen, IncidentStatusBadge, shortAge, ViewTabs } from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { endSessionIfRejected, getWorkspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.incidents.title };

/** The row's title link; its ::after covers the whole row so the row is one click target. */
const rowLink =
  "inline-flex min-h-6 items-center rounded-sm font-semibold text-foreground outline-none after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:underline focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset";

const activeCount = (links: { unlinked_at: string | null }[]) =>
  links.filter((l) => !l.unlinked_at).length;

function IncidentTile() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-tonal text-tonal-foreground"
    >
      <Icon name="incidents" duotone />
    </span>
  );
}

function Owner({ name }: { name: string | null }) {
  return name ? (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar name={name} size="sm" />
      <span className="break-words">{name}</span>
    </span>
  ) : (
    <span className="text-muted-foreground">{m.incidents.noOwner}</span>
  );
}

/** Incidents in the buildings the user manages (RLS), bounded to 100, newest activity first. */
export default async function IncidentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "reports.view")) return <AccessDenied />;
  const view = (await searchParams).view === "resolved" ? "resolved" : "active";
  const base = `/o/${workspace.organization.slug}/incidents`;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("incidents")
    .select(
      "id, title, status, updated_at, building:buildings!incidents_building_same_org(name), owner:maintenance_personnel!incidents_owner_same_org(display_name), links:incident_tickets!incident_tickets_incident_same_org(unlinked_at)",
    )
    .eq("organization_id", workspace.organization.id)
    .in("status", view === "active" ? ["open", "in_progress"] : ["resolved", "closed"])
    .order("updated_at", { ascending: false })
    .limit(100);
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "incidents.list").message);
  const tz = workspace.organization.timezone;
  const rows = data ?? [];
  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader title={m.incidents.title} description={m.incidents.intro} />
      <div className="overflow-hidden rounded-xl bg-surface shadow-card">
        <ViewTabs
          label={m.incidents.views}
          tabs={[
            { href: base, label: m.incidents.active, current: view === "active" },
            {
              href: `${base}?view=resolved`,
              label: m.incidents.resolvedTab,
              current: view === "resolved",
            },
          ]}
        />
        {rows.length === 0 ? (
          <div className="p-4 sm:p-5">
            <EmptyState title={m.incidents.none} illustration={<EmptyArt icon="incidents" />}>
              {m.incidents.noneHelp}
            </EmptyState>
          </div>
        ) : (
          <>
            {/* Wide screens: a resource table like the requests inbox; the whole row opens it. */}
            <table className="hidden w-full text-left md:table">
              <caption className="sr-only">{m.incidents.title}</caption>
              <thead className="border-b border-line bg-muted text-[13px] text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 pr-3 pl-5 font-medium">
                    {m.incidents.incident}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {m.requests.status}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {m.incidents.reports}
                  </th>
                  <th scope="col" className="hidden px-3 py-2 font-medium lg:table-cell">
                    {m.incidents.ownerColumn}
                  </th>
                  <th scope="col" className="py-2 pr-5 pl-3 text-right font-medium">
                    {m.incidents.updated}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((i) => (
                  <tr
                    key={i.id}
                    className="relative align-top transition-colors duration-150 ease-out hover:bg-muted"
                  >
                    <th scope="row" className="py-3 pr-3 pl-5 font-normal">
                      <div className="flex min-w-0 items-start gap-3">
                        <IncidentTile />
                        <div className="min-w-0">
                          <Link href={`${base}/${i.id}`} className={`${rowLink} break-words`}>
                            {i.title}
                          </Link>
                          <p className="inline-flex items-center gap-1 text-[13px] text-muted-foreground">
                            <Icon name="buildings" className="size-4 shrink-0" />
                            {i.building.name}
                          </p>
                        </div>
                      </div>
                    </th>
                    <td className="px-3 py-3">
                      <IncidentStatusBadge status={i.status} />
                    </td>
                    <td className="px-3 py-3 text-[13px] whitespace-nowrap">
                      {m.incidents.reportCount(activeCount(i.links))}
                    </td>
                    <td className="hidden px-3 py-3 text-[13px] lg:table-cell">
                      <Owner name={i.owner?.display_name ?? null} />
                    </td>
                    <td className="py-3 pr-5 pl-3 text-right text-[13px] whitespace-nowrap">
                      <time dateTime={i.updated_at} title={formatWhen(i.updated_at, tz)}>
                        {shortAge(i.updated_at)}
                      </time>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Narrow screens: the same rows, stacked; still one click target each. */}
            <ul className="divide-y divide-line md:hidden">
              {rows.map((i) => (
                <li
                  key={i.id}
                  className="relative flex gap-3 px-4 py-3 transition-colors duration-150 ease-out hover:bg-muted"
                >
                  <IncidentTile />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`${base}/${i.id}`} className={`${rowLink} min-w-0 break-words`}>
                        {i.title}
                      </Link>
                      <span className="shrink-0 text-[13px] text-muted-foreground">
                        <time dateTime={i.updated_at} title={formatWhen(i.updated_at, tz)}>
                          {shortAge(i.updated_at)}
                        </time>
                      </span>
                    </div>
                    <p className="text-[13px] break-words text-muted-foreground">
                      {i.building.name} · {m.incidents.reportCount(activeCount(i.links))}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
                      <IncidentStatusBadge status={i.status} />
                      <Owner name={i.owner?.display_name ?? null} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
