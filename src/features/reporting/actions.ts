"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { can } from "@/features/workspace/permissions";
import {
  getBuilding,
  getWorkspace,
  idSchema,
  slugSchema,
  type Workspace,
} from "@/features/workspace/queries";
import type { ActionState } from "@/lib/action-state";
import { env } from "@/lib/env";
import { signEnvironmentMarking } from "@/lib/env-schema";
import { errorMessages, toSafeError } from "@/lib/errors";
import { generateToken, hashToken } from "@/lib/intake/tokens";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

/**
 * QR reporting codes (GEN-007 §7, DEC-050). The `loc_` code is generated here and stored with its
 * SHA-256 hash (guest lookups use the hash). The code itself is a public, reprintable identifier:
 * it has no select grant and is read back only through location_code_for_print(), which checks
 * building access and records the reprint. It is never logged. Issuing for a space that already
 * has an active code rotates it (database trigger), which requires explicit confirmation.
 */

export type SignMarking = ReturnType<typeof signEnvironmentMarking>;

export type IssueState = ActionState & {
  issued?: {
    url: string;
    buildingName: string;
    locationLabel: string;
    reprint?: boolean;
    /** Non-production marking printed on the sign (null only in production). */
    marking: SignMarking;
  };
};

type Guarded =
  | { ok: true; workspace: Workspace; buildingId: string; spaceId: string }
  | { ok: false; state: ActionState };

async function guard(formData: FormData): Promise<Guarded> {
  const slug = slugSchema.safeParse(formData.get("org"));
  const buildingId = idSchema.safeParse(formData.get("buildingId"));
  const spaceId = idSchema.safeParse(formData.get("spaceId"));
  if (!slug.success || !buildingId.success || !spaceId.success) {
    return { ok: false, state: { status: "error", message: errorMessages.not_found } };
  }
  const workspace = await getWorkspace(slug.data);
  if (!can(workspace.role, "reporting.manage")) {
    return { ok: false, state: { status: "error", message: errorMessages.forbidden } };
  }
  return { ok: true, workspace, buildingId: buildingId.data, spaceId: spaceId.data };
}

const labelSchema = z
  .string()
  .trim()
  .max(120, { error: m.common.tooLong })
  .transform((v) => (v === "" ? null : v));

export async function issueReportingCode(
  _prev: IssueState,
  formData: FormData,
): Promise<IssueState> {
  const g = await guard(formData);
  if (!g.ok) return g.state;
  const label = labelSchema.safeParse(formData.get("publicLabel") ?? "");
  if (!label.success) return { status: "error", fieldErrors: { publicLabel: m.common.tooLong } };

  const building = await getBuilding(g.workspace, g.buildingId); // access-checked; 404 otherwise
  const supabase = await createClient();
  const orgId = g.workspace.organization.id;
  const { data: space, error: spaceError } = await supabase
    .from("spaces")
    .select("name, is_reportable, floor:floors!spaces_floor_same_building(label)")
    .eq("organization_id", orgId)
    .eq("building_id", g.buildingId)
    .eq("id", g.spaceId)
    .maybeSingle();
  if (spaceError) {
    const safe = toSafeError(spaceError, "reporting.space");
    return { status: "error", message: safe.message, reference: safe.reference };
  }
  if (!space) return { status: "error", message: errorMessages.not_found };
  if (!space.is_reportable) return { status: "error", message: m.reporting.notReportable };

  const { data: active } = await supabase
    .from("location_tokens")
    .select("id")
    .eq("organization_id", orgId)
    .eq("space_id", g.spaceId)
    .eq("status", "active")
    .maybeSingle();
  if (active && formData.get("confirmReplace") !== "yes") {
    return { status: "error", fieldErrors: { confirmReplace: m.reporting.confirmRequired } };
  }

  const raw = generateToken("loc");
  const { error } = await supabase.from("location_tokens").insert({
    organization_id: orgId,
    building_id: g.buildingId,
    space_id: g.spaceId,
    token_hash: `\\x${hashToken(raw).toString("hex")}`,
    // DEC-050: location codes are public and reprintable. Stored for authorised reprinting only
    // (no select grant; read through the audited location_code_for_print function).
    public_code: raw,
    public_label: label.data,
  });
  if (error) {
    const safe = toSafeError(error, "reporting.issue");
    return { status: "error", message: safe.message, reference: safe.reference };
  }
  revalidatePath(`/o/${g.workspace.organization.slug}/b/${g.buildingId}/spaces/${g.spaceId}`);
  return {
    status: "success",
    issued: {
      url: new URL(`/r/${raw}`, env.NEXT_PUBLIC_SITE_URL).toString(),
      marking: signEnvironmentMarking(env),
      buildingName: building.name,
      locationLabel: label.data ?? `${space.floor.label} · ${space.name}`,
    },
  };
}

export async function revokeReportingCode(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const g = await guard(formData);
  if (!g.ok) return g.state;
  if (formData.get("confirmRevoke") !== "yes") {
    return { status: "error", fieldErrors: { confirmRevoke: m.reporting.confirmRequired } };
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("location_tokens")
    .update({ status: "revoked" })
    .eq("organization_id", g.workspace.organization.id)
    .eq("building_id", g.buildingId)
    .eq("space_id", g.spaceId)
    .eq("status", "active")
    .select("id");
  if (error) {
    const safe = toSafeError(error, "reporting.revoke");
    return { status: "error", message: safe.message, reference: safe.reference };
  }
  if (!data?.length) return { status: "error", message: errorMessages.not_found };
  revalidatePath(`/o/${g.workspace.organization.slug}/b/${g.buildingId}/spaces/${g.spaceId}`);
  return { status: "success", message: m.reporting.revoked };
}

/** DEC-050: reprint the SAME sign (all printed copies stay valid). Audited in the database. */
export async function reprintReportingCode(
  _prev: IssueState,
  formData: FormData,
): Promise<IssueState> {
  const g = await guard(formData);
  if (!g.ok) return g.state;
  const tokenId = idSchema.safeParse(formData.get("tokenId"));
  if (!tokenId.success) return { status: "error", message: errorMessages.not_found };
  const building = await getBuilding(g.workspace, g.buildingId);
  const supabase = await createClient();
  const [{ data: code, error }, { data: token }, { data: space }] = await Promise.all([
    supabase.rpc("location_code_for_print", { p_location_token_id: tokenId.data }),
    supabase
      .from("location_tokens")
      .select("public_label")
      .eq("organization_id", g.workspace.organization.id)
      .eq("space_id", g.spaceId)
      .eq("id", tokenId.data)
      .maybeSingle(),
    supabase
      .from("spaces")
      .select("name, floor:floors!spaces_floor_same_building(label)")
      .eq("organization_id", g.workspace.organization.id)
      .eq("id", g.spaceId)
      .maybeSingle(),
  ]);
  if (error) {
    const safe = toSafeError(error, "reporting.reprint");
    return { status: "error", message: safe.message, reference: safe.reference };
  }
  if (!code || !space) return { status: "error", message: m.reporting.notReprintable };
  return {
    status: "success",
    issued: {
      url: new URL(`/r/${code}`, env.NEXT_PUBLIC_SITE_URL).toString(),
      marking: signEnvironmentMarking(env),
      buildingName: building.name,
      locationLabel: token?.public_label ?? `${space.floor.label} · ${space.name}`,
      reprint: true,
    },
  };
}
