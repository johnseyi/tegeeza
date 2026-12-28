"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { can } from "@/features/workspace/permissions";
import { getWorkspace, idSchema, slugSchema, type Workspace } from "@/features/workspace/queries";
import { type ActionState, fieldErrorsFrom } from "@/lib/action-state";
import { errorMessages, toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

/**
 * Maintenance team (GEN-008 §9). Organisation administrators only (RLS enforces the same).
 * People without an account (internal or external, FIELD-001) are contact records only and never
 * create an application account; people with an account link an EXISTING technician or
 * building-manager membership (accounts are
 * still created only through the local operator workflow, docs/OPERATIONS.md).
 */

async function adminContext(formData: FormData): Promise<Workspace | ActionState> {
  const slug = slugSchema.safeParse(formData.get("org"));
  if (!slug.success) return { status: "error", message: errorMessages.not_found };
  const workspace = await getWorkspace(slug.data);
  if (!can(workspace.role, "personnel.manage"))
    return { status: "error", message: errorMessages.forbidden };
  return workspace;
}
const isWorkspace = (v: Workspace | ActionState): v is Workspace => "organization" in v;

function fail(error: unknown, label: string): ActionState {
  const safe = toSafeError(error, label);
  return { status: "error", message: safe.message, reference: safe.reference };
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: m.common.tooLong })
    .transform((v) => (v === "" ? null : v));

const contractorSchema = z.object({
  // FIELD-001: internal or external, independent of having an account.
  relationship: z.enum(["internal", "external"], { error: m.common.required }),
  displayName: z
    .string()
    .trim()
    .min(1, { error: m.common.required })
    .max(120, { error: m.common.tooLong }),
  companyName: optionalText(120),
  phone: optionalText(20).refine((v) => v === null || /^\+?[0-9 ()-]{7,20}$/.test(v), {
    error: m.personnel.phoneHint,
  }),
  email: optionalText(254).refine((v) => v === null || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), {
    error: m.common.invalid,
  }),
});

export async function addContractor(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ws = await adminContext(formData);
  if (!isWorkspace(ws)) return ws;
  const parsed = contractorSchema.safeParse({
    relationship: formData.get("relationship") ?? "",
    displayName: formData.get("displayName") ?? "",
    companyName: formData.get("companyName") ?? "",
    phone: formData.get("phone") ?? "",
    email: formData.get("email") ?? "",
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("maintenance_personnel").insert({
    organization_id: ws.organization.id,
    kind: parsed.data.relationship === "internal" ? "staff" : "contractor",
    display_name: parsed.data.displayName,
    company_name: parsed.data.companyName,
    phone: parsed.data.phone,
    email: parsed.data.email,
  });
  revalidatePath(`/o/${ws.organization.slug}/personnel`);
  if (error) return fail(error, "personnel.add_contractor");
  return { status: "success", message: m.personnel.added };
}

export async function addStaff(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ws = await adminContext(formData);
  if (!isWorkspace(ws)) return ws;
  const membershipId = idSchema.safeParse(formData.get("membershipId"));
  const displayName = z
    .string()
    .trim()
    .min(1)
    .max(120)
    .safeParse(formData.get("displayName") ?? "");
  if (!membershipId.success)
    return { status: "error", fieldErrors: { membershipId: m.common.required } };
  const supabase = await createClient();
  const { error } = await supabase.from("maintenance_personnel").insert({
    organization_id: ws.organization.id,
    kind: "staff",
    membership_id: membershipId.data,
    display_name: displayName.success ? displayName.data : m.ticket.staffMember,
  });
  revalidatePath(`/o/${ws.organization.slug}/personnel`);
  if (error) return fail(error, "personnel.add_staff");
  return { status: "success", message: m.personnel.added };
}

export async function setPersonnelActive(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const ws = await adminContext(formData);
  if (!isWorkspace(ws)) return ws;
  const id = idSchema.safeParse(formData.get("personnelId"));
  const active = formData.get("active") === "true";
  if (!id.success) return { status: "error", message: errorMessages.not_found };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("maintenance_personnel")
    .update({ is_active: active })
    .eq("organization_id", ws.organization.id)
    .eq("id", id.data)
    .select("id");
  revalidatePath(`/o/${ws.organization.slug}/personnel`);
  if (error) return fail(error, "personnel.set_active");
  if (!data || data.length === 0) return { status: "error", message: errorMessages.not_found };
  return { status: "success", message: active ? m.personnel.activated : m.personnel.deactivated };
}

/** Replace a person's building eligibility with the checked buildings. */
export async function setPersonnelBuildings(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const ws = await adminContext(formData);
  if (!isWorkspace(ws)) return ws;
  const id = idSchema.safeParse(formData.get("personnelId"));
  const chosen = z.array(idSchema).max(500).safeParse(formData.getAll("buildingIds"));
  if (!id.success || !chosen.success) return { status: "error", message: errorMessages.invalid };
  const supabase = await createClient();
  const orgId = ws.organization.id;
  const { data: current, error: readError } = await supabase
    .from("personnel_building_scopes")
    .select("building_id")
    .eq("organization_id", orgId)
    .eq("personnel_id", id.data);
  if (readError) return fail(readError, "personnel.scopes_read");
  const have = new Set((current ?? []).map((r) => r.building_id));
  const want = new Set(chosen.data);
  const add = [...want].filter((b) => !have.has(b));
  const remove = [...have].filter((b) => !want.has(b));
  if (add.length > 0) {
    const { error } = await supabase
      .from("personnel_building_scopes")
      .insert(
        add.map((building_id) => ({ organization_id: orgId, personnel_id: id.data, building_id })),
      );
    if (error) return fail(error, "personnel.scopes_add");
  }
  if (remove.length > 0) {
    const { error } = await supabase
      .from("personnel_building_scopes")
      .delete()
      .eq("organization_id", orgId)
      .eq("personnel_id", id.data)
      .in("building_id", remove);
    if (error) return fail(error, "personnel.scopes_remove");
  }
  revalidatePath(`/o/${ws.organization.slug}/personnel`);
  return { status: "success", message: m.personnel.saved };
}
