"use client";

import { useMemo, useSyncExternalStore } from "react";

import { Field, FormMessage, Input, Select, SubmitButton } from "@/components/ui/form";
import {
  createBuilding,
  createFloor,
  createSpace,
  createTenantCompany,
  endOccupancy,
  recordOccupancy,
  setTenantCompanyStatus,
  updateBuilding,
  updateFloor,
  updateSpace,
} from "@/features/setup/actions";
import { SPACE_KINDS, type SpaceKind } from "@/features/setup/domain";
import { useFormAction } from "@/lib/use-form-action";
import { building } from "@/messages/sections/building";
import { common } from "@/messages/sections/common";
import { space } from "@/messages/sections/space";
import { spaceKinds } from "@/messages/sections/spaceKinds";
import { tenants } from "@/messages/sections/tenants";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { building, common, space, spaceKinds, tenants } as const;

type Ids = { org: string; buildingId?: string };

function Hidden({ values }: { values: Record<string, string | undefined> }) {
  return (
    <>
      {Object.entries(values).map(([name, value]) =>
        value === undefined ? null : <input key={name} type="hidden" name={name} value={value} />,
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Building time zone picker (GEN-013C): every IANA zone the browser knows, grouped by region,
// with location labels and the offset as of now (computed, never hardcoded). The server still
// validates the submitted name.

/** Shown first, in this order (most pilot buildings are in East and Southern Africa). */
const SUGGESTED_ZONES = [
  "Africa/Kampala",
  "Africa/Nairobi",
  "Africa/Dar_es_Salaam",
  "Africa/Kigali",
  "Africa/Addis_Ababa",
  "Africa/Johannesburg",
  "Africa/Lagos",
  "Africa/Cairo",
  "Africa/Accra",
  "Africa/Kinshasa",
  "Africa/Lusaka",
  "Africa/Casablanca",
];

/** "America/Argentina/Buenos_Aires" -> "Buenos Aires, Argentina, Americas". */
function zonePlace(zone: string): string {
  const parts = zone.split("/");
  if (parts.length < 2) return zone.replaceAll("_", " ");
  const region = m.building.tzRegions[parts[0] ?? ""];
  const names = parts
    .slice(1)
    .reverse()
    .map((p) => p.replaceAll("_", " "));
  return [...names, ...(region ? [region] : [])].join(", ");
}

function zoneRegion(zone: string): string {
  const first = zone.split("/")[0] ?? "";
  return zone.includes("/") && first in m.building.tzRegions ? first : "Other";
}

function zoneOffset(zone: string, now: Date): string {
  try {
    return (
      new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "shortOffset" })
        .formatToParts(now)
        .find((p) => p.type === "timeZoneName")?.value ?? ""
    );
  } catch {
    return "";
  }
}

type ZoneGroup = { label: string; zones: { value: string; label: string }[] };

function zoneGroups(current: string, withAll: boolean): ZoneGroup[] {
  const now = new Date();
  const label = (zone: string) => {
    const offset = withAll ? zoneOffset(zone, now) : "";
    return offset ? `${zonePlace(zone)} (${offset})` : zonePlace(zone);
  };
  let all: string[] = [];
  if (withAll) {
    try {
      all = Intl.supportedValuesOf("timeZone");
    } catch {
      all = [];
    }
  }
  const known = new Set([...SUGGESTED_ZONES, ...all]);
  const groups: ZoneGroup[] = [];
  // A saved value outside the list (an alias, or UTC) stays selectable.
  if (current && !known.has(current))
    groups.push({
      label: m.building.tzCurrent,
      zones: [{ value: current, label: label(current) }],
    });
  groups.push({
    label: m.building.tzSuggested,
    zones: SUGGESTED_ZONES.map((z) => ({ value: z, label: label(z) })),
  });
  const suggested = new Set(SUGGESTED_ZONES);
  const byRegion = new Map<string, string[]>();
  for (const zone of all) {
    if (suggested.has(zone)) continue;
    const region = zoneRegion(zone);
    byRegion.set(region, [...(byRegion.get(region) ?? []), zone]);
  }
  // Africa first, then the other regions in catalogue order.
  for (const region of Object.keys(m.building.tzRegions)) {
    const zones = byRegion.get(region);
    if (!zones?.length) continue;
    groups.push({
      label: m.building.tzRegions[region] ?? region,
      zones: zones
        .map((z) => ({ value: z, label: label(z) }))
        .sort((a, b) => a.label.localeCompare(b.label, "en")),
    });
  }
  return groups;
}

const noSubscribe = () => () => {};

/**
 * A native select (keyboard and screen-reader support built in; typing a city jumps to it).
 * The server and the first client render show only the suggested zones and the saved value,
 * so hydration matches whatever time zone data each side has; the full list with current
 * offsets replaces it straight after.
 */
function TimeZoneSelect({
  id,
  defaultValue,
  describedBy,
  invalid,
}: {
  id: string;
  defaultValue: string;
  describedBy: string | undefined;
  invalid: boolean;
}) {
  const ready = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  const groups = useMemo(() => zoneGroups(defaultValue, ready), [defaultValue, ready]);
  return (
    <Select
      // Remount once the full list is ready so the saved value is selected in it.
      key={ready ? "all" : "suggested"}
      id={id}
      name="timezone"
      required
      defaultValue={defaultValue}
      aria-describedby={describedBy}
      aria-invalid={invalid}
    >
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.zones.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

export function BuildingForm({
  org,
  building,
}: Ids & { building?: { id: string; name: string; address: string | null; timezone: string } }) {
  const [state, action] = useFormAction(building ? updateBuilding : createBuilding);
  const prefix = building ? "building-edit" : "building-new";
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" noValidate>
      <Hidden values={{ org, buildingId: building?.id }} />
      <Field id={`${prefix}-name`} label={m.building.name} error={state.fieldErrors?.name}>
        {(d, invalid) => (
          <Input
            id={`${prefix}-name`}
            name="name"
            required
            maxLength={200}
            defaultValue={state.values?.name ?? building?.name}
            aria-invalid={invalid}
            aria-describedby={d}
          />
        )}
      </Field>
      <Field
        id={`${prefix}-address`}
        label={m.building.address}
        optional
        error={state.fieldErrors?.address}
      >
        {(d, invalid) => (
          <Input
            id={`${prefix}-address`}
            name="address"
            maxLength={500}
            defaultValue={state.values?.address ?? building?.address ?? ""}
            aria-invalid={invalid}
            aria-describedby={d}
          />
        )}
      </Field>
      <Field
        id={`${prefix}-timezone`}
        label={m.building.timezone}
        hint={m.building.timezoneHint}
        error={state.fieldErrors?.timezone}
      >
        {(d, invalid) => (
          <TimeZoneSelect
            id={`${prefix}-timezone`}
            defaultValue={state.values?.timezone ?? building?.timezone ?? "Africa/Kampala"}
            describedBy={d}
            invalid={invalid}
          />
        )}
      </Field>
      <FormMessage state={state} />
      <div>
        <SubmitButton
          variant={building ? "secondary" : "default"}
          pendingLabel={building ? m.building.saving : m.building.creating}
        >
          {building ? m.building.save : m.building.create}
        </SubmitButton>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
export function FloorForm({
  org,
  buildingId,
  floor,
}: Ids & { floor?: { id: string; label: string; sort_order: number } }) {
  const [state, action] = useFormAction(floor ? updateFloor : createFloor);
  const prefix = floor ? `floor-${floor.id}` : "floor-new";
  return (
    <form
      action={action}
      className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
      noValidate
    >
      <Hidden values={{ org, buildingId, floorId: floor?.id }} />
      <div className="sm:flex-1">
        <Field
          id={`${prefix}-label`}
          label={m.building.floorLabel}
          error={state.fieldErrors?.label}
        >
          {(d, invalid) => (
            <Input
              id={`${prefix}-label`}
              name="label"
              required
              maxLength={100}
              defaultValue={state.values?.label ?? floor?.label}
              aria-invalid={invalid}
              aria-describedby={d}
            />
          )}
        </Field>
      </div>
      <div className="sm:w-36">
        <Field
          id={`${prefix}-order`}
          label={m.building.floorOrder}
          error={state.fieldErrors?.sort_order}
        >
          {(d, invalid) => (
            <Input
              id={`${prefix}-order`}
              name="sort_order"
              type="number"
              inputMode="numeric"
              defaultValue={state.values?.sort_order ?? floor?.sort_order ?? 0}
              aria-invalid={invalid}
              aria-describedby={d}
            />
          )}
        </Field>
      </div>
      <SubmitButton
        variant="secondary"
        pendingLabel={m.common.saving}
        ariaLabel={floor ? `${m.common.save}: ${floor.label}` : undefined}
      >
        {floor ? m.common.save : m.building.addFloor}
      </SubmitButton>
      <div className="sm:basis-full">
        <FormMessage state={state} />
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
export function SpaceForm({
  org,
  buildingId,
  floors,
  space,
}: Ids & {
  floors?: { id: string; label: string }[];
  space?: { id: string; name: string; kind: SpaceKind; is_reportable: boolean };
}) {
  const [state, action] = useFormAction(space ? updateSpace : createSpace);
  const prefix = space ? `space-${space.id}` : "space-new";
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" noValidate>
      <Hidden values={{ org, buildingId, spaceId: space?.id }} />
      {!space && floors ? (
        <Field id={`${prefix}-floor`} label={m.building.floor} error={state.fieldErrors?.floorId}>
          {(d, invalid) => (
            <Select
              id={`${prefix}-floor`}
              name="floorId"
              defaultValue={state.values?.floorId}
              required
              aria-invalid={invalid}
              aria-describedby={d}
            >
              {floors.map((floor) => (
                <option key={floor.id} value={floor.id}>
                  {floor.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      <Field id={`${prefix}-name`} label={m.space.name} error={state.fieldErrors?.name}>
        {(d, invalid) => (
          <Input
            id={`${prefix}-name`}
            name="name"
            required
            maxLength={200}
            defaultValue={state.values?.name ?? space?.name}
            aria-invalid={invalid}
            aria-describedby={d}
          />
        )}
      </Field>
      <Field
        id={`${prefix}-kind`}
        label={m.space.kind}
        hint={m.space.kindHint}
        error={state.fieldErrors?.kind}
      >
        {(d, invalid) => (
          <Select
            id={`${prefix}-kind`}
            name="kind"
            defaultValue={state.values?.kind ?? space?.kind ?? "office"}
            aria-invalid={invalid}
            aria-describedby={d}
          >
            {SPACE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {m.spaceKinds[kind]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input
          type="checkbox"
          name="is_reportable"
          defaultChecked={
            state.values ? state.values.is_reportable === "on" : (space?.is_reportable ?? true)
          }
          className="size-6 accent-[var(--primary)]"
        />
        {m.space.reportable}
      </label>
      <FormMessage state={state} />
      <div>
        <SubmitButton
          variant={space ? "secondary" : "default"}
          pendingLabel={space ? m.common.saving : m.building.addingSpace}
        >
          {space ? m.common.save : m.building.addSpace}
        </SubmitButton>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
export function OccupancyForm({
  org,
  buildingId,
  spaceId,
  tenants,
  defaultStart,
}: Ids & { spaceId: string; tenants: { id: string; name: string }[]; defaultStart: string }) {
  const [state, action] = useFormAction(recordOccupancy);
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" noValidate>
      <Hidden values={{ org, buildingId, spaceId }} />
      <Field id="occ-tenant" label={m.space.tenant} error={state.fieldErrors?.tenantCompanyId}>
        {(d, invalid) => (
          <Select
            id="occ-tenant"
            name="tenantCompanyId"
            defaultValue={state.values?.tenantCompanyId}
            required
            aria-invalid={invalid}
            aria-describedby={d}
          >
            {tenants.map((tenant) => (
              <option key={tenant.id} value={tenant.id}>
                {tenant.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="occ-start" label={m.space.startsOn} error={state.fieldErrors?.startsOn}>
          {(d, invalid) => (
            <Input
              id="occ-start"
              name="startsOn"
              type="date"
              required
              defaultValue={state.values?.startsOn ?? defaultStart}
              aria-invalid={invalid}
              aria-describedby={d}
            />
          )}
        </Field>
        <Field id="occ-end" label={m.space.endsOn} optional error={state.fieldErrors?.endsOn}>
          {(d, invalid) => (
            <Input
              id="occ-end"
              name="endsOn"
              type="date"
              defaultValue={state.values?.endsOn}
              aria-invalid={invalid}
              aria-describedby={d}
            />
          )}
        </Field>
      </div>
      <p className="text-sm text-muted-foreground">{m.space.endsOnHint}</p>
      <FormMessage state={state} />
      <div>
        <SubmitButton variant="secondary" pendingLabel={m.space.recording}>
          {m.space.record}
        </SubmitButton>
      </div>
    </form>
  );
}

export function EndOccupancyForm({
  org,
  buildingId,
  spaceId,
  occupancyId,
  defaultEnd,
  label,
}: Ids & { spaceId: string; occupancyId: string; defaultEnd: string; label: string }) {
  const [state, action] = useFormAction(endOccupancy);
  const id = `end-${occupancyId}`;
  return (
    <form action={action} className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end" noValidate>
      <Hidden values={{ org, buildingId, spaceId, occupancyId }} />
      <Field id={id} label={`${m.space.endsOn}: ${label}`} error={state.fieldErrors?.endsOn}>
        {(d, invalid) => (
          <Input
            id={id}
            name="endsOn"
            type="date"
            required
            defaultValue={state.values?.endsOn ?? defaultEnd}
            aria-invalid={invalid}
            aria-describedby={d}
          />
        )}
      </Field>
      <SubmitButton variant="outline" pendingLabel={m.space.ending}>
        {m.space.end}
      </SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

// ---------------------------------------------------------------------------
export function TenantForm({ org }: Ids) {
  const [state, action] = useFormAction(createTenantCompany);
  return (
    <form
      action={action}
      className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
      noValidate
    >
      <Hidden values={{ org }} />
      <div className="sm:flex-1">
        <Field id="tenant-name" label={m.tenants.name} error={state.fieldErrors?.name}>
          {(d, invalid) => (
            <Input
              id="tenant-name"
              name="name"
              defaultValue={state.values?.name}
              required
              maxLength={200}
              aria-invalid={invalid}
              aria-describedby={d}
            />
          )}
        </Field>
      </div>
      <SubmitButton pendingLabel={m.tenants.adding}>{m.tenants.add}</SubmitButton>
      <div className="sm:basis-full">
        <FormMessage state={state} />
      </div>
    </form>
  );
}

export function TenantStatusForm({
  org,
  tenantCompanyId,
  status,
  name,
}: Ids & { tenantCompanyId: string; status: "active" | "former"; name: string }) {
  const [state, action] = useFormAction(setTenantCompanyStatus);
  const next = status === "active" ? "former" : "active";
  return (
    <form action={action} className="flex flex-col items-start gap-1 sm:items-end">
      <Hidden values={{ org, tenantCompanyId, status: next }} />
      <SubmitButton
        variant="outline"
        size="sm"
        pendingLabel={m.common.saving}
        ariaLabel={`${status === "active" ? m.tenants.markFormer : m.tenants.reactivate}: ${name}`}
      >
        {status === "active" ? m.tenants.markFormer : m.tenants.reactivate}
      </SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}
