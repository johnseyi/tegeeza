"use client";

import { useActionState, useId } from "react";

import { FormMessage, SubmitButton, textareaClass } from "@/components/ui/form";
import { companyTicketAction } from "@/features/company/actions";
import { idleState } from "@/lib/action-state";
import { tracking } from "@/messages/sections/tracking";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { tracking } as const;

const field = textareaClass;

function ActionForm({
  org,
  ticketId,
  action,
  expected,
  label,
  pending,
  reasonLabel,
  variant,
}: {
  org: string;
  ticketId: string;
  action: "confirm" | "reject" | "request_reopen";
  expected: "resolved" | "closed";
  label: string;
  pending: string;
  reasonLabel?: string;
  variant?: "default" | "secondary";
}) {
  const [state, formAction] = useActionState(companyTicketAction, idleState);
  const id = useId();
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="ticketId" value={ticketId} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="expected" value={expected} />
      {reasonLabel ? (
        <>
          <label htmlFor={id} className="text-[13px] font-medium pointer-coarse:text-sm">
            {reasonLabel}
          </label>
          <textarea
            id={id}
            name="reason"
            required
            minLength={3}
            maxLength={1000}
            rows={3}
            className={field}
          />
        </>
      ) : null}
      <div>
        <SubmitButton pendingLabel={pending} variant={variant ?? "default"}>
          {label}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function CompanyActions({
  org,
  ticketId,
  status,
  reopenPending,
}: {
  org: string;
  ticketId: string;
  status: string;
  reopenPending: boolean;
}) {
  if (status === "resolved") {
    return (
      <div className="flex flex-col gap-4">
        <ActionForm
          org={org}
          ticketId={ticketId}
          action="confirm"
          expected="resolved"
          label={m.tracking.confirm}
          pending={m.tracking.confirming}
        />
        <div className="border-t border-line pt-4">
          <ActionForm
            org={org}
            ticketId={ticketId}
            action="reject"
            expected="resolved"
            label={m.tracking.sendNotFixed}
            pending={m.tracking.confirming}
            reasonLabel={m.tracking.notFixedReason}
            variant="secondary"
          />
        </div>
      </div>
    );
  }
  if (status === "closed") {
    return reopenPending ? (
      <p className="text-sm">{m.tracking.reopenPending}</p>
    ) : (
      <ActionForm
        org={org}
        ticketId={ticketId}
        action="request_reopen"
        expected="closed"
        label={m.tracking.requestReopen}
        pending={m.tracking.confirming}
        reasonLabel={m.tracking.reopenReason}
        variant="secondary"
      />
    );
  }
  return null;
}
