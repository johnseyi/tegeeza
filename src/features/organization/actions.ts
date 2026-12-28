"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { SUPPORTED_LOCALES } from "@/features/organization/locales";
import { isValidTimeZone } from "@/features/setup/domain";
import { can } from "@/features/workspace/permissions";
import { getWorkspace, slugSchema } from "@/features/workspace/queries";
import { type ActionState, fieldErrorsFrom } from "@/lib/action-state";
import { errorMessages, toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

const profileSchema = z.object({
  name: z
    .string({ error: m.common.required })
    .trim()
    .min(1, { error: m.common.required })
    .max(200, { error: m.common.tooLong }),
  timezone: z.string().trim().refine(isValidTimeZone, { error: errorMessages.invalid_timezone }),
  locale: z.enum(SUPPORTED_LOCALES.map((l) => l.value) as [string, ...string[]], {
    error: m.common.invalid,
  }),
});

/**
 * Organisation administrators edit name, time zone and locale. The organisation id comes from
 * the server-resolved workspace (never the form); slug and id are not updatable (column
 * grants + immutability trigger); updated_by is set by the database to the acting user.
 */
export async function updateOrganizationProfile(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const slug = slugSchema.safeParse(formData.get("org"));
  if (!slug.success) return { status: "error", message: errorMessages.not_found };
  const workspace = await getWorkspace(slug.data);
  if (!can(workspace.role, "org.edit"))
    return { status: "error", message: errorMessages.forbidden };

  const parsed = profileSchema.safeParse({
    name: formData.get("name"),
    timezone: formData.get("timezone"),
    locale: formData.get("locale"),
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update(parsed.data)
    .eq("id", workspace.organization.id)
    .select("id");
  if (error) {
    const safe = toSafeError(error, "organization.update");
    return { status: "error", message: safe.message, reference: safe.reference };
  }
  if (!data?.length) return { status: "error", message: errorMessages.not_found };
  revalidatePath(`/o/${workspace.organization.slug}`, "layout");
  return { status: "success", message: m.settings.saved };
}
