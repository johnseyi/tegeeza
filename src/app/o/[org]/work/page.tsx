import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { Notice, PageHeader, Section } from "@/components/ui/layout";
import { CategoryIcon, EmptyArt } from "@/components/ui/visuals";
import { type Assignment, myAssignments } from "@/features/operations/queries";
import { formatWhen, PriorityBadge, TicketStatusBadge } from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { endSessionIfRejected, getWorkspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.work.title };

const linkClass =
  "inline-flex min-h-6 items-center font-medium text-link underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-[3px] focus-visible:ring-ring rounded-sm pointer-coarse:min-h-11";

const PRIORITY_ORDER: Record<string, number> = { urgent: 0, high: 1 };

/** A short relative age ("40 m", "5 h", "3 d"); the full date stays in the title. */
function shortAge(iso: string, nowMs: number): string | null {
  const minutes = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return null; // "just now"
  if (minutes < 60) return m.work.age(minutes, "m");
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return m.work.age(hours, "h");
  return m.work.age(Math.floor(hours / 24), "d");
}

function currentTime(): number {
  return Date.now();
}

/**
 * Category keys by label (read-only; organisation members can read the category list under
 * RLS). The assignment list only carries the label, and the tile needs the key.
 */
async function categoryKeys(organizationId: string): Promise<Map<string, string>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("issue_categories")
    .select("key, label")
    .eq("organization_id", organizationId);
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "work.categories").message);
  return new Map((data ?? []).map((c) => [c.label, c.key]));
}

function Row({
  a,
  base,
  categoryKey,
  nowMs,
}: {
  a: Assignment;
  base: string;
  categoryKey: string | undefined;
  nowMs: number;
}) {
  const when = a.endedAt ?? a.assignedAt;
  const age = shortAge(when, nowMs);
  const urgent = a.priority === "urgent" && !a.endedAt;
  // The whole row is the link (moses-build-standards §4.3): one large target on a phone.
  return (
    <li>
      <Link
        href={`${base}/work/${a.ticketId}`}
        className={cn(
          "flex min-h-11 items-start gap-3 px-4 py-3.5 outline-none transition-colors duration-150 ease-out hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5",
          urgent && "border-l-4 border-critical-foreground pl-3 sm:pl-4",
        )}
      >
        <CategoryIcon category={categoryKey} />
        <div className="min-w-0 flex-1">
          <p className="text-base leading-6 font-semibold break-words">{a.categoryLabel}</p>
          {/* Priority leads (it decides what to do first); badges at 13 px on every size. */}
          <div className="mt-1 flex flex-wrap items-center gap-1.5 *:text-[13px]">
            <PriorityBadge priority={a.priority} />
            <TicketStatusBadge status={a.status} />
          </div>
          <p className="mt-1.5 flex items-start gap-1.5 text-[15px] leading-5">
            <Icon name="pin" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 break-words">
              {a.buildingName} · {a.location}
            </span>
          </p>
          <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
            <span className="font-medium text-foreground">{a.reference}</span> ·{" "}
            <time dateTime={when} title={formatWhen(when, a.timezone)}>
              {age === null
                ? a.endedAt
                  ? m.work.endedJustNow
                  : m.work.assignedJustNow
                : a.endedAt
                  ? m.work.endedAgo(age)
                  : m.work.assignedAgo(age)}
            </time>
          </p>
        </div>
        <Icon name="chevron" className="mt-2 size-5 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

/**
 * Technician workspace (GEN-008 §12): only the signed-in person's own assignments, from a
 * database function that filters by their personnel record. No inbox, no other people's work.
 * Phone-first resource list (GEN-013 revision): urgent work first, with a critical edge and
 * the word "Urgent"; each row is one large link.
 */
export default async function WorkPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "work.view")) return <AccessDenied />;
  const showHistory = (await searchParams).history === "1";
  const base = `/o/${workspace.organization.slug}`;
  const [{ isPersonnel, rows }, keys] = await Promise.all([
    myAssignments(workspace, showHistory),
    categoryKeys(workspace.organization.id),
  ]);
  const nowMs = currentTime();
  const active = rows
    .filter((r) => !r.endedAt && !["resolved", "closed", "cancelled"].includes(r.status))
    // Stable: keeps the database order within each priority band.
    .map((r, i) => ({ r, i }))
    .sort(
      (x, y) =>
        (PRIORITY_ORDER[x.r.priority] ?? 2) - (PRIORITY_ORDER[y.r.priority] ?? 2) || x.i - y.i,
    )
    .map(({ r }) => r);
  const earlier = rows.filter((r) => !active.includes(r));
  const row = (a: Assignment) => (
    <Row
      key={`${a.ticketId}-${a.assignedAt}`}
      a={a}
      base={base}
      categoryKey={keys.get(a.categoryLabel)}
      nowMs={nowMs}
    />
  );

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader title={m.work.title} description={m.work.intro} />
      {!isPersonnel ? (
        <Notice tone="info" title={m.work.notPersonnel} />
      ) : (
        <>
          <Section title={m.work.active} flush>
            {active.length === 0 ? (
              <div className="flex flex-col items-center gap-1 border-t border-line px-6 py-8 text-center">
                <EmptyArt icon="work" />
                <p className="text-[15px] font-semibold">{m.work.none}</p>
                <p className="max-w-[48ch] text-[13px] leading-5 text-muted-foreground">
                  {m.work.noneHelp}
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line border-t border-line">{active.map(row)}</ul>
            )}
          </Section>
          <Section
            title={m.work.history}
            flush={showHistory && earlier.length > 0}
            actions={
              showHistory ? (
                <Link href={`${base}/work`} className={linkClass}>
                  {m.work.hideHistory}
                </Link>
              ) : null
            }
          >
            {!showHistory ? (
              <Link href={`${base}/work?history=1`} className={linkClass}>
                {m.work.showHistory}
              </Link>
            ) : earlier.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{m.work.noHistory}</p>
            ) : (
              <ul className="divide-y divide-line border-t border-line">{earlier.map(row)}</ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
