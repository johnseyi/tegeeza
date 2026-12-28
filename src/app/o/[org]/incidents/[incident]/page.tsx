import { randomUUID } from "node:crypto";

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { Avatar, Notice, PageHeader, Section } from "@/components/ui/layout";
import { CategoryIcon } from "@/components/ui/visuals";
import {
  AcknowledgeForm,
  LinkForm,
  NoteForm,
  OwnerForm,
  PublishForm,
  ResolveForm,
  TransitionForm,
  UnlinkForm,
} from "@/features/incidents/forms";
import { eligiblePersonnel } from "@/features/operations/queries";
import { formatWhen, IncidentStatusBadge, TicketStatusBadge } from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { endSessionIfRejected, getWorkspace, idSchema } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.incidents.title };

/** A linked report's reference (the row also holds the Unlink action, so no row overlay). */
const rowLink =
  "inline-flex min-h-6 items-center rounded-sm font-semibold text-foreground outline-none hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Incident workspace (GEN-010 §11). Managers of the building only (RLS + every action re-checks
 * in the database). Each linked report keeps its own status and history; publishing and
 * resolution are explicit and per report.
 */
export default async function IncidentPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; incident: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org, incident: raw } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "reports.view")) return <AccessDenied />;
  const id = idSchema.safeParse(raw);
  if (!id.success) notFound();
  const orgId = workspace.organization.id;
  const slug = workspace.organization.slug;
  const manage = can(workspace.role, "requests.manage");
  const supabase = await createClient();

  const [incident, links, events, preview, ackPreview] = await Promise.all([
    supabase
      .from("incidents")
      .select(
        "id, title, description, status, building_id, owner_personnel_id, resolution_note, created_at, resolved_at, building:buildings!incidents_building_same_org(name, timezone), owner:maintenance_personnel!incidents_owner_same_org(display_name)",
      )
      .eq("organization_id", orgId)
      .eq("id", id.data)
      .maybeSingle(),
    supabase
      .from("incident_tickets")
      .select(
        "id, ticket_id, linked_at, unlinked_at, unlink_reason, ticket:tickets!incident_tickets_ticket_same_org(id, reference, status, space:spaces!tickets_space_same_building(name, floor:floors!spaces_floor_same_building(label)))",
      )
      .eq("organization_id", orgId)
      .eq("incident_id", id.data)
      .order("linked_at"),
    supabase
      .from("incident_events")
      .select("id, event_type, actor_user_id, data, created_at")
      .eq("organization_id", orgId)
      .eq("incident_id", id.data)
      .order("id", { ascending: false })
      .limit(200),
    supabase.rpc("incident_resolution_preview", { p_incident_id: id.data }),
    supabase.rpc("incident_acknowledgment_preview", { p_incident_id: id.data }),
  ]);
  for (const r of [incident, links, events, preview, ackPreview]) {
    endSessionIfRejected(r.error);
    if (r.error) throw new Error(toSafeError(r.error, "incident.get").message);
  }
  const inc = incident.data;
  if (!inc) notFound();
  const tz = inc.building.timezone;
  const active = (links.data ?? []).filter((l) => !l.unlinked_at);
  const history = (links.data ?? []).filter((l) => l.unlinked_at);
  const recipients = active.filter(
    (l) => !["closed", "cancelled"].includes(l.ticket.status),
  ).length;
  const [people, categories] = await Promise.all([
    manage ? eligiblePersonnel(workspace, inc.building_id) : Promise.resolve([]),
    // Category of each linked report, for its icon only (read through RLS; soft on failure).
    active.length
      ? supabase
          .from("ticket_inbox")
          .select("id, category_key, category_label")
          .eq("organization_id", orgId)
          .in(
            "id",
            active.map((l) => l.ticket.id),
          )
      : Promise.resolve({
          data: [] as { id: string; category_key: string; category_label: string }[],
        }),
  ]);
  const categoryOf = new Map(
    (categories.data ?? []).map((c) => [c.id, { key: c.category_key, label: c.category_label }]),
  );
  const sp = await searchParams;
  const noticeKey = Array.isArray(sp.notice) ? sp.notice[0] : sp.notice;
  const publishedRaw = Array.isArray(sp.published) ? sp.published[0] : sp.published;
  const ackRaw = Array.isArray(sp.acknowledged) ? sp.acknowledged[0] : sp.acknowledged;
  const ackSkippedRaw = Array.isArray(sp.skipped) ? sp.skipped[0] : sp.skipped;
  const notice =
    publishedRaw !== undefined && /^\d{1,3}$/.test(publishedRaw)
      ? m.incidents.published(Number(publishedRaw))
      : ackRaw !== undefined && /^\d{1,3}$/.test(ackRaw)
        ? m.incidents.acknowledged(
            Number(ackRaw),
            ackSkippedRaw && /^\d{1,3}$/.test(ackSkippedRaw) ? Number(ackSkippedRaw) : 0,
          )
        : noticeKey && Object.hasOwn(m.incidents.notices, noticeKey)
          ? m.incidents.notices[noticeKey]
          : null;
  const base = { org: slug, incidentId: inc.id };
  const open = inc.status === "open" || inc.status === "in_progress";
  const lastResolution = (events.data ?? []).find((e) => e.event_type === "incident.resolved");
  const resolutionResults = (
    ((lastResolution?.data ?? {}) as { results?: { reference: string; outcome: string }[] })
      .results ?? []
  ).filter((r) => typeof r.reference === "string");

  const placeOf = (l: (typeof active)[number]) =>
    `${l.ticket.space.floor.label} · ${l.ticket.space.name}`;
  const linkById = new Map(active.map((l) => [l.ticket.id, l]));
  const recipientList = active
    .filter((l) => !["closed", "cancelled"].includes(l.ticket.status))
    .map((l) => ({ ticketId: l.ticket.id, reference: l.ticket.reference, place: placeOf(l) }));
  const ownerName = inc.owner?.display_name ?? null;

  // Phone order: status and the next step first, then what the incident is, then the rest.
  // Laptop: main column (summary, linked reports, activity) beside the rail.
  const resolvable = (preview.data ?? []).some((p) => p.eligible);
  const acknowledgeable = (ackPreview.data ?? []).some((p) => p.eligible);
  return (
    <div className="flex min-w-0 flex-col gap-4 lg:gap-5">
      <PageHeader
        title={inc.title}
        description={`${inc.building.name} · ${m.incidents.reportCount(active.length)}`}
        backLink={
          <Link
            href={`/o/${slug}/incidents`}
            className="inline-flex min-h-6 items-center text-link"
          >
            {m.incidents.back}
          </Link>
        }
        meta={<IncidentStatusBadge status={inc.status} />}
      />
      {notice ? <Notice tone="success" title={notice} /> : null}
      {resolutionResults.length > 0 && inc.status !== "in_progress" ? (
        <Section title={m.incidents.resolvedSummary}>
          <ul className="-my-2 divide-y divide-line">
            {resolutionResults.map((r) => (
              <li key={r.reference} className="py-2">
                <span className="font-medium">{r.reference}</span>: {r.outcome}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:gap-5">
        {/* Rail, top: status, ownership and the actions that move the incident forward. */}
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-start-1 lg:gap-5">
          <Section title={m.incidents.statusTitle}>
            <div className="flex flex-col gap-4">
              <div>
                <IncidentStatusBadge status={inc.status} />
                <p className="mt-1.5">{m.incidents.statusMeaning[inc.status] ?? ""}</p>
              </div>
              <div className="border-t border-line pt-3">
                <p className="text-[13px] text-muted-foreground">{m.incidents.owner}</p>
                <p className="mt-1 flex items-center gap-2 font-medium">
                  {ownerName ? (
                    <>
                      <Avatar name={ownerName} />
                      <span className="break-words">{ownerName}</span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">{m.incidents.noOwner}</span>
                  )}
                </p>
                {manage ? (
                  <div className="mt-1.5">
                    <OwnerForm
                      {...base}
                      current={inc.owner_personnel_id}
                      people={people.map((p) => ({ id: p.id, name: p.name }))}
                    />
                  </div>
                ) : null}
              </div>
              {manage && inc.status === "open" ? (
                <div className="border-t border-line pt-3">
                  <p className="mb-2 text-[13px] text-muted-foreground">{m.incidents.nextStep}</p>
                  <TransitionForm
                    {...base}
                    action="start"
                    label={m.incidents.start}
                    pending={m.incidents.starting}
                  />
                </div>
              ) : null}
              {manage && inc.status === "resolved" ? (
                <>
                  <div className="border-t border-line pt-3">
                    <h3 className="font-semibold">{m.incidents.close}</h3>
                    <p className="mt-0.5 mb-2.5 text-[13px] text-muted-foreground">
                      {m.incidents.closeHint}
                    </p>
                    <TransitionForm
                      {...base}
                      action="close"
                      label={m.incidents.close}
                      pending={m.incidents.closing}
                    />
                  </div>
                  <div className="border-t border-line pt-3">
                    <h3 className="font-semibold">{m.incidents.reassessTitle}</h3>
                    <p className="mt-0.5 mb-2.5 text-[13px] text-muted-foreground">
                      {m.incidents.reassessHint}
                    </p>
                    <TransitionForm
                      {...base}
                      action="reassess"
                      label={m.incidents.reassess}
                      pending={m.incidents.starting}
                      withReason
                    />
                  </div>
                </>
              ) : null}
            </div>
          </Section>
          {manage && open && acknowledgeable ? (
            <Section title={m.incidents.ackTitle}>
              <AcknowledgeForm
                {...base}
                idempotencyKey={randomUUID()}
                preview={(ackPreview.data ?? []).map((p) => {
                  const l = linkById.get(p.ticket_id);
                  return {
                    ticketId: p.ticket_id,
                    reference: p.reference,
                    eligible: p.eligible,
                    reason: p.reason,
                    badge: <TicketStatusBadge status={p.status} />,
                    ...(l ? { place: placeOf(l) } : {}),
                  };
                })}
              />
            </Section>
          ) : null}
          {manage && open && recipients > 0 ? (
            <Section title={m.incidents.publishTitle}>
              <PublishForm
                {...base}
                primary={inc.status === "in_progress" && !resolvable}
                idempotencyKey={randomUUID()}
                recipients={recipients}
                recipientList={recipientList}
              />
            </Section>
          ) : null}
          {manage && open ? (
            <Section title={m.incidents.resolveTitle} description={m.incidents.resolveHint}>
              <ResolveForm
                {...base}
                primary={inc.status === "in_progress" && resolvable}
                preview={(preview.data ?? []).map((p) => {
                  const l = linkById.get(p.ticket_id);
                  return {
                    ticketId: p.ticket_id,
                    reference: p.reference,
                    status: p.status,
                    eligible: p.eligible,
                    reason: p.reason,
                    badge: <TicketStatusBadge status={p.status} />,
                    ...(l ? { place: placeOf(l) } : {}),
                  };
                })}
              />
            </Section>
          ) : null}
        </div>

        {/* Main column: what the incident is, which reports it covers, what happened. */}
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:gap-5">
          <Section title={m.incidents.summaryTitle}>
            <div className="flex flex-col gap-3">
              {inc.description ? (
                <p className="break-words whitespace-pre-wrap">{inc.description}</p>
              ) : null}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                <div className="min-w-0">
                  <dt className="text-[13px] text-muted-foreground">{m.incidents.building}</dt>
                  <dd className="mt-0.5 inline-flex items-center gap-1.5 font-medium break-words">
                    <Icon name="buildings" className="size-4 shrink-0 text-muted-foreground" />
                    {inc.building.name}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[13px] text-muted-foreground">{m.incidents.reports}</dt>
                  <dd className="mt-0.5 font-medium">{active.length}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[13px] text-muted-foreground">{m.incidents.created}</dt>
                  <dd className="mt-0.5 font-medium">
                    <time dateTime={inc.created_at} title={formatWhen(inc.created_at, tz)}>
                      {formatWhen(inc.created_at, tz)}
                    </time>
                  </dd>
                </div>
              </dl>
            </div>
          </Section>

          <Section title={m.incidents.reports} flush>
            <ul className="divide-y divide-line border-t border-line">
              {active.map((l) => {
                const cat = categoryOf.get(l.ticket.id);
                const unlinkable = manage && inc.status !== "closed";
                return (
                  <li
                    key={l.id}
                    className={`relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 px-4 py-3 sm:px-5 ${unlinkable ? "pr-20 sm:pr-24" : ""}`}
                  >
                    <CategoryIcon category={cat?.key} />
                    <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-baseline gap-x-2">
                          <Link href={`/o/${slug}/requests/${l.ticket.id}`} className={rowLink}>
                            {l.ticket.reference}
                          </Link>
                          {cat ? <span>{cat.label}</span> : null}
                        </p>
                        <p className="text-[13px] break-words text-muted-foreground">
                          {placeOf(l)}
                        </p>
                      </div>
                      <div className="shrink-0">
                        <TicketStatusBadge status={l.ticket.status} />
                      </div>
                    </div>
                    {unlinkable ? (
                      <UnlinkForm {...base} ticketId={l.ticket.id} reference={l.ticket.reference} />
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {history.length > 0 ? (
              <div className="border-t border-line bg-muted px-4 py-3 text-[13px] sm:px-5">
                <p className="font-medium">{m.incidents.unlinkedTitle}</p>
                <ul className="mt-1 flex flex-col gap-0.5 text-muted-foreground">
                  {history.map((l) => (
                    <li key={l.id} className="break-words">
                      <span className="font-medium text-foreground">{l.ticket.reference}</span>:{" "}
                      {l.unlink_reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Section>

          <Section title={m.incidents.activity}>
            <ol aria-label={m.incidents.activity} className="flex flex-col">
              {(events.data ?? []).map((e) => {
                const d = (e.data ?? {}) as Record<string, unknown>;
                const detail = [d.body, d.note, d.reason, d.reference, d.name, d.title]
                  .filter((v): v is string => typeof v === "string")
                  .join(" · ");
                return (
                  <li
                    key={e.id}
                    className="relative pb-5 pl-7 leading-5 before:absolute before:top-5 before:bottom-0 before:left-2 before:w-px before:bg-line last:pb-0 last:before:hidden"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute top-0.5 left-0 size-4 rounded-full border-4 border-surface bg-tonal-strong"
                    />
                    <span className="font-semibold">
                      {m.incidents.events[e.event_type] ?? e.event_type}
                    </span>
                    {typeof d.recipients === "number"
                      ? ` (${m.incidents.reportCount(d.recipients)})`
                      : ""}
                    {typeof d.acknowledged_count === "number" && typeof d.skipped_count === "number"
                      ? ` (${m.incidents.ackSummary(d.acknowledged_count, d.skipped_count)})`
                      : ""}
                    {detail ? (
                      <p className="mt-1 break-words whitespace-pre-wrap">{detail}</p>
                    ) : null}
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
                      <time dateTime={e.created_at} title={formatWhen(e.created_at, tz)}>
                        {formatWhen(e.created_at, tz)}
                      </time>
                    </p>
                  </li>
                );
              })}
            </ol>
          </Section>
        </div>

        {/* Rail, bottom: less frequent coordination. */}
        {manage ? (
          <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-3 lg:gap-5">
            {inc.status !== "closed" ? (
              <Section title={m.incidents.linkTitle}>
                <LinkForm {...base} />
              </Section>
            ) : null}
            <Section title={m.incidents.noteTitle}>
              <NoteForm {...base} />
            </Section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
