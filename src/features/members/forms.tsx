"use client";

import { useState } from "react";

import { Field, FormMessage, Select, SubmitButton } from "@/components/ui/form";
import { setBuildingAccess, setMemberStatus, updateMemberRole } from "@/features/members/actions";
import { type MembershipRole, roleLabels } from "@/features/workspace/permissions";
import { useFormAction } from "@/lib/use-form-action";
import { common } from "@/messages/sections/common";
import { members } from "@/messages/sections/members";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { common, members } as const;

type Base = { org: string; membershipId: string };

export function RoleForm({
  org,
  membershipId,
  role,
  tenantCompanyId,
  tenants,
}: Base & {
  role: MembershipRole;
  tenantCompanyId: string | null;
  tenants: { id: string; name: string }[];
}) {
  const [state, action] = useFormAction(updateMemberRole);
  const [selected, setSelected] = useState<MembershipRole>(role);
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" noValidate>
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="membershipId" value={membershipId} />
      <Field id="member-role" label={m.members.role} error={state.fieldErrors?.role}>
        {(d, invalid) => (
          <Select
            id="member-role"
            name="role"
            value={selected}
            onChange={(event) => setSelected(event.target.value as MembershipRole)}
            aria-invalid={invalid}
            aria-describedby={d}
          >
            {(Object.keys(roleLabels) as MembershipRole[]).map((value) => (
              <option key={value} value={value}>
                {roleLabels[value]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {selected === "tenant_rep" ? (
        <Field
          id="member-tenant"
          label={m.members.tenantCompany}
          hint={m.members.tenantCompanyHint}
          error={state.fieldErrors?.tenantCompanyId}
        >
          {(d, invalid) => (
            <Select
              id="member-tenant"
              name="tenantCompanyId"
              defaultValue={tenantCompanyId ?? ""}
              aria-invalid={invalid}
              aria-describedby={d}
            >
              <option value="" disabled>
                {m.common.chooseOne}
              </option>
              {tenants.map((tenant) => (
                <option key={tenant.id} value={tenant.id}>
                  {tenant.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      <FormMessage state={state} />
      <div>
        <SubmitButton pendingLabel={m.common.saving}>{m.members.saveRole}</SubmitButton>
      </div>
    </form>
  );
}

export function MemberStatusForm({
  org,
  membershipId,
  status,
}: Base & { status: "active" | "suspended" }) {
  const [state, action] = useFormAction(setMemberStatus);
  const next = status === "active" ? "suspended" : "active";
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="membershipId" value={membershipId} />
      <input type="hidden" name="status" value={next} />
      <p className="text-[13px] leading-5 text-muted-foreground">{m.members.suspendHelp}</p>
      {status === "active" ? (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            name="confirm"
            value="yes"
            required
            aria-invalid={Boolean(state.fieldErrors?.confirm)}
            className="size-6 accent-[var(--destructive)]"
          />
          {m.members.suspendConfirm}
        </label>
      ) : null}
      {state.fieldErrors?.confirm ? (
        <p className="text-sm font-medium text-destructive">
          <span aria-hidden="true">✕ </span>
          {state.fieldErrors.confirm}
        </p>
      ) : null}
      <SubmitButton
        variant={status === "active" ? "destructive" : "secondary"}
        pendingLabel={m.common.saving}
      >
        {status === "active" ? m.members.suspend : m.members.reactivate}
      </SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

export function BuildingAccessForm({
  org,
  membershipId,
  buildings,
  assigned,
}: Base & { buildings: { id: string; name: string }[]; assigned: string[] }) {
  const [state, action] = useFormAction(setBuildingAccess);
  const assignedSet = new Set(assigned);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="membershipId" value={membershipId} />
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1.5 text-[13px] font-medium pointer-coarse:text-sm">
          {m.members.accessLegend}
        </legend>
        {buildings.map((building) => (
          <label key={building.id} className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              name="buildingIds"
              value={building.id}
              defaultChecked={assignedSet.has(building.id)}
              className="size-6"
            />
            {building.name}
          </label>
        ))}
      </fieldset>
      <FormMessage state={state} />
      <div>
        <SubmitButton variant="secondary" pendingLabel={m.common.saving}>
          {m.members.accessSave}
        </SubmitButton>
      </div>
    </form>
  );
}
