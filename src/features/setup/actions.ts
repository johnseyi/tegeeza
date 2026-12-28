"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { type Capability, can } from "@/features/workspace/permissions";
import { getWorkspace, idSchema, slugSchema, type Workspace } from "@/features/workspace/queries";
import { type ActionState, fieldErrorsFrom } from "@/lib/action-state";
import { errorMessages, toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

import { allowedOccupancyType, isValidTimeZone, SPACE_KINDS } from "./domain";

/*
 * Every action:
 *  1. re-resolves the workspace from the submitted slug (verifies the session and an ACTIVE
 *     membership — forged slugs fail here);
 *  2. checks the role capability (early, user-friendly refusal);
 *  3. writes with the user's own Supabase client, so RLS and database guards decide;
 *  4. treats "0 rows changed" as not-found/no-access (RLS filters silently);
 *  5. maps errors to catalogue messages (never raw database text).
 */

type Guarded = { ok: true; workspace: Workspace } | { ok: false; state: ActionState };

async function guard(formData: FormData, capability: Capability): Promise<Guarded> {
  const slug = slugSchema.safeParse(formData.get("org"));
  if (!slug.success)
    return { ok: false, state: { status: "error", message: errorMessages.not_found } };
  const workspace = await getWorkspace(slug.data);
  if (!can(workspace.role, capability)) {
    return { ok: false, state: { status: "error", message: errorMessages.forbidden } };
  }
  return { ok: true, workspace };
}

function failure(error: unknown, context: string): ActionState {
  const safe = toSafeError(error, context);
  return { status: "error", message: safe.message, reference: safe.reference };
}

const notFoundState: ActionState = { status: "error", message: errorMessages.not_found };

const text = (max: number) =>
  z
    .string({ error: m.common.required })
    .trim()
    .min(1, { error: m.common.required })
    .max(max, { error: m.common.tooLong });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: m.common.tooLong })
    .transform((value) => (value === "" ? null : value));

const timezone = z.string().trim().refine(isValidTimeZone, { error: m.building.invalidTimezone });

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: m.common.invalid })
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), { error: m.common.invalid });

const buildingPath = (w: Workspace, buildingId: string) =>
  `/o/${w.organization.slug}/b/${buildingId}`;

// ---------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------
const buildingSchema = z.object({
  name: text(200),
  address: optionalText(500),
  timezone,
});

export async function createBuilding(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard(formData, "buildings.create");
  if (!g.ok) return g.state;
  const parsed = buildingSchema.safeParse({
    name: formData.get("name"),
    address: formData.get("address") ?? "",
    timezone: formData.get("timezone"),
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("buildings")
    .insert({ organization_id: g.workspace.organization.id, ...parsed.data })
    .select("id")
    .single();
  if (error) return failure(error, "buildings.create");
  revalidatePath(`/o/${g.workspace.organization.slug}`);
  redirect(buildingPath(g.workspace, data.id));
}

export async function updateBuilding(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard(formData, "buildings.edit");
  if (!g.ok) return g.state;
  const id = idSchema.safeParse(formData.get("buildingId"));
  if (!id.success) return notFoundState;
  const parsed = buildingSchema.safeParse({
    name: formData.get("name"),
    address: formData.get("address") ?? "",
    timezone: formData.get("timezone"),
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("buildings")
    .update(parsed.data)
    .eq("organization_id", g.workspace.organization.id)
    .eq("id", id.data)
    .select("id");
  if (error) return failure(error, "buildings.update");
  if (!data?.length) return notFoundState;
  revalidatePath(buildingPath(g.workspace, id.data));
  return { status: "success", message: m.building.saved };
}

// ---------------------------------------------------------------------------
// Floors
// ---------------------------------------------------------------------------
const floorSchema = z.object({
  label: text(100),
  sort_order: z.coerce
    .number({ error: m.common.invalid })
    .int({ error: m.common.invalid })
    .min(-1000)
    .max(1000),
});

export async function createFloor(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard(formData, "structure.manage");
  if (!g.ok) return g.state;
  const buildingId = idSchema.safeParse(formData.get("buildingId"));
  if (!buildingId.success) return notFoundState;
  const parsed = floorSchema.safeParse({
    label: formData.get("label"),
    sort_order: formData.get("sort_order") || 0,
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.from("floors").insert({
    organization_id: g.workspace.organization.id,
    building_id: buildingId.data,
    ...parsed.data,
  });
  if (error) return failure(error, "floors.create");
  revalidatePath(buildingPath(g.workspace, buildingId.data));
  return { status: "success", message: m.building.floorAdded };
}

export async function updateFloor(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard(formData, "structure.manage");
  if (!g.ok) return g.state;
  const buildingId = idSchema.safeParse(formData.get("buildingId"));
  const floorId = idSchema.safeParse(formData.get("floorId"));
  if (!buildingId.success || !floorId.success) return notFoundState;
  const parsed = floorSchema.safeParse({
    label: formData.get("label"),
    sort_order: formData.get("sort_order") || 0,
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("floors")
    .update(parsed.data)
    .eq("organization_id", g.workspace.organization.id)
    .eq("building_id", buildingId.data)
    .eq("id", floorId.data)
    .select("id");
  if (error) return failure(error, "floors.update");
  if (!data?.length) return notFoundState;
  revalidatePath(buildingPath(g.workspace, buildingId.data));
  return { status: "success", message: m.building.floorSaved };
}

// ---------------------------------------------------------------------------
// Spaces
// ---------------------------------------------------------------------------
const spaceSchema = z.object({
  name: text(200),
  kind: z.enum(SPACE_KINDS, { error: m.common.invalid }),
  is_reportable: z.boolean(),
});

export async function createSpace(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard(formData, "structure.manage");
  if (!g.ok) return g.state;
  const buildingId = idSchema.safeParse(formData.get("buildingId"));
  const floorId = idSchema.safeParse(formData.get("floorId"));
  if (!buildingId.success) return notFoundState;
  if (!floorId.success) return { status: "error", fieldErrors: { floorId: m.common.required } };
  const parsed = spaceSchema.safeParse({
    name: formData.get("name"),
    kind: formData.get("kind"),
    is_reportable: formData.get("is_reportable") === "on",
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.from("spaces").insert({
    organization_id: g.workspace.organization.id,
    building_id: buildingId.data,
    floor_id: floorId.data,
    ...parsed.data,
  });
  if (error) return failure(error, "spaces.create");
  revalidatePath(buildingPath(g.workspace, buildingId.data));
  return { status: "success", message: m.building.spaceAdded };
}

export async function updateSpace(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard(formData, "structure.manage");
  if (!g.ok) return g.state;
  const buildingId = idSchema.safeParse(formData.get("buildingId"));
  const spaceId = idSchema.safeParse(formData.get("spaceId"));
  if (!buildingId.success || !spaceId.success) return notFoundState;
  const parsed = spaceSchema.safeParse({
    name: formData.get("name"),
    kind: formData.get("kind"),
    is_reportable: formData.get("is_reportable") === "on",
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("spaces")
    .update(parsed.data)
    .eq("organization_id", g.workspace.organization.id)
    .eq("building_id", buildingId.data)
    .eq("id", spaceId.data)
    .select("id");
  if (error) return failure(error, "spaces.update");
  if (!data?.length) return notFoundState;
  revalidatePath(`${buildingPath(g.workspace, buildingId.data)}/spaces/${spaceId.data}`);
  revalidatePath(buildingPath(g.workspace, buildingId.data));
  return { status: "success", message: m.space.saved };
}

// ---------------------------------------------------------------------------
// Occupancies (record and end; history is never deleted from the UI)
// ---------------------------------------------------------------------------
const occupancySchema = z
  .object({
    tenantCompanyId: idSchema,
    startsOn: isoDate,
    endsOn: z.union([z.literal(""), isoDate]).transform((value) => (value === "" ? null : value)),
  })
  .refine((v) => v.endsOn === null || v.endsOn > v.startsOn, {
    error: m.space.endBeforeStart,
    path: ["endsOn"],
  });

export async function recordOccupancy(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const g = await guard(formData, "occupancy.manage");
  if (!g.ok) return g.state;
  const buildingId = idSchema.safeParse(formData.get("buildingId"));
  const spaceId = idSchema.safeParse(formData.get("spaceId"));
  if (!buildingId.success || !spaceId.success) return notFoundState;
  const parsed = occupancySchema.safeParse({
    tenantCompanyId: formData.get("tenantCompanyId"),
    startsOn: formData.get("startsOn"),
    endsOn: formData.get("endsOn") ?? "",
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };

  const supabase = await createClient();
  // The occupancy type follows from the space kind (DEC-021); read it as the user (RLS).
  const { data: space, error: spaceError } = await supabase
    .from("spaces")
    .select("kind")
    .eq("organization_id", g.workspace.organization.id)
    .eq("building_id", buildingId.data)
    .eq("id", spaceId.data)
    .maybeSingle();
  if (spaceError) return failure(spaceError, "occupancies.space");
  if (!space) return notFoundState;
  const type = allowedOccupancyType(space.kind);
  if (!type) return { status: "error", message: errorMessages.occupancy_kind };

  // Former tenant companies keep history but get no new occupancies (application rule).
  const { data: tenant, error: tenantError } = await supabase
    .from("tenant_companies")
    .select("status")
    .eq("organization_id", g.workspace.organization.id)
    .eq("id", parsed.data.tenantCompanyId)
    .maybeSingle();
  if (tenantError) return failure(tenantError, "occupancies.tenant");
  if (!tenant || tenant.status !== "active") {
    return { status: "error", fieldErrors: { tenantCompanyId: m.space.noActiveTenants } };
  }

  const { error } = await supabase.from("occupancies").insert({
    organization_id: g.workspace.organization.id,
    building_id: buildingId.data,
    space_id: spaceId.data,
    tenant_company_id: parsed.data.tenantCompanyId,
    occupancy_type: type,
    starts_on: parsed.data.startsOn,
    ends_on: parsed.data.endsOn,
  });
  if (error) return failure(error, "occupancies.create");
  revalidatePath(`${buildingPath(g.workspace, buildingId.data)}/spaces/${spaceId.data}`);
  revalidatePath(buildingPath(g.workspace, buildingId.data));
  return { status: "success", message: m.space.recorded };
}

export async function endOccupancy(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const g = await guard(formData, "occupancy.manage");
  if (!g.ok) return g.state;
  const buildingId = idSchema.safeParse(formData.get("buildingId"));
  const spaceId = idSchema.safeParse(formData.get("spaceId"));
  const occupancyId = idSchema.safeParse(formData.get("occupancyId"));
  if (!buildingId.success || !spaceId.success || !occupancyId.success) return notFoundState;
  const endsOn = isoDate.safeParse(formData.get("endsOn"));
  if (!endsOn.success) return { status: "error", fieldErrors: { endsOn: m.common.invalid } };

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase
    .from("occupancies")
    .select("starts_on, ends_on")
    .eq("organization_id", g.workspace.organization.id)
    .eq("building_id", buildingId.data)
    .eq("id", occupancyId.data)
    .maybeSingle();
  if (readError) return failure(readError, "occupancies.read");
  if (!current) return notFoundState;
  if (endsOn.data <= current.starts_on) {
    return { status: "error", fieldErrors: { endsOn: m.space.endBeforeStart } };
  }

  const { data, error } = await supabase
    .from("occupancies")
    .update({ ends_on: endsOn.data })
    .eq("organization_id", g.workspace.organization.id)
    .eq("building_id", buildingId.data)
    .eq("id", occupancyId.data)
    .select("id");
  if (error) return failure(error, "occupancies.end");
  if (!data?.length) return notFoundState;
  revalidatePath(buildingPath(g.workspace, buildingId.data));
  // The end form disappears once the occupancy is past, so confirm at page level instead.
  redirect(
    `${buildingPath(g.workspace, buildingId.data)}/spaces/${spaceId.data}?notice=occupancy-ended`,
  );
}

// ---------------------------------------------------------------------------
// Tenant companies (organisation-wide; administrators only). No deletion: "former" keeps
// historical attribution intact.
// ---------------------------------------------------------------------------
export async function createTenantCompany(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const g = await guard(formData, "tenants.manage");
  if (!g.ok) return g.state;
  const name = text(200).safeParse(formData.get("name"));
  if (!name.success)
    return {
      status: "error",
      fieldErrors: { name: name.error.issues[0]?.message ?? m.common.invalid },
    };

  const supabase = await createClient();
  const { error } = await supabase
    .from("tenant_companies")
    .insert({ organization_id: g.workspace.organization.id, name: name.data });
  if (error) return failure(error, "tenants.create");
  revalidatePath(`/o/${g.workspace.organization.slug}/tenants`);
  return { status: "success", message: m.tenants.added };
}

export async function setTenantCompanyStatus(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const g = await guard(formData, "tenants.manage");
  if (!g.ok) return g.state;
  const id = idSchema.safeParse(formData.get("tenantCompanyId"));
  const status = z.enum(["active", "former"]).safeParse(formData.get("status"));
  if (!id.success || !status.success) return notFoundState;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tenant_companies")
    .update({ status: status.data })
    .eq("organization_id", g.workspace.organization.id)
    .eq("id", id.data)
    .select("id");
  if (error) return failure(error, "tenants.status");
  if (!data?.length) return notFoundState;
  revalidatePath(`/o/${g.workspace.organization.slug}/tenants`);
  return { status: "success", message: m.tenants.statusSaved };
}
