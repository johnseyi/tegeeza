import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import {
  Avatar,
  MoreActions,
  Notice,
  PageHeader,
  Section,
  SubSection,
} from "@/components/ui/layout";
import { CategoryIcon } from "@/components/ui/visuals";
import {
  AcknowledgeForm,
  AssignForm,
  CancelForm,
  CloseReviewedForm,
  CoordinationForm,
  DeclineReopenForm,
  NoteForm,
  OnBehalfStartForm,
  PriorityForm,
  PublishForm,
  RejectResolutionForm,
  ReopenForm,
  ResolveForm,
  RevokeTrackingForm,
  StartWorkForm,
} from "@/features/operations/forms";
import {
  eligiblePersonnel,
  getReporterContact,
  getTicket,
  reopenRequests,
  ticketNotifications,
} from "@/features/operations/queries";
import {
  AudienceBlock,
  formatWhen,
  PriorityBadge,
  TicketStatusBadge,
  Timeline,
} from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { getWorkspace } from "@/features/workspace/queries";
import { createClient } from "@/lib/supabase/server";
import { noticeText } from "@/features/operations/notices";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.ticket.summary };

const OPEN = ["reported", "acknowledged", "assigned", "in_progress", "reopened"];

/**
 * Manager ticket workspace (GEN-008 §7–§13). Only transitions valid for the current status are
 * offered, each as an explicit action; there is no free status dropdown. The database
 * re-checks state, permission, building scope and assignment on every action.
 */
export default async function TicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; ticket: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org, ticket: ticketParam } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "reports.view")) return <AccessDenied />;
  const ticket = await getTicket(workspace, ticketParam);
  const notice = noticeText((await searchParams).notice);
  const base = `/o/${workspace.organization.slug}`;
  const formBase = {
    org: workspace.organization.slug,
    ticketId: ticket.id,
    from: "requests" as const,
  };
  const manage = can(workspace.role, "requests.manage");

  const supabase = await createClient();
  const [contact, eligible, allPersonnel, requests, notifications] = await Promise.all([
    ticket.hasContact ? getReporterContact(ticket.id) : Promise.resolve(null),
    manage ? eligiblePersonnel(workspace, ticket.buildingId) : Promise.resolve([]),
    supabase
      .from("maintenance_personnel")
      .select("id, display_name, kind, membership_id, email")
      .eq("organization_id", workspace.organization.id),
    reopenRequests(ticket.id),
    ticketNotifications(ticket.id),
  ]);
  const pendingRequest = requests.find((r) => r.status === "pending");
  const { data: incidentLink } = await supabase
    .from("incident_tickets")
    .select("incident:incidents!incident_tickets_incident_same_org(id, title)")
    .eq("organization_id", workspace.organization.id)
    .eq("ticket_id", ticket.id)
    .is("unlinked_at", null)
    .maybeSingle();
  const personnelNames = Object.fromEntries(
    (allPersonnel.data ?? []).map((p) => [p.id, p.display_name]),
  );
  const assignee = (allPersonnel.data ?? []).find(
    (p) => p.id === ticket.header.assigneePersonnelId,
  );
  // FIELD-001: a manager coordinates and records work for anyone without an account, internal
  // or external alike (the relationship no longer decides this).
  const assigneeNoAccount = assignee ? assignee.membership_id === null : false;
  const { data: activeAssignment } = manage
    ? await supabase
        .from("ticket_assignments")
        .select("id")
        .eq("organization_id", workspace.organization.id)
        .eq("ticket_id", ticket.id)
        .is("ended_at", null)
        .maybeSingle()
    : { data: null };
  const onBehalf =
    manage && assigneeNoAccount && activeAssignment && ticket.header.assigneeName
      ? { assignmentId: activeAssignment.id, name: ticket.header.assigneeName }
      : undefined;

  const s = ticket.status;
  const isOpen = OPEN.includes(s);
  const published = new Set(
    ticket.events
      .filter(
        (e) => e.type === "ticket.public_update_published" && e.data.proposal_event_id != null,
      )
      .map((e) => Number(e.data.proposal_event_id)),
  );
  const proposals = ticket.events.filter(
    (e) => e.type === "ticket.public_update_proposed" && !e.retracted && !published.has(e.id),
  );
  const tz = ticket.header.timezone;

  const assignPeople = eligible.map((p) => ({
    id: p.id,
    name: p.name,
    // Only facts that inform the choice: an internal account holder (the usual case) shows just
    // the name, as before; external people show their company (or "External"); anyone who
    // doesn't sign in is marked so the manager knows they will coordinate the work.
    detail: [
      p.kind === "contractor" ? (p.company ?? m.personnel.external) : null,
      p.hasAccount ? null : m.personnel.noAccount,
    ]
      .filter(Boolean)
      .join(" · "),
  }));
  const assignHeading = ticket.header.assigneePersonnelId
    ? m.ticket.reassignTitle
    : m.ticket.assignTitle;
  // Assigning is the next step once acknowledged; otherwise it lives in the Assignment card.
  const assignIsNextStep = s === "acknowledged";

  // Lifecycle actions for the current status, in order; the first is the next step. The
  // primary logic is unchanged: Acknowledge, then Assign, then Resolve.
  const steps: { key: string; node: ReactNode }[] = [];
  if (s === "reported") steps.push({ key: "ack", node: <AcknowledgeForm {...formBase} /> });
  if (assignIsNextStep)
    steps.push({
      key: "assign",
      node: (
        <SubSection title={assignHeading}>
          <AssignForm
            {...formBase}
            primary
            currentId={ticket.header.assigneePersonnelId}
            people={assignPeople}
          />
        </SubSection>
      ),
    });
  if ((s === "assigned" || s === "reopened") && assigneeNoAccount)
    steps.push({
      key: "start",
      node: onBehalf ? (
        <OnBehalfStartForm {...formBase} label={m.ticket.startForContractor} onBehalf={onBehalf} />
      ) : (
        <StartWorkForm {...formBase} label={m.ticket.startForContractor} />
      ),
    });
  if (s === "assigned" || s === "in_progress")
    steps.push({
      key: "resolve",
      node: (
        <SubSection title={m.ticket.resolveTitle}>
          <ResolveForm
            {...formBase}
            primary={s === "in_progress" && assigneeNoAccount}
            onBehalf={onBehalf}
          />
          <p className="mt-2 text-[13px] text-muted-foreground">{m.ticket.resolutionNotClosure}</p>
        </SubSection>
      ),
    });
  if (s === "resolved") {
    steps.push({
      key: "close",
      node: (
        <SubSection title={m.ticket.closeTitle} description={m.ticket.closeHint}>
          <CloseReviewedForm {...formBase} />
        </SubSection>
      ),
    });
    steps.push({
      key: "reject",
      node: (
        <SubSection title={m.ticket.rejectTitle}>
          <RejectResolutionForm {...formBase} />
        </SubSection>
      ),
    });
  }
  if (s === "closed" && pendingRequest)
    steps.push({
      key: "reopen-request",
      node: (
        <SubSection title={m.ticket.reopenRequests}>
          <p className="mb-3 text-sm break-words whitespace-pre-wrap">{pendingRequest.reason}</p>
          <ReopenForm {...formBase} requestId={pendingRequest.id} />
          <div className="mt-4">
            <DeclineReopenForm {...formBase} requestId={pendingRequest.id} />
          </div>
        </SubSection>
      ),
    });
  if (s === "closed" && !pendingRequest)
    steps.push({
      key: "reopen",
      node: (
        <SubSection title={m.ticket.reopenTitle}>
          <ReopenForm {...formBase} />
        </SubSection>
      ),
    });
  const [nextStep, ...laterSteps] = steps;
  const statusLine =
    s === "closed" && pendingRequest
      ? m.ticket.statusNextReopenRequest
      : (m.ticket.statusNext[s] ?? null);
  const place = [ticket.header.buildingName, ticket.header.floorLabel, ticket.header.spaceName]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader
        title={`${ticket.reference} · ${ticket.header.categoryLabel}`}
        backLink={
          <Link
            href={`${base}/requests`}
            className="inline-flex min-h-6 items-center text-link pointer-coarse:min-h-11"
          >
            {m.ticket.backToRequests}
          </Link>
        }
        meta={
          <>
            <TicketStatusBadge status={s} />
            <PriorityBadge priority={ticket.priority} />
          </>
        }
        description={
          statusLine ? (
            <p className="flex items-start gap-1.5 text-[15px] leading-6 text-foreground">
              <Icon name="flag" className="mt-1 size-4 shrink-0 text-muted-foreground" />
              <span>{statusLine}</span>
            </p>
          ) : undefined
        }
      />
      {incidentLink?.incident ? (
        <p className="flex flex-wrap items-center gap-1.5 text-sm">
          <Icon name="incidents" className="size-4 text-muted-foreground" />
          {m.incidents.partOf}{" "}
          <Link
            href={`${base}/incidents/${incidentLink.incident.id}`}
            className="font-medium text-link underline underline-offset-4"
          >
            {incidentLink.incident.title}
          </Link>
        </p>
      ) : null}
      {notice ? <Notice tone="success" title={notice} /> : null}

      {/*
        DOM order is the phone order: the problem, then the actions rail (next step first), then
        communication and history. On laptops the rail sits on the right beside both.
      */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:gap-5">
        <Section title={m.ticket.summary} className="lg:col-start-1 lg:row-start-1">
          <div className="flex items-start gap-3">
            <CategoryIcon category={ticket.categoryKey} size="lg" />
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
          <h3 className="mt-4 text-[13px] font-medium text-muted-foreground">
            {m.ticket.description}
          </h3>
          <p className="mt-1 text-[17px] leading-7 break-words whitespace-pre-wrap">
            {ticket.description}
          </p>
          <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3 border-t border-line pt-3">
            <div>
              <dt className="text-[13px] text-muted-foreground">{m.ticket.reported}</dt>
              <dd>
                <time dateTime={ticket.createdAt} title={formatWhen(ticket.createdAt, tz)}>
                  {formatWhen(ticket.createdAt, tz)}
                </time>
              </dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">{m.ticket.assignee}</dt>
              <dd className="flex items-center gap-2">
                {ticket.header.assigneeName ? (
                  <>
                    <Avatar name={ticket.header.assigneeName} size="sm" />
                    {ticket.header.assigneeName}
                  </>
                ) : (
                  m.ticket.unassigned
                )}
              </dd>
            </div>
          </dl>
          <div className="mt-4 border-t border-line pt-3">
            <h3 className="text-sm font-semibold">{m.ticket.photos}</h3>
            {ticket.attachments.length === 0 ? (
              <p className="mt-1 flex items-center gap-2 text-[13px] text-muted-foreground">
                <Icon name="image" className="size-4" />
                {m.ticket.noPhotos}
              </p>
            ) : (
              <ul className="mt-2.5 grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
                {ticket.attachments.map((a, i) => (
                  <li key={a.id}>
                    <a
                      href={`${base}/attachments/${a.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="group block overflow-hidden rounded-lg bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {/* A staff-only, per-request authorised route: next/image can't proxy it. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`${base}/attachments/${a.id}`}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="aspect-square w-full object-cover"
                      />
                      <span className="flex min-h-10 items-center gap-1.5 px-2.5 text-[13px] font-medium group-hover:underline">
                        <Icon name="image" className="size-4 text-muted-foreground" />
                        {m.ticket.photo} {i + 1}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Section>

        <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:gap-5">
          {manage ? (
            <Section title={m.ticket.actions}>
              {nextStep ? (
                <div className="flex flex-col">
                  <div className="rounded-lg bg-muted p-3">
                    <p className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold">
                      <Icon name="flag" className="size-4 text-muted-foreground" />
                      {m.ticket.nextStep}
                    </p>
                    {nextStep.node}
                  </div>
                  {laterSteps.map((step) => (
                    <div key={step.key} className="mt-4 border-t border-line pt-4">
                      {step.node}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground">
                  {s === "cancelled" ? m.ticket.noActions : m.ticket.nextStepWaiting}
                </p>
              )}
            </Section>
          ) : null}

          {manage && proposals.length > 0 ? (
            <Section title={m.ticket.publishProposal}>
              <div className="flex flex-col gap-6">
                {proposals.map((p) => (
                  <PublishForm
                    key={p.id}
                    {...formBase}
                    proposalId={p.id}
                    defaultValue={typeof p.data.body === "string" ? p.data.body : ""}
                  />
                ))}
              </div>
            </Section>
          ) : null}

          <Section title={m.ticket.assignmentTitle}>
            <div className="flex flex-col divide-y divide-line">
              <div className="pb-3">
                <p className="text-[13px] text-muted-foreground">{m.ticket.currentAssignee}</p>
                <p className="mt-1 flex items-center gap-2 font-medium">
                  {ticket.header.assigneeName ? (
                    <>
                      <Avatar name={ticket.header.assigneeName} />
                      {ticket.header.assigneeName}
                    </>
                  ) : (
                    <>
                      <span
                        aria-hidden="true"
                        className="inline-flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground"
                      >
                        <Icon name="user" className="size-4" />
                      </span>
                      <span className="font-normal text-muted-foreground">
                        {m.ticket.unassigned}
                      </span>
                    </>
                  )}
                </p>
                {manage && isOpen && !assignIsNextStep ? (
                  <div className="mt-3">
                    <AssignForm
                      {...formBase}
                      primary={false}
                      currentId={ticket.header.assigneePersonnelId}
                      people={assignPeople}
                    />
                  </div>
                ) : null}
              </div>
              {assignee && assignee.membership_id === null && !assignee.email ? (
                <p className="py-3 text-[13px] text-muted-foreground">
                  {m.ticket.noNotification(assignee.display_name)}
                </p>
              ) : null}
              {manage && activeAssignment && (s === "assigned" || s === "in_progress") ? (
                <div className="py-3">
                  <SubSection title={m.ticket.coordinationTitle}>
                    <CoordinationForm {...formBase} assignmentId={activeAssignment.id} />
                  </SubSection>
                </div>
              ) : null}
              {manage && isOpen ? (
                <div className="pt-3">
                  <PriorityForm {...formBase} current={ticket.priority} />
                </div>
              ) : null}
            </div>
          </Section>

          <Section
            title={m.ticket.contact}
            description={ticket.hasContact ? m.ticket.contactNotice : undefined}
          >
            {contact &&
            (contact.reporter_name || contact.reporter_email || contact.reporter_phone) ? (
              <dl className="flex flex-col gap-2.5">
                {contact.reporter_name ? (
                  <div>
                    <dt className="sr-only">{m.ticket.contactName}</dt>
                    <dd className="flex items-start gap-2">
                      <Icon name="user" className="mt-1 size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 break-words">{contact.reporter_name}</span>
                    </dd>
                  </div>
                ) : null}
                {contact.reporter_email ? (
                  <div>
                    <dt className="sr-only">{m.ticket.contactEmail}</dt>
                    <dd className="flex items-start gap-2">
                      <Icon name="email" className="mt-1 size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 break-words">{contact.reporter_email}</span>
                    </dd>
                  </div>
                ) : null}
                {contact.reporter_phone ? (
                  <div>
                    <dt className="sr-only">{m.ticket.contactPhone}</dt>
                    <dd className="flex items-start gap-2">
                      <Icon name="phone" className="mt-1 size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 break-words">{contact.reporter_phone}</span>
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : (
              <p className="text-muted-foreground">{m.ticket.contactNone}</p>
            )}
          </Section>

          {manage && s !== "cancelled" ? (
            <MoreActions title={m.ticket.moreActions}>
              {isOpen ? (
                <SubSection title={m.ticket.cancelTitle}>
                  <CancelForm {...formBase} />
                </SubSection>
              ) : null}
              <SubSection title={m.ticket.revokeTitle} description={m.ticket.revokeHint}>
                <RevokeTrackingForm {...formBase} />
              </SubSection>
            </MoreActions>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-2 lg:gap-5">
          {/*
            Two separate composers in one card, never one shared field: each has its own form,
            textarea and server action, so switching never carries text across audiences. The
            internal note comes first (the safe default); the public one is plainly marked.
            Both start collapsed behind their action (GEN-013C); collapsing never clears a draft.
          */}
          <Section title={m.ticket.communicationTitle} description={m.ticket.communicationHint}>
            <div className="@container">
              <div className="grid items-start gap-3 @2xl:grid-cols-2">
                <AudienceBlock
                  id="compose-note"
                  title={m.ticket.noteTitle}
                  audience={m.ticket.audienceInternal}
                  tone="internal"
                  toggle={m.ticket.noteTitle}
                >
                  <NoteForm {...formBase} />
                </AudienceBlock>
                {manage ? (
                  <AudienceBlock
                    id="compose-public"
                    title={m.ticket.publishTitle}
                    audience={m.ticket.audiencePublic}
                    tone="public"
                    toggle={m.ticket.publishToggle}
                  >
                    <PublishForm {...formBase} />
                  </AudienceBlock>
                ) : null}
              </div>
            </div>
          </Section>

          <Section title={m.ticket.timeline} description={m.ticket.timelineHelp}>
            <Timeline
              ticket={ticket}
              viewerUserId={workspace.user.id}
              canRetract={manage}
              org={workspace.organization.slug}
              personnelNames={personnelNames}
            />
          </Section>

          <div className="overflow-hidden rounded-xl bg-surface shadow-card">
            <section aria-labelledby="record-closure" className="px-4 py-4 sm:px-5">
              <h2 id="record-closure" className="text-[15px] leading-6 font-semibold">
                {m.ticket.closure}
              </h2>
              <dl className="mt-2 flex flex-wrap gap-x-8 gap-y-2">
                <div>
                  <dt className="text-[13px] text-muted-foreground">{m.ticket.closure}</dt>
                  <dd>
                    {ticket.closure
                      ? (m.ticket.closedHow[ticket.closure.type] ?? ticket.closure.type)
                      : m.ticket.notClosed}
                  </dd>
                </div>
                {ticket.closure ? (
                  <div>
                    <dt className="text-[13px] text-muted-foreground">{m.ticket.closedAt}</dt>
                    <dd>
                      <time dateTime={ticket.closure.at} title={formatWhen(ticket.closure.at, tz)}>
                        {formatWhen(ticket.closure.at, tz)}
                      </time>
                    </dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-[13px] text-muted-foreground">{m.ticket.reopenCount}</dt>
                  <dd>{ticket.reopenCount}</dd>
                </div>
              </dl>
              {requests.length > 0 ? (
                <div className="mt-4">
                  <h3 className="text-sm font-semibold">{m.ticket.reopenRequests}</h3>
                  <ul className="mt-2 flex flex-col gap-2">
                    {requests.map((r) => (
                      <li key={r.id} className="rounded-lg bg-muted px-4 py-3">
                        <p className="text-[13px] font-medium">
                          {m.ticket.requestedBy[r.requested_by_kind] ?? r.requested_by_kind} ·{" "}
                          <time dateTime={r.created_at} title={formatWhen(r.created_at, tz)}>
                            {formatWhen(r.created_at, tz)}
                          </time>
                        </p>
                        <p className="mt-1 break-words whitespace-pre-wrap">{r.reason}</p>
                        <p className="mt-1 text-[13px] text-muted-foreground">
                          {m.ticket.requestStatus[r.status] ?? r.status}
                          {r.decision_reason ? `: ${r.decision_reason}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>

            {manage ? (
              <details className="group border-t border-line">
                <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5">
                  <span>
                    <span className="text-[15px] font-semibold">{m.ticket.notificationsTitle}</span>
                    <span className="ml-2 text-[13px] text-muted-foreground">
                      {notifications.length === 0
                        ? m.ticket.notificationsNone
                        : m.ticket.notificationsCount(notifications.length)}
                    </span>
                  </span>
                  <Icon
                    name="chevronDown"
                    className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out group-open:rotate-180"
                  />
                </summary>
                <div className="border-t border-line px-4 pt-3 pb-4 sm:px-5">
                  <p className="text-[13px] leading-5 text-muted-foreground">
                    {m.ticket.notificationsHint}
                  </p>
                  {notifications.length > 0 ? (
                    <ul className="mt-2 divide-y divide-line">
                      {notifications.map((n, i) => (
                        <li
                          key={`${n.event_type}-${n.recipient_kind}-${i}`}
                          className="flex flex-wrap items-center justify-between gap-x-3 py-2"
                        >
                          <span>
                            {m.ticket.notificationType[n.event_type] ?? n.event_type} →{" "}
                            {m.ticket.recipientKind[n.recipient_kind] ?? n.recipient_kind}
                          </span>
                          <span className="font-medium">
                            {m.ticket.notificationStatus[n.status] ?? n.status}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </details>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
