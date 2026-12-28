import { GuestShell } from "@/components/guest-shell";
import type { TrackedTicket } from "@/lib/intake/service";
import { formatOccupantTime } from "@/lib/time/occupant-time";
import { cn } from "@/lib/utils";
import { m } from "@/messages/en";
import { textareaClass } from "@/components/ui/form";

export function TrackingServiceError() {
  return (
    <GuestShell>
      <h1 className="text-2xl font-semibold tracking-tight">{m.guest.serviceTitle}</h1>
      <p className="mt-3 text-muted-foreground">{m.guest.serviceBody}</p>
    </GuestShell>
  );
}

/**
 * Status band colour and symbol on the tracking page (meaning, never colour alone). "Resolved"
 * is not shown as done: it waits for the occupant's confirmation, so only "closed" is positive.
 */
function statusTone(status: string): string {
  if (status === "closed") return "bg-positive text-positive-foreground";
  if (status === "in_progress" || status === "reopened")
    return "bg-warning text-warning-foreground";
  if (status === "reported" || status === "resolved") return "bg-info text-info-foreground";
  return "bg-neutral text-neutral-foreground";
}
function statusSymbol(status: string): string {
  if (status === "closed") return "✓";
  if (status === "cancelled") return "✕";
  if (status === "in_progress" || status === "resolved") return "◐";
  return "●";
}

const STEPS = ["reported", "acknowledged", "assigned", "in_progress", "fixed"] as const;

/**
 * Where each status sits on the five steps. A reopened report is back with building management
 * before anyone is (re)assigned, so it sits on the second step and every later step is shown as
 * not yet done, even if it was reached before. Resolved is the last step but not done until the
 * report is closed. Unknown statuses fall back to the first step.
 */
const POSITION: Record<string, number> = {
  reported: 0,
  acknowledged: 1,
  reopened: 1,
  assigned: 2,
  in_progress: 3,
  resolved: 4,
  closed: 4,
};

/**
 * Where the report is on its way to being fixed, as five words (never colour alone; no
 * percentages or dates): completed steps carry a check and "done", the current one is marked
 * with aria-current="step". The step words are short forms of the status band's words.
 */
function StatusStepper({ status, closureType }: { status: string; closureType: string | null }) {
  const index = POSITION[status] ?? 0;
  const finished = status === "closed";
  const currentLabel =
    status === "closed"
      ? closureType === "tenant_confirmed"
        ? m.tracking.steps.confirmed
        : m.tracking.steps.closed
      : status === "reopened"
        ? m.tracking.steps.reopened
        : status === "resolved"
          ? m.tracking.steps.resolved
          : undefined;
  return (
    <div className="border-t border-line px-3 pt-4 pb-5 sm:px-5">
      <h2 id="progress" className="sr-only">
        {m.tracking.progress}
      </h2>
      <ol aria-labelledby="progress" className="grid grid-cols-5">
        {STEPS.map((step, i) => {
          const current = i === index;
          const done = i < index || (current && finished);
          const waiting = current && status === "resolved";
          const label = (current && currentLabel) || m.tracking.steps[step];
          return (
            <li
              key={step}
              aria-current={current ? "step" : undefined}
              className={cn(
                "relative flex flex-col items-center gap-1.5 px-0.5 text-center",
                i > 0 &&
                  "before:absolute before:top-3 before:right-1/2 before:-left-1/2 before:h-0.5",
                i > 0 && (i <= index ? "before:bg-positive-foreground" : "before:bg-line"),
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "relative z-10 flex size-6 items-center justify-center rounded-full text-xs leading-none font-bold",
                  done && "bg-positive-foreground text-surface",
                  current && !done && "bg-primary text-primary-foreground ring-4 ring-tonal",
                  !current &&
                    !done &&
                    "border-2 border-field-border bg-surface text-muted-foreground",
                )}
              >
                {done ? "✓" : status === "reopened" && current ? "↺" : i + 1}
              </span>
              <span
                className={cn(
                  "text-[13px] leading-4 break-words",
                  current ? "font-semibold text-foreground" : "text-muted-foreground",
                  done && !current && "text-foreground",
                )}
              >
                {label}
                {done ? <span className="sr-only"> ({m.tracking.stepDone})</span> : null}
                {waiting ? <span className="sr-only"> ({m.tracking.stepWaiting})</span> : null}
                {!done && !current ? (
                  <span className="sr-only"> ({m.tracking.stepUpcoming})</span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Read-only public projection from intake.track: reference, location label, category, status,
 * public status changes and PUBLISHED updates (retracted ones removed). Never internal notes,
 * proposals, assignees, contact details, tenants or other tickets.
 */
const field = textareaClass;

/** Only the "done-*" answers are confirmations; every other notice is a problem to act on. */
function noticeSucceeded(notice: string): boolean {
  return Object.entries(m.tracking.notices).some(([k, v]) => k.startsWith("done-") && v === notice);
}
const primary =
  "inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-[15px] font-semibold text-primary-foreground shadow-button-primary outline-none hover:bg-primary-hover focus-visible:ring-[3px] focus-visible:ring-ring";
const secondary =
  "inline-flex min-h-11 items-center rounded-md bg-secondary px-4 text-[15px] font-semibold text-secondary-foreground shadow-button outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring";

/**
 * Occupant actions (GEN-009 §6–§7) as plain HTML forms: they work without JavaScript. Each form
 * carries the CSRF token (bound to this ticket's capability) and the status this page showed, so
 * a duplicate or a race is reported as "changed" instead of being applied twice.
 */
function TrackingActions({
  ticket,
  action,
  csrf,
}: {
  ticket: TrackedTicket;
  action: string;
  csrf: string;
}) {
  const hidden = (expected: string, kind: string) => (
    <>
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="expected" value={expected} />
      <input type="hidden" name="action" value={kind} />
    </>
  );
  if (ticket.status === "resolved") {
    return (
      <section aria-labelledby="fixed" className="mt-4 rounded-xl bg-surface p-5 shadow-card">
        <h2 id="fixed" className="text-lg font-semibold">
          {m.tracking.fixedTitle}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{m.tracking.fixedIntro}</p>
        <form method="post" action={action} className="mt-3">
          {hidden("resolved", "confirm")}
          <button type="submit" className={primary}>
            {m.tracking.confirm}
          </button>
        </form>
        <form
          method="post"
          action={action}
          className="mt-5 flex flex-col gap-2 border-t border-line pt-4"
        >
          {hidden("resolved", "reject")}
          <label htmlFor="reject-reason" className="text-sm font-medium">
            {m.tracking.notFixedReason}
          </label>
          <p id="reject-hint" className="text-sm text-muted-foreground">
            {m.tracking.notFixedHint}
          </p>
          <textarea
            id="reject-reason"
            name="reason"
            required
            minLength={3}
            maxLength={1000}
            rows={3}
            aria-describedby="reject-hint"
            className={field}
          />
          <div>
            <button type="submit" className={secondary}>
              {m.tracking.sendNotFixed}
            </button>
          </div>
        </form>
      </section>
    );
  }
  if (ticket.status === "closed") {
    return (
      <section aria-labelledby="reopen" className="mt-4 rounded-xl bg-surface p-5 shadow-card">
        <h2 id="reopen" className="text-lg font-semibold">
          {m.tracking.reopenTitle}
        </h2>
        {ticket.reopenPending ? (
          <p className="mt-1 text-sm">{m.tracking.reopenPending}</p>
        ) : (
          <form method="post" action={action} className="mt-2 flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">{m.tracking.reopenIntro}</p>
            {hidden("closed", "request_reopen")}
            <label htmlFor="reopen-reason" className="text-sm font-medium">
              {m.tracking.reopenReason}
            </label>
            <textarea
              id="reopen-reason"
              name="reason"
              required
              minLength={3}
              maxLength={1000}
              rows={3}
              className={field}
            />
            <div>
              <button type="submit" className={secondary}>
                {m.tracking.requestReopen}
              </button>
            </div>
          </form>
        )}
      </section>
    );
  }
  return null;
}

export function TrackingView({
  ticket,
  actions,
  notice,
}: {
  ticket: TrackedTicket;
  actions?: { action: string; csrf: string } | undefined;
  notice?: string | null | undefined;
}) {
  // A closed report with a pending reopen request is back with management, not "fixed".
  const reopenRequested = ticket.status === "closed" && Boolean(ticket.reopenPending);
  const bandStatus = reopenRequested ? "reopened" : ticket.status;
  const statusLabel = reopenRequested
    ? m.tracking.reopenRequestedBand
    : ticket.status === "closed"
      ? ticket.closureType === "tenant_confirmed"
        ? m.tracking.closedConfirmed
        : m.tracking.closedReviewed
      : (m.tracking.statuses[ticket.status] ?? ticket.status);
  return (
    <GuestShell>
      <h1 className="text-[28px] leading-[34px] font-bold tracking-tight">{m.tracking.title}</h1>
      {notice ? (
        <p
          role={noticeSucceeded(notice) ? "status" : "alert"}
          className={cn(
            "mt-4 flex gap-2 rounded-xl px-4 py-3 text-sm font-semibold shadow-card",
            noticeSucceeded(notice)
              ? "bg-positive text-positive-foreground"
              : "bg-warning text-warning-foreground",
          )}
        >
          <span aria-hidden="true">{noticeSucceeded(notice) ? "✓" : "⚠"}</span>
          {notice}
        </p>
      ) : null}
      <div className="mt-4 overflow-hidden rounded-xl bg-surface shadow-card">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 px-5 pb-5">
          <div className={cn("col-span-2 -mx-5 px-5 py-4", statusTone(bandStatus))}>
            <dt className="text-sm font-medium">{m.tracking.status}</dt>
            <dd className="mt-0.5 flex items-center gap-2 text-[22px] leading-7 font-bold">
              <span aria-hidden="true" className="text-base">
                {statusSymbol(bandStatus)}
              </span>
              {statusLabel}
            </dd>
            {m.tracking.statusDetail[ticket.status] ? (
              <dd className="mt-0.5 text-[15px] leading-6 font-medium">
                {m.tracking.statusDetail[ticket.status]}
              </dd>
            ) : null}
          </div>
          <div className="col-span-2">
            <dt className="text-sm text-muted-foreground">{m.tracking.location}</dt>
            <dd className="text-base font-semibold">{ticket.locationLabel}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{m.tracking.reference}</dt>
            <dd className="text-base font-semibold tracking-wide">{ticket.reference}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{m.tracking.category}</dt>
            <dd className="text-base">{ticket.categoryLabel}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-sm text-muted-foreground">{m.tracking.reportedAt}</dt>
            <dd className="text-base">{formatOccupantTime(ticket.reportedAt, ticket.timeZone)}</dd>
          </div>
        </dl>
        {ticket.status === "cancelled" ? (
          <p className="border-t border-line px-5 py-4 text-[15px] leading-6">
            {m.tracking.cancelledNote}
          </p>
        ) : (
          <StatusStepper status={ticket.status} closureType={ticket.closureType} />
        )}
      </div>
      {actions ? (
        <TrackingActions ticket={ticket} action={actions.action} csrf={actions.csrf} />
      ) : null}
      <section aria-labelledby="history" className="mt-4 rounded-xl bg-surface p-5 shadow-card">
        <h2 id="history" className="text-lg font-semibold">
          {m.tracking.history}
        </h2>
        <ol className="mt-4 flex flex-col">
          {[...ticket.events].reverse().map((event, i) => (
            <li
              key={`${event.type}-${i}`}
              className="relative pb-5 pl-7 text-sm leading-5 before:absolute before:top-5 before:bottom-0 before:left-2 before:w-px before:bg-line last:pb-0 last:before:hidden"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-1 left-0 size-4 rounded-full border-4 border-surface",
                  event.body ? "bg-ring" : "bg-tonal-strong",
                )}
              />
              <span className="font-semibold">
                {event.type === "ticket.status_changed" && event.to
                  ? `${m.tracking.statusChangedTo} “${m.tracking.statuses[event.to] ?? event.to}”`
                  : event.type === "ticket.closed"
                    ? event.closure === "tenant_confirmed"
                      ? m.tracking.closedConfirmed
                      : m.tracking.closedReviewed
                    : (m.tracking.events[event.type] ?? event.type)}
              </span>
              <span className="text-muted-foreground">
                {" "}
                · {formatOccupantTime(event.at, ticket.timeZone)}
              </span>
              {event.body ? (
                <p className="mt-2 rounded-lg bg-tonal px-4 py-3 text-base leading-6 whitespace-pre-wrap break-words text-tonal-foreground">
                  {event.body}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
      <p className="mt-6 text-sm text-muted-foreground">{m.tracking.privacy}</p>
      <p className="mt-2 text-sm text-muted-foreground">{m.tracking.deviceNotice}</p>
    </GuestShell>
  );
}
