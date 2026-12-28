"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { can } from "@/features/workspace/permissions";
import { getWorkspace, idSchema, slugSchema, type Workspace } from "@/features/workspace/queries";
import type { ActionState } from "@/lib/action-state";
import { errorMessages, toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { incidents as msg } from "@/messages/sections/incidents";
import { common } from "@/messages/sections/common";

/**
 * Shared incidents (GEN-010 §9–§13). Each action calls ONE database function that checks the
 * caller's building access, locks the incident and the affected tickets, validates eligibility
 * and writes the audit events atomically. Role checks here only give an early, clear message.
 */
async function ctx(formData: FormData): Promise<{ ws: Workspace; base: string } | ActionState> {
  const slug = slugSchema.safeParse(formData.get("org"));
  if (!slug.success) return { status: "error", message: errorMessages.not_found };
  const ws = await getWorkspace(slug.data);
  if (!can(ws.role, "requests.manage"))
    return { status: "error", message: errorMessages.forbidden };
  return { ws, base: `/o/${ws.organization.slug}/incidents` };
}
const isCtx = (v: unknown): v is { ws: Workspace; base: string } =>
  typeof v === "object" && v !== null && "ws" in v;
const fail = (error: unknown, label: string): ActionState => {
  const safe = toSafeError(error, label);
  return { status: "error", message: safe.message, reference: safe.reference };
};
const text = (min: number, max: number) =>
  z.string().trim().min(min, { error: common.required }).max(max, { error: common.tooLong });

export async function createIncident(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const c = await ctx(formData);
  if (!isCtx(c)) return c;
  const building = idSchema.safeParse(formData.get("buildingId"));
  const title = text(3, 120).safeParse(formData.get("title") ?? "");
  const description = z
    .string()
    .trim()
    .max(2000)
    .safeParse(formData.get("description") ?? "");
  const tickets = z.array(idSchema).min(1).max(100).safeParse(formData.getAll("ticketId"));
  if (!title.success)
    return {
      status: "error",
      fieldErrors: { title: title.error.issues[0]?.message ?? common.required },
    };
  if (!building.success || !tickets.success || !description.success)
    return { status: "error", message: msg.needOneBuilding };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("incident_create", {
    p_building_id: building.data,
    p_title: title.data,
    p_description: description.data,
    p_ticket_ids: tickets.data,
  });
  if (error) return fail(error, "incident.create");
  revalidatePath(c.base);
  redirect(`${c.base}/${data}?notice=created`);
}

async function incidentOp(
  formData: FormData,
  label: string,
  notice: string,
  call: (
    s: Awaited<ReturnType<typeof createClient>>,
    id: string,
  ) => PromiseLike<{ error: unknown }>,
): Promise<ActionState> {
  const c = await ctx(formData);
  if (!isCtx(c)) return c;
  const id = idSchema.safeParse(formData.get("incidentId"));
  if (!id.success) return { status: "error", message: errorMessages.not_found };
  const supabase = await createClient();
  const { error } = await call(supabase, id.data);
  revalidatePath(`${c.base}/${id.data}`);
  if (error) return fail(error, label);
  redirect(`${c.base}/${id.data}?notice=${notice}`);
}

export async function setIncidentOwner(_p: ActionState, fd: FormData): Promise<ActionState> {
  const person = z.union([idSchema, z.literal("")]).safeParse(fd.get("personnelId") ?? "");
  if (!person.success) return { status: "error", message: errorMessages.invalid };
  return incidentOp(fd, "incident.owner", "owner", (s, id) =>
    s.rpc("incident_set_owner", {
      p_incident_id: id,
      // Empty clears the owner (the generated type omits null; the function accepts it).
      p_personnel_id: (person.data === "" ? null : person.data) as string,
    }),
  );
}

export async function transitionIncident(_p: ActionState, fd: FormData): Promise<ActionState> {
  const action = z.enum(["start", "reassess", "close"]).safeParse(fd.get("action"));
  if (!action.success) return { status: "error", message: errorMessages.invalid };
  const reason = z
    .string()
    .trim()
    .max(1000)
    .safeParse(fd.get("reason") ?? "");
  if (action.data === "reassess" && (!reason.success || reason.data.length < 3))
    return { status: "error", fieldErrors: { reason: common.required } };
  const notice =
    action.data === "start" ? "started" : action.data === "reassess" ? "reassessed" : "closed";
  return incidentOp(fd, "incident.transition", notice, (s, id) =>
    s.rpc("incident_transition", {
      p_incident_id: id,
      p_action: action.data,
      ...(reason.success && reason.data ? { p_reason: reason.data } : {}),
    }),
  );
}

export async function addIncidentNote(_p: ActionState, fd: FormData): Promise<ActionState> {
  const body = text(1, 2000).safeParse(fd.get("body") ?? "");
  if (!body.success)
    return {
      status: "error",
      fieldErrors: { body: body.error.issues[0]?.message ?? common.required },
    };
  return incidentOp(fd, "incident.note", "note", (s, id) =>
    s.rpc("incident_add_note", { p_incident_id: id, p_body: body.data }),
  );
}

export async function publishIncidentUpdate(_p: ActionState, fd: FormData): Promise<ActionState> {
  const c = await ctx(fd);
  if (!isCtx(c)) return c;
  const id = idSchema.safeParse(fd.get("incidentId"));
  const key = idSchema.safeParse(fd.get("idempotencyKey"));
  const body = text(3, 1000).safeParse(fd.get("body") ?? "");
  if (!id.success || !key.success) return { status: "error", message: errorMessages.not_found };
  if (!body.success)
    return {
      status: "error",
      fieldErrors: { body: body.error.issues[0]?.message ?? common.required },
    };
  const supabase = await createClient();
  // The key is issued with the page: a double-submit or retry of the same form publishes once.
  const { data, error } = await supabase.rpc("incident_publish_update", {
    p_incident_id: id.data,
    p_body: body.data,
    p_key: key.data,
  });
  revalidatePath(`${c.base}/${id.data}`);
  if (error) return fail(error, "incident.publish");
  redirect(`${c.base}/${id.data}?published=${Number(data) || 0}`);
}

export async function resolveIncident(_p: ActionState, fd: FormData): Promise<ActionState> {
  const c = await ctx(fd);
  if (!isCtx(c)) return c;
  const id = idSchema.safeParse(fd.get("incidentId"));
  const note = text(3, 2000).safeParse(fd.get("note") ?? "");
  const tickets = z.array(idSchema).max(100).safeParse(fd.getAll("ticketId"));
  if (!id.success || !tickets.success) return { status: "error", message: errorMessages.not_found };
  if (!note.success)
    return {
      status: "error",
      fieldErrors: { note: note.error.issues[0]?.message ?? common.required },
    };
  const supabase = await createClient();
  const { error } = await supabase.rpc("incident_resolve", {
    p_incident_id: id.data,
    p_note: note.data,
    p_ticket_ids: tickets.data,
  });
  revalidatePath(`${c.base}/${id.data}`);
  if (error) return fail(error, "incident.resolve");
  // Per-report outcomes are recorded in the incident.resolved event and shown by the page.
  redirect(`${c.base}/${id.data}?notice=resolved`);
}

/**
 * Bulk acknowledgment (GEN-013C): the selected linked reports that are still "reported" are
 * acknowledged through the same database transition as a single acknowledgment. The database
 * re-checks every report under its lock and skips (never fails) anything that changed. The key
 * is issued with the page, so a double submit or retry acknowledges once.
 */
export async function acknowledgeLinkedReports(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const c = await ctx(fd);
  if (!isCtx(c)) return c;
  const id = idSchema.safeParse(fd.get("incidentId"));
  const key = idSchema.safeParse(fd.get("idempotencyKey"));
  if (!id.success || !key.success) return { status: "error", message: errorMessages.not_found };
  const tickets = z.array(idSchema).max(50).safeParse(fd.getAll("ticketId"));
  if (!tickets.success) return { status: "error", message: errorMessages.invalid };
  if (tickets.data.length === 0)
    return { status: "error", fieldErrors: { ticketId: msg.ackSelectOne } };
  if (fd.get("confirm") !== "yes")
    return { status: "error", fieldErrors: { confirm: msg.ackConfirmRequired } };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("incident_acknowledge", {
    p_incident_id: id.data,
    p_ticket_ids: [...new Set(tickets.data)],
    p_key: key.data,
  });
  revalidatePath(`${c.base}/${id.data}`);
  if (error) return fail(error, "incident.acknowledge");
  const done = (data ?? []).filter((r) => r.outcome === "acknowledged").length;
  const skipped = (data ?? []).length - done;
  redirect(`${c.base}/${id.data}?acknowledged=${done}&skipped=${skipped}`);
}

export async function linkTicket(_p: ActionState, fd: FormData): Promise<ActionState> {
  const c = await ctx(fd);
  if (!isCtx(c)) return c;
  const id = idSchema.safeParse(fd.get("incidentId"));
  const ref = z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^R-[0-9A-HJKMNP-TV-Z]{6}$/)
    .safeParse(fd.get("reference") ?? "");
  if (!id.success) return { status: "error", message: errorMessages.not_found };
  if (!ref.success) return { status: "error", fieldErrors: { reference: msg.notFoundRef } };
  const supabase = await createClient();
  const { data: ticket } = await supabase
    .from("tickets")
    .select("id")
    .eq("organization_id", c.ws.organization.id)
    .eq("reference", ref.data)
    .maybeSingle();
  if (!ticket) return { status: "error", fieldErrors: { reference: msg.notFoundRef } };
  return incidentOp(fd, "incident.link", "linked", (s, iid) =>
    s.rpc("incident_link", { p_incident_id: iid, p_ticket_id: ticket.id }),
  );
}

export async function unlinkTicket(_p: ActionState, fd: FormData): Promise<ActionState> {
  const ticket = idSchema.safeParse(fd.get("ticketId"));
  const reason = text(3, 500).safeParse(fd.get("reason") ?? "");
  if (!ticket.success) return { status: "error", message: errorMessages.not_found };
  if (!reason.success)
    return {
      status: "error",
      fieldErrors: { reason: reason.error.issues[0]?.message ?? common.required },
    };
  return incidentOp(fd, "incident.unlink", "unlinked", (s, id) =>
    s.rpc("incident_unlink", {
      p_incident_id: id,
      p_ticket_id: ticket.data,
      p_reason: reason.data,
    }),
  );
}
