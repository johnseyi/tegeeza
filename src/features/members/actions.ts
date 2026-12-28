"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { can } from "@/features/workspace/permissions";
import { getWorkspace, idSchema, slugSchema, type Workspace } from "@/features/workspace/queries";
import type { ActionState } from "@/lib/action-state";
import { errorMessages, toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

/*
 * Membership management for organisation administrators. New accounts are NOT created here
 * (D3-1: operator-only provisioning). The database enforces: admin-only writes, no self
 * role/status change, at least one active administrator (concurrency-safe), tenant reps must
 * belong to a tenant company of the same organisation, and assignments only for active
 * building managers. These actions surface those rules as plain-language messages.
 */

type Guarded =
  { ok: true; workspace: Workspace; membershipId: string } | { ok: false; state: ActionState };

async function guard(
  formData: FormData,
  capability: "members.manage" | "access.manage",
): Promise<Guarded> {
  const slug = slugSchema.safeParse(formData.get("org"));
  const membershipId = idSchema.safeParse(formData.get("membershipId"));
  if (!slug.success || !membershipId.success) {
    return { ok: false, state: { status: "error", message: errorMessages.not_found } };
  }
  const workspace = await getWorkspace(slug.data);
  if (!can(workspace.role, capability)) {
    return { ok: false, state: { status: "error", message: errorMessages.forbidden } };
  }
  if (membershipId.data === workspace.membershipId) {
    return { ok: false, state: { status: "error", message: errorMessages.self_change } };
  }
  return { ok: true, workspace, membershipId: membershipId.data };
}

function failure(error: unknown, context: string): ActionState {
  const safe = toSafeError(error, context);
  return { status: "error", message: safe.message, reference: safe.reference };
}

const memberPath = (w: Workspace, id: string) => `/o/${w.organization.slug}/members/${id}`;

const roleSchema = z.enum(["org_admin", "building_manager", "technician", "tenant_rep"]);

export async function updateMemberRole(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const g = await guard(formData, "members.manage");
  if (!g.ok) return g.state;
  const role = roleSchema.safeParse(formData.get("role"));
  if (!role.success) return { status: "error", fieldErrors: { role: m.common.invalid } };

  let tenantCompanyId: string | null = null;
  if (role.data === "tenant_rep") {
    const parsed = idSchema.safeParse(formData.get("tenantCompanyId"));
    if (!parsed.success)
      return { status: "error", fieldErrors: { tenantCompanyId: m.members.tenantCompanyHint } };
    tenantCompanyId = parsed.data;
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organization_memberships")
    .update({ role: role.data, tenant_company_id: tenantCompanyId })
    .eq("organization_id", g.workspace.organization.id)
    .eq("id", g.membershipId)
    .select("id");
  if (error) return failure(error, "members.role");
  if (!data?.length) return { status: "error", message: errorMessages.not_found };
  revalidatePath(memberPath(g.workspace, g.membershipId));
  revalidatePath(`/o/${g.workspace.organization.slug}/members`);
  return { status: "success", message: m.members.roleSaved };
}

export async function setMemberStatus(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const g = await guard(formData, "members.manage");
  if (!g.ok) return g.state;
  const status = z.enum(["active", "suspended"]).safeParse(formData.get("status"));
  // Suspension removes access immediately, so it needs an explicit confirmation (checked here,
  // not only in the browser).
  if (status.success && status.data === "suspended" && formData.get("confirm") !== "yes") {
    return { status: "error", fieldErrors: { confirm: m.members.suspendConfirmRequired } };
  }
  if (!status.success) return { status: "error", message: errorMessages.invalid };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organization_memberships")
    .update({ status: status.data })
    .eq("organization_id", g.workspace.organization.id)
    .eq("id", g.membershipId)
    .select("id");
  if (error) return failure(error, "members.status");
  if (!data?.length) return { status: "error", message: errorMessages.not_found };
  revalidatePath(memberPath(g.workspace, g.membershipId));
  revalidatePath(`/o/${g.workspace.organization.slug}/members`);
  return { status: "success", message: m.members.statusSaved };
}

export async function setBuildingAccess(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const g = await guard(formData, "access.manage");
  if (!g.ok) return g.state;
  const requested = z.array(idSchema).max(500).safeParse(formData.getAll("buildingIds"));
  if (!requested.success) return { status: "error", message: errorMessages.invalid };

  const supabase = await createClient();
  const orgId = g.workspace.organization.id;
  const { data: existing, error: readError } = await supabase
    .from("building_assignments")
    .select("building_id")
    .eq("organization_id", orgId)
    .eq("membership_id", g.membershipId);
  if (readError) return failure(readError, "access.read");

  const want = new Set(requested.data);
  const have = new Set((existing ?? []).map((row) => row.building_id));
  const toAdd = [...want].filter((id) => !have.has(id));
  const toRemove = [...have].filter((id) => !want.has(id));

  if (toAdd.length > 0) {
    const { error } = await supabase.from("building_assignments").insert(
      toAdd.map((building_id) => ({
        organization_id: orgId,
        membership_id: g.membershipId,
        building_id,
      })),
    );
    if (error) return failure(error, "access.add");
  }
  if (toRemove.length > 0) {
    const { error } = await supabase
      .from("building_assignments")
      .delete()
      .eq("organization_id", orgId)
      .eq("membership_id", g.membershipId)
      .in("building_id", toRemove);
    if (error) return failure(error, "access.remove");
  }
  revalidatePath(memberPath(g.workspace, g.membershipId));
  return { status: "success", message: m.members.accessSaved };
}
