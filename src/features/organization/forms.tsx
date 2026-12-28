"use client";

import { Field, FormMessage, Input, Select, SubmitButton } from "@/components/ui/form";
import { updateOrganizationProfile } from "@/features/organization/actions";
import { SUPPORTED_LOCALES } from "@/features/organization/locales";
import { useFormAction } from "@/lib/use-form-action";
import { common } from "@/messages/sections/common";
import { settings } from "@/messages/sections/settings";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { common, settings } as const;

export function OrganizationProfileForm({
  org,
  name,
  timezone,
  locale,
  timeZones,
}: {
  org: string;
  name: string;
  timezone: string;
  locale: string;
  timeZones: string[];
}) {
  const [state, action] = useFormAction(updateOrganizationProfile);
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" noValidate>
      <input type="hidden" name="org" value={org} />
      <Field id="org-name" label={m.settings.name} error={state.fieldErrors?.name}>
        {(d, invalid) => (
          <Input
            id="org-name"
            name="name"
            required
            maxLength={200}
            defaultValue={state.values?.name ?? name}
            aria-invalid={invalid}
            aria-describedby={d}
          />
        )}
      </Field>
      <Field
        id="org-timezone"
        label={m.settings.timezone}
        hint={m.settings.timezoneHint}
        error={state.fieldErrors?.timezone}
      >
        {(d, invalid) => (
          <Select
            id="org-timezone"
            name="timezone"
            defaultValue={state.values?.timezone ?? timezone}
            aria-invalid={invalid}
            aria-describedby={d}
          >
            {timeZones.map((zone) => (
              <option key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        id="org-locale"
        label={m.settings.locale}
        hint={m.settings.localeHint}
        error={state.fieldErrors?.locale}
      >
        {(d, invalid) => (
          <Select
            id="org-locale"
            name="locale"
            defaultValue={state.values?.locale ?? locale}
            aria-invalid={invalid}
            aria-describedby={d}
          >
            {SUPPORTED_LOCALES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <FormMessage state={state} />
      <div>
        <SubmitButton pendingLabel={m.common.saving}>{m.settings.save}</SubmitButton>
      </div>
    </form>
  );
}
