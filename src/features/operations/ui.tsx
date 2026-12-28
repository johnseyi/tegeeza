import Link from "next/link";
import type { ReactNode } from "react";

import { Icon } from "@/components/icons";
import type { TicketDetail, TimelineEvent } from "@/features/operations/queries";
import { ComposerDisclosure, RetractForm } from "@/features/operations/forms";
import { cn } from "@/lib/utils";
import { m } from "@/messages/en";

/** Status as text plus a shape (never colour alone, WCAG 1.4.1). */
export function TicketStatusBadge({ status }: { status: string }) {
  const symbol =
    status === "resolved" || status === "closed"
      ? "✓"
      : status === "cancelled"
        ? "✕"
        : status === "in_progress"
          ? "◐"
          : status === "reported"
            ? "●"
            : "○";
  const tone =
    status === "resolved" || status === "closed"
      ? "bg-positive text-positive-foreground"
      : status === "in_progress" || status === "reopened"
        ? "bg-warning text-warning-foreground"
        : status === "reported"
          ? "bg-info text-info-foreground"
          : "bg-neutral text-neutral-foreground";
  return (
    <span
      className={cn(
        "inline-flex min-h-6 items-center gap-1.5 rounded-full px-2.5 text-xs leading-4 font-semibold whitespace-nowrap",
        tone,
      )}
    >
      <span aria-hidden="true">{symbol}</span>
      {m.statuses[status] ?? status}
    </span>
  );
}

/** Incident status (open, in progress, resolved, closed) as text plus a shape. */
export function IncidentStatusBadge({ status }: { status: string }) {
  const done = status === "resolved" || status === "closed";
  return (
    <span
      className={cn(
        "inline-flex min-h-6 items-center gap-1.5 rounded-full px-2.5 text-xs leading-4 font-semibold whitespace-nowrap",
        status === "open" && "bg-info text-info-foreground",
        status === "in_progress" && "bg-warning text-warning-foreground",
        done && "bg-positive text-positive-foreground",
      )}
    >
      <span aria-hidden="true">
        {status === "open" ? "●" : status === "in_progress" ? "◐" : "✓"}
      </span>
      {m.incidents.status[status] ?? status}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: string }) {
  const symbol =
    priority === "urgent" ? "▲▲" : priority === "high" ? "▲" : priority === "low" ? "▽" : "–";
  return (
    <span
      className={cn(
        "inline-flex min-h-6 items-center gap-1.5 rounded-full px-2.5 text-xs leading-4 font-semibold whitespace-nowrap",
        priority === "urgent"
          ? "bg-critical text-critical-foreground"
          : priority === "high"
            ? "bg-warning text-warning-foreground"
            : "bg-neutral text-neutral-foreground",
      )}
    >
      <span aria-hidden="true">{symbol}</span>
      <span className="sr-only">{m.ticket.priority}: </span>
      {m.priorities[priority] ?? priority}
    </span>
  );
}

export function formatWhen(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(iso));
}

/** A short relative age ("2 h", "3 d") for list rows; the full date goes in the title. */
export function shortAge(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return m.requests.ageNow;
  if (minutes < 60) return m.requests.ageMinutes(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return m.requests.ageHours(hours);
  const days = Math.floor(hours / 24);
  if (days < 14) return m.requests.ageDays(days);
  return m.requests.ageWeeks(Math.floor(days / 7));
}

/**
 * Index-page views (Polaris tabs): plain links across the top of the list card, the current
 * one marked with aria-current and an underline bar. Works without JavaScript.
 */
export function ViewTabs({
  label,
  tabs,
}: {
  label: string;
  tabs: { href: string; label: string; current: boolean }[];
}) {
  return (
    <nav aria-label={label} className="border-b border-line">
      <ul className="-mb-px flex gap-1 overflow-x-auto px-2 sm:px-3">
        {tabs.map((t) => (
          <li key={t.href} className="shrink-0">
            <Link
              href={t.href}
              aria-current={t.current ? "page" : undefined}
              className={cn(
                "relative inline-flex min-h-11 items-center rounded-t-md px-3 text-[13px] font-medium whitespace-nowrap outline-none transition-colors duration-150 ease-out",
                "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                "after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full",
                t.current
                  ? "text-foreground after:bg-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function describe(e: TimelineEvent, personnelName: (id: unknown) => string | null): string | null {
  const d = e.data;
  switch (e.type) {
    case "ticket.status_changed":
      return `${m.statuses[String(d.from)] ?? String(d.from)} → ${m.statuses[String(d.to)] ?? String(d.to)}`;
    case "ticket.priority_changed":
      return `${m.priorities[String(d.from)] ?? String(d.from)} → ${m.priorities[String(d.to)] ?? String(d.to)}`;
    case "ticket.assignment_created":
      return typeof d.name === "string" ? d.name : personnelName(d.personnel_id);
    case "ticket.assignment_ended":
      return [
        personnelName(d.personnel_id),
        d.reason === "reassigned"
          ? "reassigned"
          : d.reason === "cancelled"
            ? "request cancelled"
            : null,
      ]
        .filter(Boolean)
        .join(" · ");
    case "ticket.cancelled":
      return [
        m.ticket.cancelReasons[String(d.reason)] ?? String(d.reason),
        typeof d.note === "string" ? d.note : null,
      ]
        .filter(Boolean)
        .join(" · ");
    case "ticket.event_retracted":
      return typeof d.reason === "string" ? d.reason : null;
    case "ticket.note_added":
    case "ticket.public_update_proposed":
    case "ticket.public_update_published":
      return typeof d.body === "string" ? d.body : null;
    case "ticket.resolved":
      return typeof d.note === "string" ? d.note : null;
    case "ticket.coordination_recorded": {
      // FIELD-001: what happened, for whom (name as recorded at the time), how, and any detail.
      const who = d.assignee as { name?: unknown } | undefined;
      const head = [
        m.ticket.coordinationKinds[String(d.kind)] ?? String(d.kind),
        d.action === "work_started" ? m.ticket.workStartedAction : null,
        typeof who?.name === "string" ? who.name : null,
        m.ticket.channels[String(d.channel)] ?? null,
      ]
        .filter(Boolean)
        .join(" · ");
      return typeof d.note === "string" ? `${head}\n${d.note}` : head;
    }
    case "ticket.closed":
      return m.ticket.closedHow[String(d.closure_type)] ?? null;
    case "ticket.closure_reason":
    case "ticket.resolution_rejected":
    case "ticket.reopen_requested":
    case "ticket.reopen_request_declined":
    case "ticket.reopened":
      return typeof d.reason === "string" ? d.reason : null;
    default:
      return null;
  }
}

/** FIELD-001: " for <name> (by phone)" when a manager recorded what the assignee reported. */
function onBehalfOf(e: TimelineEvent): string {
  const b = e.data.on_behalf as { name?: unknown; channel?: unknown } | undefined;
  if (!b || typeof b.name !== "string") return "";
  return ` ${m.ticket.recordedFor(b.name, m.ticket.channels[String(b.channel)] ?? String(b.channel))}`;
}

/**
 * Append-only activity timeline. Retracted entries stay visible (struck through, labelled) and
 * the retraction appears as its own entry; nothing is edited in place.
 */
export function Timeline({
  ticket,
  viewerUserId,
  canRetract,
  org,
  personnelNames,
}: {
  ticket: TicketDetail;
  viewerUserId: string;
  canRetract: boolean;
  org: string;
  personnelNames?: Record<string, string>;
}) {
  const nameOf = (id: unknown) => (typeof id === "string" && personnelNames?.[id]) || null;
  return (
    <ol className="flex flex-col" aria-label={m.ticket.timeline}>
      {[...ticket.events].reverse().map((e) => {
        const text = describe(e, nameOf);
        const actor =
          e.actorKind === "guest"
            ? m.ticket.system
            : e.actorUserId === viewerUserId
              ? "you"
              : (e.actorUserId && ticket.actorNames[e.actorUserId]) ||
                (e.actorKind === "tenant_rep" ? m.ticket.actorTenantRep : m.ticket.staffMember);
        const retractable =
          canRetract &&
          !e.retracted &&
          [
            "ticket.note_added",
            "ticket.public_update_published",
            "ticket.public_update_proposed",
          ].includes(e.type);
        const isPublic = e.visibility === "public";
        // Free text someone wrote (a note, an update, a resolution) reads as a quoted block.
        const written = [
          "ticket.note_added",
          "ticket.public_update_proposed",
          "ticket.public_update_published",
          "ticket.resolved",
        ].includes(e.type);
        return (
          <li
            key={e.id}
            className="relative pb-5 pl-7 leading-6 before:absolute before:top-6 before:bottom-0 before:left-2 before:w-px before:bg-line last:pb-0 last:before:hidden"
          >
            <span
              aria-hidden="true"
              className={cn(
                "absolute top-1 left-0 size-4 rounded-full border-4 border-surface",
                isPublic ? "bg-ring" : "bg-tonal-strong",
              )}
            />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold">{m.ticket.events[e.type] ?? e.type}</span>
              <span
                className={cn(
                  "inline-flex min-h-5 items-center gap-1 rounded-full px-2 text-xs leading-4 font-medium",
                  isPublic ? "bg-info text-info-foreground" : "bg-neutral text-neutral-foreground",
                )}
              >
                <Icon name={isPublic ? "eye" : "lock"} className="size-3.5" />
                {isPublic ? m.ticket.visibilityPublic : m.ticket.visibilityInternal}
              </span>
              {e.retracted ? (
                <span className="inline-flex min-h-5 items-center rounded-full bg-critical px-2 text-xs leading-4 font-medium text-critical-foreground">
                  <span aria-hidden="true">✕&nbsp;</span>
                  {m.ticket.retracted}
                </span>
              ) : null}
            </div>
            {text ? (
              <p
                className={cn(
                  "mt-1 whitespace-pre-wrap break-words",
                  written && "rounded-lg bg-muted px-3 py-2",
                  e.retracted && "line-through",
                )}
              >
                {text}
              </p>
            ) : null}
            <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
              <time dateTime={e.at} title={formatWhen(e.at, ticket.header.timezone)}>
                {formatWhen(e.at, ticket.header.timezone)}
              </time>{" "}
              · {m.ticket.by} {actor}
              {onBehalfOf(e)}
            </p>
            {retractable ? (
              <RetractForm org={org} ticketId={ticket.id} eventId={e.id} from="requests" />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * One audience-marked composer inside the Communication card. The band states who will read
 * what is written (word, icon and colour), and the region is named by both the title and the
 * audience. Each block holds its own separate form and server action; nothing is shared.
 */
export function AudienceBlock({
  id,
  title,
  audience,
  tone,
  toggle,
  children,
}: {
  id: string;
  /** The region's name (kept stable for assistive technology and tests). */
  title: string;
  audience: string;
  tone: "internal" | "public" | "suggestion";
  /**
   * Collapse the form behind a toggle with this visible name (GEN-013C). The form stays mounted
   * while collapsed, so a draft is never lost.
   */
  toggle?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`${id}-title ${id}-audience`}
      className="flex min-w-0 flex-col overflow-hidden rounded-lg bg-muted"
    >
      <p
        id={`${id}-audience`}
        className={cn(
          "flex min-h-9 items-center gap-2 px-3 py-1.5 text-[13px] leading-5 font-semibold",
          tone === "internal"
            ? "bg-neutral text-neutral-foreground"
            : "bg-info text-info-foreground",
        )}
      >
        <Icon
          name={tone === "internal" ? "lock" : tone === "public" ? "eye" : "users"}
          className="size-4 shrink-0"
        />
        {audience}
      </p>
      {toggle ? (
        <div className="px-1.5 py-1">
          {toggle === title ? null : (
            <span id={`${id}-title`} className="sr-only">
              {title}
            </span>
          )}
          <ComposerDisclosure
            id={id}
            label={toggle}
            {...(toggle === title ? { labelId: `${id}-title` } : {})}
            icon={<Icon name="chevronDown" className="size-4" />}
          >
            {children}
          </ComposerDisclosure>
        </div>
      ) : (
        <div className="px-3 pt-2.5 pb-3">
          <h3 id={`${id}-title`} className="text-[15px] leading-6 font-semibold">
            {title}
          </h3>
          <div className="mt-2">{children}</div>
        </div>
      )}
    </section>
  );
}
