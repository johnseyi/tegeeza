"use client";

import { useActionState, useId } from "react";

import { Field, FormMessage, Input, Select, SubmitButton } from "@/components/ui/form";
import {
  addContractor,
  addStaff,
  setPersonnelActive,
  setPersonnelBuildings,
} from "@/features/personnel/actions";
import { idleState } from "@/lib/action-state";
import { useFormAction } from "@/lib/use-form-action";
import { common } from "@/messages/sections/common";
import { personnel } from "@/messages/sections/personnel";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { common, personnel } as const;

export function AddContractorForm({ org }: { org: string }) {
  const [state, action] = useFormAction(addContractor);
  const id = useId();
  const v = state.values ?? {};
  const fields: {
    name: string;
    label: string;
    optional?: boolean;
    type?: string;
    hint?: string;
    auto?: string;
  }[] = [
    { name: "displayName", label: m.personnel.name, auto: "off" },
    { name: "companyName", label: m.personnel.company, optional: true, auto: "organization" },
    {
      name: "phone",
      label: m.personnel.phone,
      optional: true,
      type: "tel",
      hint: m.personnel.phoneHint,
      auto: "off",
    },
    { name: "email", label: m.personnel.email, optional: true, type: "email", auto: "off" },
  ];
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" noValidate>
      <input type="hidden" name="org" value={org} />
      <p className="text-sm text-muted-foreground">{m.personnel.contractorNoAccount}</p>
      <Field
        id={`${id}-relationship`}
        label={m.personnel.relationship}
        error={state.fieldErrors?.relationship}
      >
        {(describedBy, invalid) => (
          <Select
            id={`${id}-relationship`}
            name="relationship"
            defaultValue={v.relationship ?? ""}
            aria-describedby={describedBy}
            aria-invalid={invalid}
          >
            <option value="" disabled>
              {m.common.chooseOne}
            </option>
            <option value="internal">{m.personnel.relationshipInternal}</option>
            <option value="external">{m.personnel.relationshipExternal}</option>
          </Select>
        )}
      </Field>
      {fields.map((f) => (
        <Field
          key={f.name}
          id={`${id}-${f.name}`}
          label={f.label}
          optional={f.optional ?? false}
          {...(f.hint ? { hint: f.hint } : {})}
          error={state.fieldErrors?.[f.name]}
        >
          {(describedBy, invalid) => (
            <Input
              id={`${id}-${f.name}`}
              name={f.name}
              type={f.type ?? "text"}
              autoComplete={f.auto}
              defaultValue={v[f.name] ?? ""}
              aria-describedby={describedBy}
              aria-invalid={invalid}
            />
          )}
        </Field>
      ))}
      <div>
        <SubmitButton pendingLabel={m.personnel.adding}>{m.personnel.addContractor}</SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function AddStaffForm({
  org,
  accounts,
}: {
  org: string;
  accounts: { membershipId: string; name: string; role: string }[];
}) {
  const [state, action] = useActionState(addStaff, idleState);
  const id = useId();
  if (accounts.length === 0)
    return <p className="text-sm text-muted-foreground">{m.personnel.noAccounts}</p>;
  return (
    <form
      action={(fd) => {
        const chosen = accounts.find((a) => a.membershipId === fd.get("membershipId"));
        if (chosen) fd.set("displayName", chosen.name);
        return action(fd);
      }}
      className="flex max-w-xl flex-col gap-4"
      noValidate
    >
      <input type="hidden" name="org" value={org} />
      <Field
        id={id}
        label={m.personnel.account}
        hint={m.personnel.accountHint}
        error={state.fieldErrors?.membershipId}
      >
        {(describedBy, invalid) => (
          <Select
            id={id}
            name="membershipId"
            defaultValue=""
            aria-describedby={describedBy}
            aria-invalid={invalid}
          >
            <option value="" disabled>
              {m.common.chooseOne}
            </option>
            {accounts.map((a) => (
              <option key={a.membershipId} value={a.membershipId}>
                {a.name} ({a.role})
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div>
        <SubmitButton pendingLabel={m.personnel.adding}>{m.personnel.addStaff}</SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function ActiveToggleForm({
  org,
  personnelId,
  active,
  name,
}: {
  org: string;
  personnelId: string;
  active: boolean;
  name: string;
}) {
  const [state, action] = useActionState(setPersonnelActive, idleState);
  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="personnelId" value={personnelId} />
      <input type="hidden" name="active" value={active ? "false" : "true"} />
      <div>
        <SubmitButton
          pendingLabel={m.personnel.saving}
          variant="outline"
          size="sm"
          ariaLabel={`${active ? m.personnel.deactivate : m.personnel.activate}: ${name}`}
        >
          {active ? m.personnel.deactivate : m.personnel.activate}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function BuildingsForm({
  org,
  personnelId,
  name,
  buildings,
  selected,
}: {
  org: string;
  personnelId: string;
  name: string;
  buildings: { id: string; name: string }[];
  selected: string[];
}) {
  const [state, action] = useActionState(setPersonnelBuildings, idleState);
  const id = useId();
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="personnelId" value={personnelId} />
      <fieldset>
        <legend className="text-sm font-medium">
          {m.personnel.buildings}
          <span className="sr-only">: {name}</span>
        </legend>
        <div className="mt-1.5 flex flex-col gap-0.5">
          {buildings.map((b) => (
            <label
              key={b.id}
              className="flex min-h-8 items-center gap-3 text-sm pointer-coarse:min-h-11"
              htmlFor={`${id}-${b.id}`}
            >
              <input
                id={`${id}-${b.id}`}
                type="checkbox"
                name="buildingIds"
                value={b.id}
                defaultChecked={selected.includes(b.id)}
                className="size-6 shrink-0"
              />
              {b.name}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <SubmitButton
          pendingLabel={m.personnel.saving}
          variant="secondary"
          size="sm"
          ariaLabel={`${m.personnel.save}: ${name}`}
        >
          {m.personnel.save}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}
