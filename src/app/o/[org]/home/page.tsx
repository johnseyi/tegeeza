import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { EmptyState, PageHeader, Section, StatTile } from "@/components/ui/layout";
import { CategoryIcon, EmptyArt } from "@/components/ui/visuals";
import { homeOverview, PIPELINE_STATUSES } from "@/features/operations/overview";
import { formatWhen, PriorityBadge, TicketStatusBadge, shortAge } from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { getWorkspace } from "@/features/workspace/queries";
import { cn } from "@/lib/utils";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.home.title };

type PipelineStatus = (typeof PIPELINE_STATUSES)[number];

/** Each status: a fill for the bar and the same symbol the status badge uses. */
const STATUS_STYLE: Record<PipelineStatus, { fill: string; symbol: string }> = {
  reported: { fill: "bg-info-foreground", symbol: "●" },
  acknowledged: { fill: "bg-muted-foreground", symbol: "○" },
  assigned: { fill: "bg-cat-lifts-fg", symbol: "○" },
  in_progress: { fill: "bg-warning-foreground", symbol: "◐" },
  reopened: { fill: "bg-critical-foreground", symbol: "○" },
  resolved: { fill: "bg-positive-foreground", symbol: "✓" },
};

function currentTime(): number {
  return Date.now();
}

/**
 * Home overview (GEN-013 revision, Polaris "overview" template): real figures only, each
 * linking to the matching filtered requests inbox. Same access as the inbox (reports.view).
 */
export default async function HomePage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "reports.view")) return <AccessDenied />;

  const data = await homeOverview(workspace);
  const tz = workspace.organization.timezone;
  const base = `/o/${workspace.organization.slug}`;
  const requests = `${base}/requests`;
  const nowMs = currentTime();
  const today = new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeZone: tz }).format(
    new Date(nowMs),
  );
  const pipelineTotal = data.byStatus.reduce((sum, s) => sum + s.count, 0);
  const maxBuilding = Math.max(1, ...data.byBuilding.map((b) => b.open));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={m.home.title} description={`${m.home.today(today)} ${m.home.intro}`} />

      <section aria-label={m.home.statsLabel} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {/* Each tile opens the inbox with exactly the filters its count uses. */}
        <StatTile
          label={m.home.open}
          value={data.open}
          hint={m.home.openHint}
          href={`${requests}?sort=priority`}
        />
        <StatTile
          label={m.home.urgent}
          value={data.urgent}
          hint={m.home.urgentHint(data.high)}
          tone={data.urgent > 0 ? "critical" : "neutral"}
          href={`${requests}?priority=urgent`}
        />
        <StatTile
          label={m.home.unassigned}
          value={data.unassigned}
          hint={m.home.unassignedHint}
          tone={data.unassigned > 0 ? "warning" : "neutral"}
          href={`${requests}?assignee=none&sort=priority`}
        />
        <StatTile
          label={m.home.awaiting}
          value={data.awaiting}
          hint={m.home.awaitingHint}
          tone="positive"
          href={`${requests}?status=resolved`}
        />
      </section>

      {!data.anyEver ? (
        <EmptyState title={m.home.noneYet} illustration={<EmptyArt icon="requests" />}>
          {m.home.noneYetHelp}
        </EmptyState>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-5">
          <Section
            title={m.home.attentionTitle}
            description={m.home.attentionIntro}
            flush
            actions={
              <Link
                href={`${requests}?sort=priority`}
                className="inline-flex min-h-9 items-center rounded-md px-2 text-[13px] font-semibold text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
              >
                {m.home.viewAll}
              </Link>
            }
          >
            {data.attention.length === 0 ? (
              <div className="flex flex-col items-center gap-1 px-4 pt-2 pb-8 text-center sm:px-5">
                <EmptyArt icon="check" />
                <p className="font-semibold">{m.home.attentionNone}</p>
                <p className="max-w-[48ch] text-[13px] text-muted-foreground">
                  {m.home.attentionNoneHelp}
                </p>
              </div>
            ) : (
              <>
                {data.urgent > 0 ? (
                  <p className="mx-4 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-critical px-3 py-2 font-semibold text-critical-foreground sm:mx-5">
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden="true">▲▲</span>
                      {m.home.attentionUrgent(data.urgent)}
                    </span>
                    <Link
                      href={`${requests}?priority=urgent`}
                      className="inline-flex min-h-8 items-center rounded-sm text-[13px] underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
                    >
                      {m.home.attentionUrgentLink}
                    </Link>
                  </p>
                ) : null}
                <ul className="divide-y divide-line border-t border-line">
                  {data.attention.map((r) => {
                    const age = shortAge(r.createdAt);
                    const urgent = r.priority === "urgent";
                    return (
                      <li key={r.id} className="relative">
                        {urgent ? (
                          <span
                            aria-hidden="true"
                            className="absolute inset-y-0 left-0 w-1 bg-critical-foreground"
                          />
                        ) : null}
                        <Link
                          href={`${requests}/${r.id}`}
                          className="flex items-start gap-3 px-4 py-3 outline-none transition-colors duration-150 ease-out hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5"
                        >
                          <CategoryIcon category={r.categoryKey} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                              <span className="text-[15px] font-semibold">{r.categoryLabel}</span>
                              <span className="text-[13px] font-medium text-muted-foreground">
                                {r.reference}
                              </span>
                            </span>
                            <span className="mt-0.5 flex items-start gap-1 text-[13px] break-words text-muted-foreground">
                              <Icon name="pin" className="mt-0.5 size-3.5 shrink-0" />
                              <span className="min-w-0">
                                {r.buildingName} · {r.location}
                              </span>
                            </span>
                            <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              {r.priority === "urgent" || r.priority === "high" ? (
                                <PriorityBadge priority={r.priority} />
                              ) : null}
                              <TicketStatusBadge status={r.status} />
                              {r.assigneeName ? null : (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                                  <Icon name="user" className="size-3.5" />
                                  {m.home.unassignedLabel}
                                </span>
                              )}
                            </span>
                          </span>
                          <time
                            dateTime={r.createdAt}
                            title={formatWhen(r.createdAt, tz)}
                            className="shrink-0 text-[13px] whitespace-nowrap text-muted-foreground"
                          >
                            <span className="sr-only">{m.home.ageLabel(age)}</span>
                            <span aria-hidden="true">{age}</span>
                          </time>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </Section>

          <div className="flex flex-col gap-4 lg:gap-5">
            <Section title={m.home.statusTitle} description={m.home.statusIntro}>
              {pipelineTotal === 0 ? (
                <p className="text-[13px] text-muted-foreground">{m.home.noneOpenHelp}</p>
              ) : (
                <>
                  {/* Decorative: the worded legend below carries every status and count. */}
                  <div
                    aria-hidden="true"
                    className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted"
                  >
                    {data.byStatus
                      .filter((s) => s.count > 0)
                      .map((s) => (
                        <span
                          key={s.status}
                          className={cn(
                            "h-full first:rounded-l-full last:rounded-r-full",
                            STATUS_STYLE[s.status].fill,
                          )}
                          style={{ width: `${(s.count / pipelineTotal) * 100}%` }}
                        />
                      ))}
                  </div>
                  <ul aria-label={m.home.statusLegend} className="mt-4 flex flex-col gap-1.5">
                    {data.byStatus.map((s) => (
                      <li key={s.status}>
                        <Link
                          href={`${requests}?status=${s.status}`}
                          className="-mx-2 flex min-h-8 items-center gap-2.5 rounded-md px-2 text-[13px] outline-none transition-colors duration-150 ease-out hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              "size-2.5 shrink-0 rounded-sm",
                              STATUS_STYLE[s.status].fill,
                            )}
                          />
                          <span className="flex-1">{m.statuses[s.status] ?? s.status}</span>
                          <span className="tabular font-semibold">{s.count}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Section>

            {data.byBuilding.length > 1 ? (
              <Section title={m.home.buildingTitle} description={m.home.buildingIntro}>
                <ul className="flex flex-col gap-3">
                  {data.byBuilding.map((b) => (
                    <li key={b.id}>
                      <Link
                        href={`${requests}?building=${b.id}`}
                        className="-mx-2 flex flex-col gap-1.5 rounded-md px-2 py-1.5 outline-none transition-colors duration-150 ease-out hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="flex items-center justify-between gap-3 text-[13px]">
                          <span className="flex min-w-0 items-center gap-2 font-medium">
                            <Icon
                              name="buildings"
                              className="size-4 shrink-0 text-muted-foreground"
                            />
                            <span className="break-words">{b.name}</span>
                          </span>
                          <span className="shrink-0 text-muted-foreground">
                            {m.home.buildingOpen(b.open)}
                          </span>
                        </span>
                        <span aria-hidden="true" className="block h-2 w-full rounded-full bg-muted">
                          <span
                            className="block h-full rounded-full bg-primary"
                            style={{ width: `${(b.open / maxBuilding) * 100}%` }}
                          />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
