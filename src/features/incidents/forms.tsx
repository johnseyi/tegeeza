"use client";

import { type ReactNode, useActionState, useId } from "react";

import {
  Field,
  FormMessage,
  Input,
  Select,
  SubmitButton,
  textareaClass,
} from "@/components/ui/form";
import {
  acknowledgeLinkedReports,
  addIncidentNote,
  createIncident,
  linkTicket,
  publishIncidentUpdate,
  resolveIncident,
  setIncidentOwner,
  transitionIncident,
  unlinkTicket,
} from "@/features/incidents/actions";
import { type ActionState, idleState } from "@/lib/action-state";
import { useFormAction } from "@/lib/use-form-action";
import { incidents } from "@/messages/sections/incidents";

const m = { incidents } as const;
const area = textareaClass;

type Base = { org: string; incidentId: string };
function Hidden({ org, incidentId }: Base) {
  return (
    <>
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="incidentId" value={incidentId} />
    </>
  );
}

export function CreateIncidentForm({
  org,
  buildingId,
  ticketIds,
}: {
  org: string;
  buildingId: string;
  ticketIds: string[];
}) {
  const [state, action] = useFormAction(createIncident);
  const id = useId();
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" noValidate>
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="buildingId" value={buildingId} />
      {ticketIds.map((t) => (
        <input key={t} type="hidden" name="ticketId" value={t} />
      ))}
      <Field
        id={`${id}-t`}
        label={m.incidents.titleLabel}
        hint={m.incidents.titleHint}
        error={state.fieldErrors?.title}
      >
        {(d, invalid) => (
          <Input
            id={`${id}-t`}
            name="title"
            maxLength={120}
            required
            defaultValue={state.values?.title ?? ""}
            aria-describedby={d}
            aria-invalid={invalid}
          />
        )}
      </Field>
      <Field
        id={`${id}-d`}
        label={m.incidents.descriptionLabel}
        hint={m.incidents.descriptionHint}
        optional
      >
        {(d) => (
          <textarea
            id={`${id}-d`}
            name="description"
            rows={3}
            maxLength={2000}
            defaultValue={state.values?.description ?? ""}
            aria-describedby={d}
            className={area}
          />
        )}
      </Field>
      <div>
        <SubmitButton pendingLabel={m.incidents.creating}>{m.incidents.create}</SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

/**
 * Owner picker as a compact disclosure. It starts open while the incident has no owner (the
 * first thing to do); once an owner is saved the page reloads with it closed. The outcome is
 * announced by the page notice, outside the disclosure.
 */
export function OwnerForm({
  people,
  current,
  ...base
}: Base & { people: { id: string; name: string }[]; current: string | null }) {
  const [state, action] = useActionState(setIncidentOwner, idleState);
  const id = useId();
  return (
    <details className="group" open={current === null || state.status === "error"}>
      <summary className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md text-[13px] font-medium text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
        {current ? m.incidents.changeOwner : m.incidents.chooseOwner}
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-4 transition-transform duration-150 ease-out group-open:rotate-180"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <form action={action} className="mt-2 flex flex-col gap-3">
        <Hidden {...base} />
        <Field id={id} label={m.incidents.ownerSelect} hint={m.incidents.ownerHint}>
          {(d) => (
            <Select id={id} name="personnelId" defaultValue={current ?? ""} aria-describedby={d}>
              <option value="">{m.incidents.noOwner}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div>
          <SubmitButton pendingLabel={m.incidents.savingOwner} variant="secondary">
            {m.incidents.saveOwner}
          </SubmitButton>
        </div>
        <FormMessage state={state} />
      </form>
    </details>
  );
}

export function TransitionForm({
  action: kind,
  label,
  pending,
  withReason,
  ...base
}: Base & {
  action: "start" | "reassess" | "close";
  label: string;
  pending: string;
  withReason?: boolean;
}) {
  const [state, action] = useFormAction(transitionIncident);
  const id = useId();
  return (
    <form action={action} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      <input type="hidden" name="action" value={kind} />
      {withReason ? (
        <Field id={id} label={m.incidents.reason} error={state.fieldErrors?.reason}>
          {(d, invalid) => (
            <textarea
              id={id}
              name="reason"
              rows={2}
              maxLength={1000}
              defaultValue={state.values?.reason ?? ""}
              aria-describedby={d}
              aria-invalid={invalid}
              className={area}
            />
          )}
        </Field>
      ) : null}
      <div>
        <SubmitButton pendingLabel={pending} variant={kind === "start" ? "default" : "secondary"}>
          {label}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function NoteForm(base: Base) {
  const [state, action] = useFormAction(addIncidentNote);
  const id = useId();
  return (
    <form action={action} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      <Field id={id} label={m.incidents.note} error={state.fieldErrors?.body}>
        {(d, invalid) => (
          <textarea
            id={id}
            name="body"
            rows={2}
            maxLength={2000}
            defaultValue={state.values?.body ?? ""}
            aria-describedby={d}
            aria-invalid={invalid}
            className={area}
          />
        )}
      </Field>
      <div>
        <SubmitButton pendingLabel={m.incidents.creating} variant="secondary">
          {m.incidents.addNote}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function PublishForm({
  idempotencyKey,
  recipients,
  recipientList = [],
  primary = false,
  ...base
}: Base & {
  idempotencyKey: string;
  recipients: number;
  primary?: boolean;
  /** Who receives it, shown before publishing (staff-only references and places). */
  recipientList?: { ticketId: string; reference: string; place: string }[];
}) {
  const [state, action] = useFormAction(publishIncidentUpdate);
  const id = useId();
  return (
    <form action={action} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <Field
        id={id}
        label={m.incidents.publishBody}
        hint={m.incidents.publishHint}
        error={state.fieldErrors?.body}
      >
        {(d, invalid) => (
          <textarea
            id={id}
            name="body"
            rows={3}
            maxLength={1000}
            defaultValue={state.values?.body ?? ""}
            aria-describedby={d}
            aria-invalid={invalid}
            className={area}
          />
        )}
      </Field>
      <div className="rounded-lg bg-muted px-3 py-2.5">
        <p className="text-[13px] font-semibold">{m.incidents.recipientsTitle}</p>
        <p className="mt-0.5 font-medium">{m.incidents.publishRecipients(recipients)}</p>
        {recipientList.length > 0 ? (
          <ul className="mt-1.5 flex flex-col gap-1 text-[13px]">
            {recipientList.map((r) => (
              <li key={r.ticketId} className="break-words">
                <span className="font-medium">{r.reference}</span>
                <span className="text-muted-foreground"> · {r.place}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div>
        <SubmitButton
          pendingLabel={m.incidents.publishing}
          variant={primary ? "default" : "secondary"}
        >
          {m.incidents.publish}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

/**
 * Resolution with its preview: the reports that will be marked resolved (ticked, can be
 * unticked) and the ones that will be skipped, each with its reason. Skipped reports carry no
 * input (a disabled checkbox is never submitted). The database re-checks every ticket.
 */
export function ResolveForm({
  preview,
  primary = false,
  ...base
}: Base & {
  primary?: boolean;
  preview: {
    ticketId: string;
    reference: string;
    status: string;
    eligible: boolean;
    reason: string | null;
    /** Rendered status badge (server-rendered). */
    badge?: ReactNode;
    place?: string;
  }[];
}) {
  const [state, action] = useFormAction(resolveIncident);
  const id = useId();
  const eligible = preview.filter((p) => p.eligible);
  const skipped = preview.filter((p) => !p.eligible);
  const skipList =
    skipped.length > 0 ? (
      <ul className="flex flex-col gap-1.5 text-[13px]">
        {skipped.map((p) => (
          <li key={p.ticketId} className="break-words">
            <span className="font-medium">{p.reference}</span>
            <span className="text-muted-foreground">
              {" "}
              · {m.incidents.skipReason[p.status] ?? p.reason ?? p.status}
            </span>
          </li>
        ))}
      </ul>
    ) : null;
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <Hidden {...base} />
      {eligible.length > 0 ? (
        <fieldset>
          <legend className="text-[13px] font-semibold">
            {m.incidents.resolveWillResolve(eligible.length)}
          </legend>
          <ul className="mt-1.5 divide-y divide-line rounded-lg border border-line">
            {eligible.map((p) => (
              <li key={p.ticketId}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
                  <input
                    type="checkbox"
                    name="ticketId"
                    value={p.ticketId}
                    defaultChecked
                    className="size-6 shrink-0"
                  />
                  <span className="min-w-0 flex-1 break-words">
                    <span className="font-medium">{p.reference}</span>
                    {p.place ? (
                      <span className="block text-[13px] text-muted-foreground">{p.place}</span>
                    ) : null}
                  </span>
                  {p.badge ?? null}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : (
        <div className="rounded-lg bg-muted px-3 py-2.5">
          <p className="font-semibold">{m.incidents.resolveNoneEligible}</p>
          <p className="mt-0.5 text-[13px]">{m.incidents.resolveNoneEligibleHelp}</p>
          {skipList ? <div className="mt-2">{skipList}</div> : null}
        </div>
      )}
      {eligible.length > 0 && skipList ? (
        <div>
          <p className="text-[13px] font-semibold">{m.incidents.resolveWillSkip(skipped.length)}</p>
          <div className="mt-1.5">{skipList}</div>
        </div>
      ) : null}
      <Field id={id} label={m.incidents.resolveNote} error={state.fieldErrors?.note}>
        {(d, invalid) => (
          <textarea
            id={id}
            name="note"
            rows={3}
            maxLength={2000}
            aria-describedby={d}
            aria-invalid={invalid}
            className={area}
          />
        )}
      </Field>
      <p className="text-[13px] text-muted-foreground">{m.incidents.resolveNothingCloses}</p>
      <div>
        <SubmitButton
          pendingLabel={m.incidents.resolving}
          variant={primary ? "default" : "secondary"}
          className="h-auto min-h-11 max-w-full whitespace-normal py-2 text-left"
        >
          {m.incidents.resolve}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

/**
 * Bulk acknowledgment with its preview (GEN-013C): reports still waiting for acknowledgment are
 * ticked (can be unticked); the others are listed with the reason they will be skipped and carry
 * no input. An explicit confirmation is required. The database re-checks every report under its
 * lock and skips anything that changed meanwhile.
 */
export function AcknowledgeForm({
  preview,
  idempotencyKey,
  ...base
}: Base & {
  idempotencyKey: string;
  preview: {
    ticketId: string;
    reference: string;
    eligible: boolean;
    reason: string | null;
    /** Rendered status badge (server-rendered). */
    badge?: ReactNode;
    place?: string;
  }[];
}) {
  // Keeps the ticked reports after a refused submit (React resets uncontrolled inputs).
  const [state, action] = useActionState<ActionState & { selected?: string[] }, FormData>(
    async (prev, fd) => {
      const result = await acknowledgeLinkedReports(prev, fd);
      return result.status === "error"
        ? { ...result, selected: fd.getAll("ticketId").map(String) }
        : result;
    },
    idleState,
  );
  const id = useId();
  const eligible = preview.filter((p) => p.eligible);
  const skipped = preview.filter((p) => !p.eligible);
  const selectError = state.fieldErrors?.ticketId;
  const confirmError = state.fieldErrors?.confirm;
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <Hidden {...base} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <p className="text-[13px] text-muted-foreground">{m.incidents.ackHint}</p>
      <fieldset aria-describedby={selectError ? `${id}-sel-error` : undefined}>
        <legend className="text-[13px] font-semibold">
          {m.incidents.ackWillAcknowledge(eligible.length)}
        </legend>
        <ul className="mt-1.5 divide-y divide-line rounded-lg border border-line">
          {eligible.map((p) => (
            <li key={p.ticketId}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
                <input
                  type="checkbox"
                  name="ticketId"
                  value={p.ticketId}
                  defaultChecked={state.selected ? state.selected.includes(p.ticketId) : true}
                  className="size-6 shrink-0"
                />
                <span className="min-w-0 flex-1 break-words">
                  <span className="font-medium">{p.reference}</span>
                  {p.place ? (
                    <span className="block text-[13px] text-muted-foreground">{p.place}</span>
                  ) : null}
                </span>
                {p.badge ?? null}
              </label>
            </li>
          ))}
        </ul>
        {selectError ? (
          <p id={`${id}-sel-error`} className="mt-1.5 text-sm font-medium text-critical-foreground">
            <span aria-hidden="true">✕ </span>
            {selectError}
          </p>
        ) : null}
      </fieldset>
      {skipped.length > 0 ? (
        <div>
          <p className="text-[13px] font-semibold">{m.incidents.ackWillSkip(skipped.length)}</p>
          <ul className="mt-1.5 flex flex-col gap-1.5 text-[13px]">
            {skipped.map((p) => (
              <li key={p.ticketId} className="break-words">
                <span className="font-medium">{p.reference}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {(p.reason && m.incidents.ackSkipReason[p.reason]) ?? p.reason}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="confirm"
            value="yes"
            aria-invalid={Boolean(confirmError)}
            aria-describedby={confirmError ? `${id}-confirm-error` : undefined}
            className="mt-0.5 size-6 shrink-0"
          />
          <span>{m.incidents.ackConfirm}</span>
        </label>
        {confirmError ? (
          <p
            id={`${id}-confirm-error`}
            className="mt-1 text-sm font-medium text-critical-foreground"
          >
            <span aria-hidden="true">✕ </span>
            {confirmError}
          </p>
        ) : null}
      </div>
      <div>
        <SubmitButton
          pendingLabel={m.incidents.acknowledging}
          variant="secondary"
          className="h-auto min-h-11 max-w-full whitespace-normal py-2 text-left"
        >
          {m.incidents.acknowledge}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function LinkForm(base: Base) {
  const [state, action] = useFormAction(linkTicket);
  const id = useId();
  return (
    <form action={action} className="flex flex-col gap-3" noValidate>
      <Hidden {...base} />
      <Field
        id={id}
        label={m.incidents.linkReference}
        hint={m.incidents.linkHint}
        error={state.fieldErrors?.reference}
      >
        {(d, invalid) => (
          <Input
            id={id}
            name="reference"
            maxLength={8}
            defaultValue={state.values?.reference ?? ""}
            aria-describedby={d}
            aria-invalid={invalid}
            className=" uppercase"
          />
        )}
      </Field>
      <div>
        <SubmitButton pendingLabel={m.incidents.linking} variant="secondary">
          {m.incidents.link}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function UnlinkForm({
  ticketId,
  reference,
  ...base
}: Base & { ticketId: string; reference: string }) {
  const [state, action] = useFormAction(unlinkTicket);
  const id = useId();
  return (
    // A small row action: the summary sits at the row's top right (the row is `relative`), and
    // the form opens full width under the row's content.
    <details className="group col-span-full">
      <summary className="absolute top-3 right-3 inline-flex min-h-8 cursor-pointer items-center rounded-md px-2.5 text-[13px] font-medium text-link outline-none transition-colors duration-150 ease-out hover:bg-muted-strong focus-visible:ring-2 focus-visible:ring-ring group-open:bg-muted-strong pointer-coarse:min-h-11 sm:right-4">
        {m.incidents.unlink}
        <span className="sr-only"> {reference}</span>
      </summary>
      <form action={action} className="mt-3 flex flex-col gap-2 rounded-lg bg-muted p-3" noValidate>
        <Hidden {...base} />
        <input type="hidden" name="ticketId" value={ticketId} />
        <Field id={id} label={m.incidents.unlinkReason} error={state.fieldErrors?.reason}>
          {(d, invalid) => (
            <Input
              id={id}
              name="reason"
              maxLength={500}
              defaultValue={state.values?.reason ?? ""}
              aria-describedby={d}
              aria-invalid={invalid}
            />
          )}
        </Field>
        <div>
          <SubmitButton pendingLabel={m.incidents.unlinking} variant="outline" size="sm">
            {m.incidents.unlink}
          </SubmitButton>
        </div>
        <FormMessage state={state} />
      </form>
    </details>
  );
}
