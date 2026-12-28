"use client";

import {
  createContext,
  type ReactNode,
  useActionState,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { Field, FormMessage, Select, SubmitButton, textareaClass } from "@/components/ui/form";
import {
  closeReviewed,
  declineReopen,
  rejectResolution,
  reopenTicket,
  revokeTracking,
  acknowledgeTicket,
  addNote,
  recordCoordination,
  assignTicket,
  cancelTicket,
  proposeUpdate,
  publishUpdate,
  resolveTicket,
  retractEvent,
  setPriority,
  startWork,
} from "@/features/operations/actions";
import { type ActionState, idleState } from "@/lib/action-state";
import { useFormAction } from "@/lib/use-form-action";
import { priorities } from "@/messages/sections/priorities";
import { ticket } from "@/messages/sections/ticket";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { priorities, ticket } as const;

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;
type Base = { org: string; ticketId: string; from: "requests" | "work" };

/**
 * Rare actions live in a collapsed <details> ("More actions"). When one of their forms returns a
 * result, the section opens and focus moves to the message (or the first invalid field), so an
 * outcome is never hidden inside a closed section.
 */
function useRevealResult(state: ActionState) {
  const formRef = useRef<HTMLFormElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.status === "idle") return;
    const form = formRef.current;
    const details = form?.closest("details");
    if (details && !details.open) details.open = true;
    const invalid = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const target = state.message ? messageRef.current : (invalid ?? messageRef.current);
    target?.focus();
  }, [state]);
  return { formRef, messageRef };
}

/**
 * Collapsed communication composers (GEN-013C). The form stays mounted while hidden, so
 * collapsing never clears typed text; a collapsed composer holding text says "Draft saved
 * here" on its toggle. A form inside reports its result through this context: the composer
 * opens (an error or success is never hidden) and the form moves focus to the message.
 */
const ComposerContext = createContext<{ reveal: () => void } | null>(null);

export function ComposerDisclosure({
  id,
  label,
  labelId,
  icon,
  children,
}: {
  id: string;
  /** The toggle's visible name (the action, e.g. "Add internal note"). */
  label: string;
  /** Lets the surrounding region use the toggle as its name. */
  labelId?: string;
  /** Rendered on the server (icons never ship in client bundles). */
  icon?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const focusField = useRef(false);
  const panelId = `${id}-panel`;

  useEffect(() => {
    if (!open || !focusField.current) return;
    focusField.current = false;
    panelRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
  }, [open]);

  const hasText = () =>
    Array.from(panelRef.current?.querySelectorAll("textarea") ?? []).some(
      (t) => t.value.trim() !== "",
    );
  const collapse = (returnFocus: boolean) => {
    setDraft(hasText());
    setOpen(false);
    if (returnFocus) toggleRef.current?.focus();
  };
  const context = useMemo(
    () => ({
      reveal: () => {
        // Unhide now (not on the next render) so the form can move focus to its message.
        if (panelRef.current) panelRef.current.hidden = false;
        setOpen(true);
      },
    }),
    [],
  );

  return (
    <ComposerContext.Provider value={context}>
      <h3 className="text-[15px] leading-6 font-semibold">
        <button
          ref={toggleRef}
          type="button"
          id={labelId}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            if (open) collapse(false);
            else {
              focusField.current = true;
              setOpen(true);
            }
          }}
          className="group flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-1.5 text-left outline-none transition-colors duration-150 ease-out hover:bg-muted-strong focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{label}</span>
            {draft && !open ? (
              <span className="rounded-full bg-warning px-2 text-[13px] leading-5 font-medium text-warning-foreground">
                {m.ticket.draftSaved}
              </span>
            ) : null}
          </span>
          {icon ? (
            <span className="shrink-0 text-muted-foreground transition-transform duration-150 ease-out group-aria-expanded:rotate-180">
              {icon}
            </span>
          ) : null}
        </button>
      </h3>
      <div
        ref={panelRef}
        id={panelId}
        hidden={!open}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            collapse(true);
          }
        }}
      >
        <div className="px-1.5 pt-1 pb-1.5">{children}</div>
      </div>
    </ComposerContext.Provider>
  );
}

function Hidden({ org, ticketId, from }: Base) {
  return (
    <>
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="ticketId" value={ticketId} />
      <input type="hidden" name="from" value={from} />
    </>
  );
}

/** A single-button action (acknowledge, start work). */
function ButtonForm({
  action,
  label,
  pending,
  base,
  variant,
}: {
  action: Action;
  label: string;
  pending: string;
  base: Base;
  variant?: "default" | "secondary" | "outline";
}) {
  const [state, formAction] = useActionState(action, idleState);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <Hidden {...base} />
      <div>
        <SubmitButton pendingLabel={pending} variant={variant ?? "default"}>
          {label}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function AcknowledgeForm(base: Base) {
  return (
    <ButtonForm
      action={acknowledgeTicket}
      label={m.ticket.acknowledge}
      pending={m.ticket.acknowledging}
      base={base}
    />
  );
}

/**
 * FIELD-001: "How did <name> report this?" for a manager acting for an assignee without an
 * account. Required and explicit: on-behalf attribution is never a silent default.
 */
export type OnBehalf = { assignmentId: string; name: string };

function OnBehalfChoice({ onBehalf, error }: { onBehalf: OnBehalf; error?: string | undefined }) {
  const id = useId();
  return (
    <>
      <input type="hidden" name="onBehalfAssignment" value={onBehalf.assignmentId} />
      <Field
        id={id}
        label={m.ticket.onBehalfLabel(onBehalf.name)}
        hint={m.ticket.onBehalfHint}
        error={error}
      >
        {(describedBy, invalid) => (
          <Select
            id={id}
            name="channel"
            defaultValue=""
            aria-describedby={describedBy}
            aria-invalid={invalid}
          >
            <option value="" disabled>
              {m.ticket.chooseOne}
            </option>
            <option value="phone">{m.ticket.channels.phone}</option>
            <option value="in_person">{m.ticket.channels.in_person}</option>
            <option value="other">{m.ticket.channels.other}</option>
            <option value="self">{m.ticket.onBehalfSelf}</option>
          </Select>
        )}
      </Field>
    </>
  );
}

/** Start work recorded by a manager for an assignee without an account (FIELD-001 G3). */
export function OnBehalfStartForm({
  label,
  onBehalf,
  ...base
}: Base & { label: string; onBehalf: OnBehalf }) {
  const [state, formAction] = useFormAction(startWork);
  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      <OnBehalfChoice onBehalf={onBehalf} error={state.fieldErrors?.channel} />
      <div>
        <SubmitButton pendingLabel={m.ticket.starting} variant="secondary">
          {label}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

/** Optional coordination record (FIELD-001 G2): instructions, acceptance, progress. */
export function CoordinationForm({ assignmentId, ...base }: Base & { assignmentId: string }) {
  const [state, formAction] = useFormAction(recordCoordination);
  const id = useId();
  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <p className="text-[13px] text-muted-foreground">{m.ticket.coordinationHint}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${id}-kind`} label={m.ticket.coordinationKind} error={state.fieldErrors?.kind}>
          {(describedBy, invalid) => (
            <Select
              id={`${id}-kind`}
              name="kind"
              defaultValue=""
              aria-describedby={describedBy}
              aria-invalid={invalid}
            >
              <option value="" disabled>
                {m.ticket.chooseOne}
              </option>
              {Object.entries(m.ticket.coordinationKinds).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          id={`${id}-channel`}
          label={m.ticket.coordinationChannel}
          error={state.fieldErrors?.channel}
        >
          {(describedBy, invalid) => (
            <Select
              id={`${id}-channel`}
              name="channel"
              defaultValue=""
              aria-describedby={describedBy}
              aria-invalid={invalid}
            >
              <option value="" disabled>
                {m.ticket.chooseOne}
              </option>
              {Object.entries(m.ticket.channels).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field id={`${id}-note`} label={m.ticket.coordinationNote} error={state.fieldErrors?.note}>
        {(describedBy, invalid) => (
          <textarea
            id={`${id}-note`}
            name="note"
            maxLength={1000}
            rows={2}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className={textareaClass}
          />
        )}
      </Field>
      <div>
        <SubmitButton pendingLabel={m.ticket.coordinating} variant="secondary">
          {m.ticket.coordinationSubmit}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function StartWorkForm({ label, ...base }: Base & { label?: string }) {
  return (
    <ButtonForm
      action={startWork}
      label={label ?? m.ticket.startWork}
      pending={m.ticket.starting}
      base={base}
    />
  );
}

/** A form with one multi-line text field (note, resolution, update, suggestion). */
function TextForm({
  action,
  base,
  name,
  label,
  hint,
  submit,
  pending,
  maxLength,
  extra,
  defaultValue,
  primary = false,
}: {
  action: Action;
  base: Base;
  name: string;
  label: string;
  hint?: string;
  submit: string;
  pending: string;
  maxLength: number;
  extra?: React.ReactNode;
  defaultValue?: string;
  /** The screen's one filled action? Otherwise tonal (second rank). */
  primary?: boolean;
}) {
  const [state, formAction] = useFormAction(action);
  const id = useId();
  const error = state.fieldErrors?.[name];
  const composer = useContext(ComposerContext);
  const formRef = useRef<HTMLFormElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Inside a collapsible composer: any result opens it; an error takes focus to the message
    // (or the field when only the field is flagged).
    if (!composer || state.status === "idle") return;
    composer.reveal();
    if (state.status !== "error") return;
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (state.message ? messageRef.current : (invalid ?? messageRef.current))?.focus();
  }, [state, composer]);
  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      {extra}
      <Field id={id} label={label} {...(hint ? { hint } : {})} error={error}>
        {(describedBy, invalid) => (
          <textarea
            id={id}
            name={name}
            required
            maxLength={maxLength}
            rows={3}
            // React resets the form after each submission; a refusal restores the typed text.
            defaultValue={state.values?.[name] ?? (state.status === "success" ? "" : defaultValue)}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className={textareaClass}
          />
        )}
      </Field>
      <div>
        <SubmitButton pendingLabel={pending} variant={primary ? "default" : "secondary"}>
          {submit}
        </SubmitButton>
      </div>
      <div
        ref={messageRef}
        tabIndex={-1}
        className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FormMessage state={state} />
      </div>
    </form>
  );
}

export function NoteForm({ primary, ...base }: Base & { primary?: boolean }) {
  return (
    <TextForm
      primary={primary ?? false}
      action={addNote}
      base={base}
      name="body"
      label={m.ticket.note}
      hint={m.ticket.noteHint}
      submit={m.ticket.addNote}
      pending={m.ticket.addingNote}
      maxLength={2000}
    />
  );
}

export function ResolveForm({
  primary,
  onBehalf,
  ...base
}: Base & { primary?: boolean; onBehalf?: OnBehalf | undefined }) {
  return (
    <TextForm
      primary={primary ?? false}
      action={resolveTicket}
      base={base}
      {...(onBehalf ? { extra: <OnBehalfChoice onBehalf={onBehalf} /> } : {})}
      name="note"
      label={m.ticket.resolveNote}
      hint={m.ticket.resolveHint}
      submit={m.ticket.resolve}
      pending={m.ticket.resolving}
      maxLength={2000}
    />
  );
}

export function ProposeForm({ primary, ...base }: Base & { primary?: boolean }) {
  return (
    <TextForm
      primary={primary ?? false}
      action={proposeUpdate}
      base={base}
      name="body"
      label={m.ticket.publishBody}
      hint={m.ticket.proposeHint}
      submit={m.ticket.propose}
      pending={m.ticket.proposing}
      maxLength={1000}
    />
  );
}

export function PublishForm({
  proposalId,
  defaultValue,
  primary,
  ...base
}: Base & { proposalId?: number; defaultValue?: string; primary?: boolean }) {
  return (
    <TextForm
      primary={primary ?? false}
      action={publishUpdate}
      base={base}
      name="body"
      label={m.ticket.publishBody}
      hint={m.ticket.publishHint}
      submit={m.ticket.publish}
      pending={m.ticket.publishing}
      maxLength={1000}
      {...(defaultValue ? { defaultValue } : {})}
      extra={proposalId ? <input type="hidden" name="proposalId" value={proposalId} /> : null}
    />
  );
}

export function AssignForm({
  people,
  currentId,
  primary = false,
  ...base
}: Base & {
  people: { id: string; name: string; detail: string }[];
  currentId: string | null;
  primary?: boolean;
}) {
  const [state, formAction] = useFormAction(assignTicket);
  const id = useId();
  const choices = people.filter((p) => p.id !== currentId);
  if (choices.length === 0)
    return <p className="text-sm text-muted-foreground">{m.ticket.noEligible}</p>;
  return (
    <form action={formAction} className="flex flex-col gap-2" noValidate>
      <Hidden {...base} />
      <input type="hidden" name="expected" value={currentId ?? ""} />
      <Field
        id={id}
        label={m.ticket.assignee_select}
        hint={m.ticket.assignHint}
        error={state.fieldErrors?.personnelId}
      >
        {(describedBy, invalid) => (
          // Control and button share a row: the current value is shown above, so the form
          // stays compact in the rail.
          <div className="flex flex-wrap gap-2">
            <Select
              id={id}
              name="personnelId"
              required
              defaultValue=""
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="min-w-0 flex-1 basis-40"
            >
              <option value="" disabled>
                {m.ticket.choosePerson}
              </option>
              {choices.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.detail ? ` (${p.detail})` : ""}
                </option>
              ))}
            </Select>
            <SubmitButton
              pendingLabel={m.ticket.assigning}
              variant={primary ? "default" : "secondary"}
            >
              {m.ticket.assign}
            </SubmitButton>
          </div>
        )}
      </Field>
      {currentId ? (
        <p className="text-[13px] leading-5 text-muted-foreground">{m.ticket.reassignNote}</p>
      ) : null}
      <FormMessage state={state} />
    </form>
  );
}

export function PriorityForm({ current, ...base }: Base & { current: string }) {
  const [state, formAction] = useActionState(setPriority, idleState);
  const id = useId();
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <Hidden {...base} />
      <Field
        id={id}
        label={m.ticket.priority}
        hint={m.ticket.priorityHint}
        error={state.fieldErrors?.priority}
      >
        {(describedBy, invalid) => (
          <div className="flex flex-wrap gap-2">
            <Select
              id={id}
              name="priority"
              defaultValue={current}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="min-w-0 flex-1 basis-32"
            >
              {["urgent", "high", "normal", "low"].map((p) => (
                <option key={p} value={p}>
                  {m.priorities[p]}
                </option>
              ))}
            </Select>
            <SubmitButton pendingLabel={m.ticket.savingPriority} variant="secondary">
              {m.ticket.setPriority}
            </SubmitButton>
          </div>
        )}
      </Field>
      <FormMessage state={state} />
    </form>
  );
}

export function CancelForm(base: Base) {
  const [state, formAction] = useFormAction(cancelTicket);
  const { formRef, messageRef } = useRevealResult(state);
  const reasonId = useId();
  const noteId = useId();
  const confirmError = state.fieldErrors?.confirmCancel;
  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      <Field id={reasonId} label={m.ticket.cancelReason} error={state.fieldErrors?.reason}>
        {(describedBy, invalid) => (
          <Select
            id={reasonId}
            name="reason"
            required
            defaultValue={state.values?.reason ?? ""}
            aria-describedby={describedBy}
            aria-invalid={invalid}
          >
            <option value="" disabled>
              {m.ticket.chooseReason}
            </option>
            {Object.entries(m.ticket.cancelReasons).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field id={noteId} label={m.ticket.cancelNote} optional error={state.fieldErrors?.note}>
        {(describedBy, invalid) => (
          <textarea
            id={noteId}
            name="note"
            maxLength={1000}
            rows={2}
            defaultValue={state.values?.note ?? ""}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className={textareaClass}
          />
        )}
      </Field>
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          name="confirmCancel"
          value="yes"
          className="mt-0.5 size-6 shrink-0"
          aria-invalid={Boolean(confirmError)}
          aria-describedby={confirmError ? `${noteId}-confirm-error` : undefined}
        />
        <span>{m.ticket.cancelConfirm}</span>
      </label>
      {confirmError ? (
        <p id={`${noteId}-confirm-error`} className="text-sm font-medium text-destructive">
          <span aria-hidden="true">✕ </span>
          {confirmError}
        </p>
      ) : null}
      <div>
        <SubmitButton pendingLabel={m.ticket.cancelling} variant="destructive">
          {m.ticket.cancel}
        </SubmitButton>
      </div>
      <div
        ref={messageRef}
        tabIndex={-1}
        className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FormMessage state={state} />
      </div>
    </form>
  );
}

export function RetractForm({ eventId, ...base }: Base & { eventId: number }) {
  const [state, formAction] = useFormAction(retractEvent);
  const id = useId();
  return (
    <details className="mt-2 text-sm">
      <summary className="inline-flex min-h-6 cursor-pointer items-center text-primary underline underline-offset-4">
        {m.ticket.retract}
      </summary>
      <form action={formAction} className="mt-2 flex flex-col gap-2" noValidate>
        <Hidden {...base} />
        <input type="hidden" name="eventId" value={eventId} />
        <Field id={id} label={m.ticket.retractReason} error={state.fieldErrors?.reason}>
          {(describedBy, invalid) => (
            <input
              id={id}
              name="reason"
              required
              maxLength={500}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className={textareaClass.replace("min-h-24", "min-h-11")}
            />
          )}
        </Field>
        <div>
          <SubmitButton pendingLabel={m.ticket.retracting} variant="outline" size="sm">
            {m.ticket.retract}
          </SubmitButton>
        </div>
        <FormMessage state={state} />
      </form>
    </details>
  );
}

/** A lifecycle action that needs a reason (close, reject, reopen, decline). */
function ReasonForm({
  action,
  base,
  label,
  hint,
  submit,
  pending,
  variant,
  requestId,
}: {
  action: Action;
  base: Base;
  label: string;
  hint?: string;
  submit: string;
  pending: string;
  variant?: "default" | "secondary" | "outline" | "destructive";
  requestId?: string;
}) {
  const [state, formAction] = useFormAction(action);
  const id = useId();
  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      {requestId ? <input type="hidden" name="requestId" value={requestId} /> : null}
      <Field id={id} label={label} {...(hint ? { hint } : {})} error={state.fieldErrors?.reason}>
        {(describedBy, invalid) => (
          <textarea
            id={id}
            name="reason"
            required
            maxLength={1000}
            rows={2}
            defaultValue={state.values?.reason ?? ""}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className={textareaClass}
          />
        )}
      </Field>
      <div>
        <SubmitButton pendingLabel={pending} variant={variant ?? "default"}>
          {submit}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function CloseReviewedForm(base: Base) {
  return (
    <ReasonForm
      action={closeReviewed}
      base={base}
      label={m.ticket.closeReason}
      hint={m.ticket.closeReasonHint}
      submit={m.ticket.close}
      pending={m.ticket.closing}
    />
  );
}

export function RejectResolutionForm(base: Base) {
  return (
    <ReasonForm
      action={rejectResolution}
      base={base}
      label={m.ticket.reasonLabel}
      hint={m.ticket.rejectHint}
      submit={m.ticket.reject}
      pending={m.ticket.rejecting}
      variant="secondary"
    />
  );
}

export function ReopenForm({ requestId, ...base }: Base & { requestId?: string }) {
  return (
    <ReasonForm
      action={reopenTicket}
      base={base}
      label={m.ticket.reasonLabel}
      submit={requestId ? m.ticket.approve : m.ticket.reopen}
      pending={m.ticket.reopening}
      {...(requestId ? { requestId } : {})}
    />
  );
}

export function DeclineReopenForm({ requestId, ...base }: Base & { requestId: string }) {
  return (
    <ReasonForm
      action={declineReopen}
      base={base}
      label={m.ticket.reasonLabel}
      submit={m.ticket.decline}
      pending={m.ticket.declining}
      variant="outline"
      requestId={requestId}
    />
  );
}

export function RevokeTrackingForm(base: Base) {
  const [state, formAction] = useFormAction(revokeTracking);
  const { formRef, messageRef } = useRevealResult(state);
  const id = useId();
  const error = state.fieldErrors?.confirmRevoke;
  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      <label className="flex items-start gap-3 text-sm" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          name="confirmRevoke"
          value="yes"
          className="mt-0.5 size-6 shrink-0"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <span>{m.ticket.revokeConfirm}</span>
      </label>
      {error ? (
        <p id={`${id}-error`} className="text-sm font-medium text-destructive">
          <span aria-hidden="true">✕ </span>
          {error}
        </p>
      ) : null}
      <div>
        <SubmitButton pendingLabel={m.ticket.revoking} variant="destructive">
          {m.ticket.revoke}
        </SubmitButton>
      </div>
      <div
        ref={messageRef}
        tabIndex={-1}
        className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FormMessage state={state} />
      </div>
    </form>
  );
}
