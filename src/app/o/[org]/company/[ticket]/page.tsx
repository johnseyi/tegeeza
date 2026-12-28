import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { Notice, PageHeader, Section } from "@/components/ui/layout";
import { CategoryIcon } from "@/components/ui/visuals";
import { CompanyActions } from "@/features/company/forms";
import { formatWhen, TicketStatusBadge } from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { endSessionIfRejected, getWorkspace, idSchema } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.company.title };

type PublicEvent = { type: string; at: string; to?: string; body?: string; closure?: string };

/**
 * One company request for a tenant representative: the same public projection the reporter
 * sees (no description, notes, contact or staff names), plus confirm / not fixed / reopen.
 * Detail template (GEN-013 revision): their answer (when one is possible) first, then the
 * request and its public updates; read-only otherwise.
 */
export default async function CompanyTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; ticket: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org, ticket: ticketParam } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "company.view")) return <AccessDenied />;
  const id = idSchema.safeParse(ticketParam);
  if (!id.success) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("company_ticket", { p_ticket_id: id.data })
    .maybeSingle();
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "company.ticket").message);
  if (!data) notFound();
  // Read-only: the category key for the tile (organisation members can read categories).
  const cats = await supabase
    .from("issue_categories")
    .select("key")
    .eq("organization_id", workspace.organization.id)
    .eq("label", data.category_label)
    .limit(1);
  endSessionIfRejected(cats.error);
  if (cats.error) throw new Error(toSafeError(cats.error, "company.category").message);
  const catKey = cats.data?.[0]?.key;
  const raw = (await searchParams).notice;
  const key = Array.isArray(raw) ? raw[0] : raw;
  const notice =
    key && Object.hasOwn(m.company.actionsDone, key) ? m.company.actionsDone[key] : null;
  const tz = workspace.organization.timezone;
  const events = (data.events as PublicEvent[] | null) ?? [];
  const answerable = data.status === "resolved" || data.status === "closed";
  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader
        title={`${data.reference} · ${data.category_label}`}
        backLink={
          <Link
            href={`/o/${workspace.organization.slug}/company`}
            className="inline-flex min-h-6 items-center text-link underline underline-offset-4 pointer-coarse:min-h-11"
          >
            {m.company.back}
          </Link>
        }
        meta={<TicketStatusBadge status={data.status} />}
        description={m.company.publicOnly}
      />
      {notice ? <Notice tone="info" title={notice} /> : null}
      {answerable ? (
        <Section
          title={data.status === "resolved" ? m.tracking.fixedTitle : m.tracking.reopenTitle}
          description={data.status === "resolved" ? m.tracking.fixedIntro : m.tracking.reopenIntro}
        >
          <CompanyActions
            org={workspace.organization.slug}
            ticketId={id.data}
            status={data.status}
            reopenPending={data.reopen_pending}
          />
        </Section>
      ) : data.status !== "cancelled" ? (
        <Section title={m.company.nextStep}>
          <p className="text-[13px] leading-5 text-muted-foreground">{m.company.nothingToDo}</p>
        </Section>
      ) : null}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-5">
        <Section title={m.company.details} className="lg:col-start-2 lg:row-start-1">
          <div className="flex items-center gap-3">
            <CategoryIcon category={catKey} />
            <p className="font-semibold">{data.category_label}</p>
          </div>
          <dl className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
            <div>
              <dt className="text-[13px] text-muted-foreground">{m.tracking.location}</dt>
              <dd className="flex items-start gap-1.5 font-medium">
                <Icon name="pin" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 break-words">{data.location_label}</span>
              </dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">{m.tracking.reference}</dt>
              <dd className="font-medium">{data.reference}</dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">{m.tracking.reportedAt}</dt>
              <dd>
                <time dateTime={data.reported_at}>{formatWhen(data.reported_at, tz)}</time>
              </dd>
            </div>
            {data.status === "closed" ? (
              <div>
                <dt className="text-[13px] text-muted-foreground">{m.ticket.closure}</dt>
                <dd>
                  {data.closure_type === "tenant_confirmed"
                    ? m.tracking.closedConfirmed
                    : m.tracking.closedReviewed}
                </dd>
              </div>
            ) : null}
          </dl>
        </Section>
        <Section title={m.tracking.history} className="lg:col-start-1 lg:row-start-1">
          {events.length === 0 ? null : (
            <ol className="flex flex-col">
              {[...events].reverse().map((e, i) => (
                <li
                  key={`${e.type}-${i}`}
                  className="relative pb-5 pl-7 leading-5 before:absolute before:top-5 before:bottom-0 before:left-2 before:w-px before:bg-line last:pb-0 last:before:hidden"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute top-1 left-0 size-4 rounded-full border-4 border-surface",
                      e.body ? "bg-ring" : "bg-tonal-strong",
                    )}
                  />
                  <span className="font-semibold">
                    {e.type === "ticket.status_changed" && e.to
                      ? `${m.tracking.statusChangedTo} “${m.tracking.statuses[e.to] ?? e.to}”`
                      : (m.tracking.events[e.type] ?? e.type)}
                  </span>
                  <span className="text-[13px] text-muted-foreground">
                    {" "}
                    · <time dateTime={e.at}>{formatWhen(e.at, tz)}</time>
                  </span>
                  {e.body ? (
                    <p className="mt-2 rounded-lg bg-muted px-4 py-3 break-words whitespace-pre-wrap">
                      {e.body}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>
    </div>
  );
}
