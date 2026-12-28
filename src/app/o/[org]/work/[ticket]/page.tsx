import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { Notice, PageHeader, Section } from "@/components/ui/layout";
import { CategoryIcon } from "@/components/ui/visuals";
import { NoteForm, ProposeForm, ResolveForm, StartWorkForm } from "@/features/operations/forms";
import { noticeText } from "@/features/operations/notices";
import { getTicket, isActiveAssignee } from "@/features/operations/queries";
import {
  AudienceBlock,
  formatWhen,
  PriorityBadge,
  TicketStatusBadge,
  Timeline,
} from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { endSessionIfRejected, getWorkspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.work.title };

/** The category key for a label (read-only; organisation members can read categories). */
async function categoryKey(organizationId: string, label: string): Promise<string | undefined> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("issue_categories")
    .select("key")
    .eq("organization_id", organizationId)
    .eq("label", label)
    .limit(1);
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "work.category").message);
  return data?.[0]?.key;
}

/**
 * Technician job view (GEN-008 §12). Readable for tickets the person is or was assigned to
 * (RLS + gated header function). Actions only while they are the ACTIVE assignee; the
 * database re-checks. No reporter contact, no tenant, no assignment or publishing controls.
 * Phone-first (GEN-013 revision): the next step and its one primary action come first, then
 * the reported problem with its photos, then the details, notes and activity.
 */
export default async function WorkTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; ticket: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org, ticket: ticketParam } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "work.view")) return <AccessDenied />;
  const ticket = await getTicket(workspace, ticketParam);
  const notice = noticeText((await searchParams).notice);
  const [active, catKey] = await Promise.all([
    isActiveAssignee(workspace, ticket.id),
    categoryKey(workspace.organization.id, ticket.header.categoryLabel),
  ]);
  const base = `/o/${workspace.organization.slug}`;
  const formBase = {
    org: workspace.organization.slug,
    ticketId: ticket.id,
    from: "work" as const,
  };
  const s = ticket.status;
  const canStart = active && (s === "assigned" || s === "reopened");
  const canResolve = active && (s === "assigned" || s === "in_progress");

  const nextText = !active
    ? s === "resolved"
      ? m.work.nextWaiting
      : s === "closed" || s === "cancelled"
        ? m.work.nextFinished
        : m.work.nextNotActive
    : canStart
      ? m.work.nextStart
      : canResolve
        ? m.work.nextResolve
        : s === "resolved"
          ? m.work.nextWaiting
          : m.work.nextFinished;

  const place = [ticket.header.buildingName, ticket.header.floorLabel, ticket.header.spaceName]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader
        title={`${ticket.reference} · ${ticket.header.categoryLabel}`}
        backLink={
          <Link
            href={`${base}/work`}
            className="inline-flex min-h-6 items-center text-link underline underline-offset-4 pointer-coarse:min-h-11"
          >
            {m.ticket.backToWork}
          </Link>
        }
        meta={
          <>
            <TicketStatusBadge status={s} />
            <PriorityBadge priority={ticket.priority} />
          </>
        }
      />
      {notice ? <Notice tone="success" title={notice} /> : null}

      {/* Next step: what to do now, in full-size text, with the one primary action. */}
      <Section title={m.work.nextStep}>
        <p className="flex items-start gap-2 text-[15px] leading-6">
          <Icon name="flag" className="mt-1 size-4 shrink-0 text-muted-foreground" />
          <span>{nextText}</span>
        </p>
        {canStart ? (
          <div className="mt-3 [&_button]:w-full sm:[&_button]:w-auto">
            <StartWorkForm {...formBase} />
          </div>
        ) : canResolve ? (
          <div className="mt-3">
            <ResolveForm {...formBase} primary />
            <p className="mt-2 text-[13px] leading-5 text-muted-foreground">
              {m.ticket.resolutionNotClosure}
            </p>
          </div>
        ) : null}
      </Section>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:gap-5">
        <Section title={m.ticket.description} className="lg:col-start-1">
          <div className="flex items-start gap-3">
            <CategoryIcon category={catKey} />
            <div className="min-w-0">
              <p className="font-semibold">{ticket.header.categoryLabel}</p>
              <p className="mt-0.5 flex items-start gap-1.5 text-[15px] leading-6 font-medium">
                <Icon name="pin" className="mt-1 size-4 shrink-0 text-muted-foreground" />
                <span className="break-words">
                  <span className="sr-only">{m.ticket.locationLabel}: </span>
                  {place}
                </span>
              </p>
            </div>
          </div>
          <p className="mt-3 text-[17px] leading-7 break-words whitespace-pre-wrap">
            {ticket.description}
          </p>
          <p className="mt-2 text-[13px] leading-5 text-muted-foreground">
            {m.ticket.reported}{" "}
            <time
              dateTime={ticket.createdAt}
              title={formatWhen(ticket.createdAt, ticket.header.timezone)}
            >
              {formatWhen(ticket.createdAt, ticket.header.timezone)}
            </time>
          </p>
          <div className="mt-4 border-t border-line pt-3">
            <h3 className="text-sm font-semibold">{m.ticket.photos}</h3>
            {ticket.attachments.length === 0 ? (
              <p className="mt-1 text-[13px] text-muted-foreground">{m.ticket.noPhotos}</p>
            ) : (
              <>
                <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
                  {m.work.photosHelp}
                </p>
                <ul className="mt-2.5 flex flex-wrap gap-2">
                  {ticket.attachments.map((a, i) => (
                    <li key={a.id}>
                      <a
                        href={`${base}/attachments/${a.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="block overflow-hidden rounded-lg bg-muted shadow-card outline-none transition-colors duration-150 ease-out hover:bg-muted-strong focus-visible:ring-[3px] focus-visible:ring-ring"
                      >
                        {/* Staff-only, per-request authorised photo route; no image optimiser. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`${base}/attachments/${a.id}`}
                          alt={`${m.ticket.photo} ${i + 1}`}
                          loading="lazy"
                          decoding="async"
                          className="size-24 object-cover sm:size-28"
                        />
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <p className="mt-4 flex items-start gap-1.5 border-t border-line pt-3 text-[13px] leading-5 text-muted-foreground">
            <Icon name="lock" className="mt-0.5 size-4 shrink-0" />
            {m.ticket.contactRestricted}
          </p>
        </Section>

        <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:gap-5">
          {canStart && canResolve ? (
            <Section title={m.ticket.resolveTitle} description={m.ticket.resolutionNotClosure}>
              <ResolveForm {...formBase} />
            </Section>
          ) : null}
          {active ? (
            // Two separate forms and actions: a staff-only note, and a suggestion that building
            // management reviews before anything reaches the occupant (no direct publishing).
            <Section title={m.ticket.communicationTitle} description={m.work.communicationHint}>
              <div className="flex flex-col gap-3">
                <AudienceBlock
                  id="compose-note"
                  title={m.ticket.noteTitle}
                  audience={m.ticket.audienceInternal}
                  tone="internal"
                  toggle={m.ticket.noteTitle}
                >
                  <NoteForm {...formBase} />
                </AudienceBlock>
                <AudienceBlock
                  id="compose-suggestion"
                  title={m.ticket.proposeTitle}
                  audience={m.ticket.audienceSuggestion}
                  tone="suggestion"
                  toggle={m.ticket.proposeTitle}
                >
                  <ProposeForm {...formBase} />
                </AudienceBlock>
              </div>
            </Section>
          ) : null}
        </div>

        <Section
          title={m.ticket.timeline}
          description={m.ticket.timelineHelp}
          className="lg:col-start-1 lg:row-start-2"
        >
          <Timeline
            ticket={ticket}
            viewerUserId={workspace.user.id}
            canRetract={false}
            org={workspace.organization.slug}
          />
        </Section>
      </div>
    </div>
  );
}
