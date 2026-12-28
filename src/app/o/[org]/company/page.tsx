import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { EmptyState, PageHeader, Section } from "@/components/ui/layout";
import { CategoryIcon, EmptyArt } from "@/components/ui/visuals";
import { formatWhen, TicketStatusBadge } from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { endSessionIfRejected, getWorkspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.company.title };

/** A short relative age ("40 m", "5 h", "3 d"); the full date stays in the title. */
function shortAge(iso: string, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return m.company.age(minutes, "m");
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return m.company.age(hours, "h");
  return m.company.age(Math.floor(hours / 24), "d");
}

function currentTime(): number {
  return Date.now();
}

/**
 * Tenant representative: their company's requests, public view only (GEN-009 §6). Polaris
 * index template (GEN-013 revision): one card, one row per request, the whole row a link.
 */
export default async function CompanyRequestsPage({
  params,
}: {
  params: Promise<{ org: string }>;
}) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "company.view")) return <AccessDenied />;
  const supabase = await createClient();
  const [list, categories] = await Promise.all([
    supabase.rpc("company_tickets", { p_organization_id: workspace.organization.id }),
    // Read-only: category keys for the tiles (organisation members can read categories).
    supabase
      .from("issue_categories")
      .select("key, label")
      .eq("organization_id", workspace.organization.id),
  ]);
  for (const r of [list, categories]) {
    endSessionIfRejected(r.error);
    if (r.error) throw new Error(toSafeError(r.error, "company.list").message);
  }
  const rows = list.data ?? [];
  const keys = new Map((categories.data ?? []).map((c) => [c.label, c.key]));
  const tz = workspace.organization.timezone;
  const nowMs = currentTime();
  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader title={m.company.title} description={m.company.intro} />
      {rows.length === 0 ? (
        <EmptyState title={m.company.none} illustration={<EmptyArt icon="company" />}>
          {m.company.noneHelp}
        </EmptyState>
      ) : (
        <Section title={m.company.listTitle} flush>
          <ul className="divide-y divide-line border-t border-line">
            {rows.map((r) => (
              <li key={r.ticket_id}>
                <Link
                  href={`/o/${workspace.organization.slug}/company/${r.ticket_id}`}
                  className="flex items-start gap-3 px-4 py-3.5 outline-none transition-colors duration-150 ease-out hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5"
                >
                  <CategoryIcon category={keys.get(r.category_label)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[15px] leading-6 font-semibold">
                        {r.category_label}
                      </span>
                      <TicketStatusBadge status={r.status} />
                    </div>
                    <p className="mt-1 flex items-start gap-1.5 leading-5">
                      <Icon name="pin" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 break-words">{r.location_label}</span>
                    </p>
                    <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
                      <span className="font-medium text-foreground">{r.reference}</span> ·{" "}
                      <time dateTime={r.reported_at} title={formatWhen(r.reported_at, tz)}>
                        {m.company.reportedAgo(shortAge(r.reported_at, nowMs))}
                      </time>
                    </p>
                  </div>
                  <Icon name="chevron" className="mt-2 size-5 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
