"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { can } from "@/features/workspace/permissions";
import { getWorkspace, idSchema, slugSchema } from "@/features/workspace/queries";
import type { ActionState } from "@/lib/action-state";
import { errorMessages, toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";

/**
 * Tenant-representative answer to a resolution, or a reopen request (GEN-009 §6–§7). The
 * database decides: only representatives of the company the ticket is attributed to, only in
 * the status the page showed. Server actions carry Next.js's own Origin check (CSRF).
 */
const schema = z.object({
  action: z.enum(["confirm", "reject", "request_reopen"]),
  expected: z.enum(["resolved", "closed"]),
  reason: z
    .string()
    .trim()
    .max(1000)
    .transform((v) => (v === "" ? null : v)),
});

export async function companyTicketAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const slug = slugSchema.safeParse(formData.get("org"));
  const ticketId = idSchema.safeParse(formData.get("ticketId"));
  if (!slug.success || !ticketId.success)
    return { status: "error", message: errorMessages.not_found };
  const workspace = await getWorkspace(slug.data);
  if (!can(workspace.role, "company.view"))
    return { status: "error", message: errorMessages.forbidden };
  const parsed = schema.safeParse({
    action: formData.get("action"),
    expected: formData.get("expected"),
    reason: formData.get("reason") ?? "",
  });
  if (!parsed.success) return { status: "error", message: errorMessages.invalid };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("company_ticket_action", {
    p_ticket_id: ticketId.data,
    p_action: parsed.data.action,
    p_expected_status: parsed.data.expected,
    ...(parsed.data.reason ? { p_reason: parsed.data.reason } : {}),
  });
  if (error) {
    const safe = toSafeError(error, "company.action");
    return { status: "error", message: safe.message, reference: safe.reference };
  }
  redirect(
    `/o/${workspace.organization.slug}/company/${ticketId.data}?notice=${data === "done" ? "done" : data === "invalid" ? "invalid" : "stale"}`,
  );
}
