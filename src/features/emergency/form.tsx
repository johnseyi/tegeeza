"use client";

import { useId } from "react";

import { Field, FormMessage, Input, SubmitButton, textareaClass } from "@/components/ui/form";
import { saveEmergencyGuidance } from "@/features/emergency/actions";
import { useFormAction } from "@/lib/use-form-action";
import { emergency } from "@/messages/sections/emergency";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { emergency } as const;

export function EmergencyForm({
  org,
  buildingId,
  message,
  phone,
}: {
  org: string;
  buildingId: string;
  message: string | null;
  phone: string | null;
}) {
  const [state, action] = useFormAction(saveEmergencyGuidance);
  const id = useId();
  const v = state.values ?? {};
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" noValidate>
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="buildingId" value={buildingId} />
      <Field
        id={`${id}-message`}
        label={m.emergency.message}
        hint={m.emergency.messageHint}
        optional
        error={state.fieldErrors?.message}
      >
        {(describedBy, invalid) => (
          <textarea
            id={`${id}-message`}
            name="message"
            rows={3}
            maxLength={500}
            defaultValue={v.message ?? message ?? ""}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className={textareaClass}
          />
        )}
      </Field>
      <Field
        id={`${id}-phone`}
        label={m.emergency.phone}
        hint={m.emergency.phoneHint}
        optional
        error={state.fieldErrors?.phone}
      >
        {(describedBy, invalid) => (
          <Input
            id={`${id}-phone`}
            name="phone"
            type="tel"
            autoComplete="off"
            maxLength={20}
            defaultValue={v.phone ?? phone ?? ""}
            aria-describedby={describedBy}
            aria-invalid={invalid}
          />
        )}
      </Field>
      <div>
        <SubmitButton variant="secondary" pendingLabel={m.emergency.saving}>
          {m.emergency.save}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}
