"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { can } from "@/features/workspace/permissions";
import { getWorkspace, idSchema, slugSchema } from "@/features/workspace/queries";
import { type ActionState, fieldErrorsFrom } from "@/lib/action-state";
import { errorMessages, toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

/**
 * Building emergency guidance (GEN-008 §15). Organisation admins and the building's assigned
 * managers (enforced by private.building_set_emergency). Plain text only: rendered as text,
 * never HTML. Empty fields clear the guidance and guests see the neutral notice.
 */
const schema = z.object({
  message: z.string().trim().max(500, { error: m.common.tooLong }),
  phone: z
    .string()
    .trim()
    .max(20, { error: m.common.tooLong })
    .refine((v) => v === "" || /^\+?[0-9 ()-]{7,20}$/.test(v), { error: m.personnel.phoneHint }),
});

export async function saveEmergencyGuidance(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const slug = slugSchema.safeParse(formData.get("org"));
  const buildingId = idSchema.safeParse(formData.get("buildingId"));
  if (!slug.success || !buildingId.success)
    return { status: "error", message: errorMessages.not_found };
  const workspace = await getWorkspace(slug.data);
  if (!can(workspace.role, "emergency.manage"))
    return { status: "error", message: errorMessages.forbidden };
  const parsed = schema.safeParse({
    message: formData.get("message") ?? "",
    phone: formData.get("phone") ?? "",
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };
  if (parsed.data.phone && !parsed.data.message) {
    return { status: "error", fieldErrors: { message: m.common.required } };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("building_set_emergency", {
    p_building_id: buildingId.data,
    p_message: parsed.data.message,
    p_phone: parsed.data.phone,
  });
  revalidatePath(`/o/${workspace.organization.slug}/b/${buildingId.data}`);
  if (error) {
    const safe = toSafeError(error, "building.emergency");
    return { status: "error", message: safe.message, reference: safe.reference };
  }
  return {
    status: "success",
    message: parsed.data.message ? m.emergency.saved : m.emergency.cleared,
  };
}
