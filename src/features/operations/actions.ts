"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { type Capability, can } from "@/features/workspace/permissions";
import { getWorkspace, idSchema, slugSchema, type Workspace } from "@/features/workspace/queries";
import { type ActionState, fieldErrorsFrom } from "@/lib/action-state";
import { errorMessages, toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { type Notice } from "@/features/operations/notices";
import { m } from "@/messages/en";

/**
 * Ticket operations (GEN-008 §7–§13, DEC-046). Each action maps to ONE database function that
 * checks the caller's permission, the current state, building scope and assignment, then writes
 * the change and its audit events in one transaction. The role checks here only give an early,
 * clear message; the database enforces every rule again (and is what the tests target).
 */

type Ctx = { workspace: Workspace; ticketId: string; base: string; from: "requests" | "work" };

async function context(formData: FormData, capabilities: Capability[]): Promise<Ctx | ActionState> {
  const slug = slugSchema.safeParse(formData.get("org"));
  const ticketId = idSchema.safeParse(formData.get("ticketId"));
  if (!slug.success || !ticketId.success)
    return { status: "error", message: errorMessages.not_found };
  const workspace = await getWorkspace(slug.data);
  if (!capabilities.some((c) => can(workspace.role, c))) {
    return { status: "error", message: errorMessages.forbidden };
  }
  const from = formData.get("from") === "work" ? "work" : "requests";
  return { workspace, ticketId: ticketId.data, base: `/o/${workspace.organization.slug}`, from };
}

function isCtx(v: Ctx | ActionState): v is Ctx {
  return "workspace" in v;
}

function refresh(ctx: Ctx) {
  revalidatePath(`${ctx.base}/requests/${ctx.ticketId}`);
  revalidatePath(`${ctx.base}/work/${ctx.ticketId}`);
  revalidatePath(`${ctx.base}/requests`);
  revalidatePath(`${ctx.base}/work`);
}

async function run(
  ctx: Ctx,
  label: string,
  call: (supabase: Awaited<ReturnType<typeof createClient>>) => PromiseLike<{ error: unknown }>,
  notice: Notice,
): Promise<ActionState> {
  const supabase = await createClient();
  const { error } = await call(supabase);
  refresh(ctx); // also after a refusal, so a stale page shows the current state
  if (error) {
    const safe = toSafeError(error, label);
    return { status: "error", message: safe.message, reference: safe.reference };
  }
  // Success is announced by the page (role=status), not by the form: the transition usually
  // removes the form that triggered it (e.g. Acknowledge), which would drop its message.
  redirect(`${ctx.base}/${ctx.from}/${ctx.ticketId}?notice=${notice}`);
}

const MANAGE: Capability[] = ["requests.manage"];
const ACT: Capability[] = ["requests.manage", "work.view"]; // assignee or manager; DB decides

export async function acknowledgeTicket(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  return run(
    ctx,
    "ticket.acknowledge",
    (s) => s.rpc("ticket_acknowledge", { p_ticket_id: ctx.ticketId }),
    "acknowledged",
  );
}

const assignSchema = z.object({
  personnelId: idSchema,
  expected: z.union([idSchema, z.literal("")]).transform((v) => (v === "" ? null : v)),
});

export async function assignTicket(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const parsed = assignSchema.safeParse({
    personnelId: formData.get("personnelId"),
    expected: formData.get("expected") ?? "",
  });
  if (!parsed.success)
    return { status: "error", fieldErrors: { personnelId: m.ticket.assignHint } };
  const { personnelId, expected } = parsed.data;
  return run(
    ctx,
    "ticket.assign",
    (s) =>
      s.rpc("ticket_assign", {
        p_ticket_id: ctx.ticketId,
        p_personnel_id: personnelId,
        // The assignee this page showed. If someone changed it meanwhile, the DB refuses (TK004).
        ...(expected ? { p_expected_personnel_id: expected } : {}),
      }),
    "assigned",
  );
}

/**
 * FIELD-001 on-behalf fields. A manager recording what an assignee without an account reported
 * names the active assignment and the channel; "self" (or nothing) records the manager's own
 * observation. The database re-checks the role and that the assignment is still active.
 */
const CHANNELS = ["phone", "in_person", "other"] as const;
function onBehalf(
  formData: FormData,
): { p_on_behalf_assignment_id: string; p_channel: (typeof CHANNELS)[number] } | null | "missing" {
  const assignment = formData.get("onBehalfAssignment");
  if (assignment === null) return null; // the form offered no on-behalf choice
  const channel = formData.get("channel");
  if (channel === "self") return null;
  const id = idSchema.safeParse(assignment);
  const ch = z.enum(CHANNELS).safeParse(channel);
  if (!id.success || !ch.success) return "missing";
  return { p_on_behalf_assignment_id: id.data, p_channel: ch.data };
}

export async function startWork(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, ACT);
  if (!isCtx(ctx)) return ctx;
  const behalf = onBehalf(formData);
  if (behalf === "missing") return { status: "error", message: m.ticket.onBehalfMissing };
  return run(
    ctx,
    "ticket.start",
    (s) => s.rpc("ticket_start_work", { p_ticket_id: ctx.ticketId, ...(behalf ?? {}) }),
    "started",
  );
}

const coordinationSchema = z.object({
  assignmentId: idSchema,
  kind: z.enum(["instructions_given", "work_accepted", "progress_reported"], {
    error: m.common.required,
  }),
  channel: z.enum(CHANNELS, { error: m.common.required }),
  note: z.string().trim().max(1000, { error: m.common.tooLong }),
});

/** FIELD-001 G2: optional coordination record (managers; internal; no status change). */
export async function recordCoordination(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const parsed = coordinationSchema.safeParse({
    assignmentId: formData.get("assignmentId"),
    kind: formData.get("kind"),
    channel: formData.get("channel"),
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };
  return run(
    ctx,
    "ticket.coordination",
    (s) =>
      s.rpc("ticket_record_coordination", {
        p_ticket_id: ctx.ticketId,
        p_assignment_id: parsed.data.assignmentId,
        p_kind: parsed.data.kind,
        p_channel: parsed.data.channel,
        ...(parsed.data.note ? { p_note: parsed.data.note } : {}),
      }),
    "coordinated",
  );
}

const noteText = (min: number, max: number) =>
  z.string().trim().min(min, { error: m.common.required }).max(max, { error: m.common.tooLong });

export async function resolveTicket(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, ACT);
  if (!isCtx(ctx)) return ctx;
  const note = noteText(3, 2000).safeParse(formData.get("note") ?? "");
  if (!note.success)
    return {
      status: "error",
      fieldErrors: { note: note.error.issues[0]?.message ?? m.common.required },
    };
  const behalf = onBehalf(formData);
  if (behalf === "missing") return { status: "error", message: m.ticket.onBehalfMissing };
  return run(
    ctx,
    "ticket.resolve",
    (s) =>
      s.rpc("ticket_resolve", { p_ticket_id: ctx.ticketId, p_note: note.data, ...(behalf ?? {}) }),
    "resolved",
  );
}

const cancelSchema = z
  .object({
    reason: z.enum(["duplicate", "invalid", "spam", "withdrawn", "other"], {
      error: m.common.required,
    }),
    note: z.string().trim().max(1000, { error: m.common.tooLong }),
    confirm: z.literal("yes", { error: m.common.required }),
  })
  .refine((v) => v.reason !== "other" || v.note.length >= 3, {
    path: ["note"],
    error: m.common.required,
  });

export async function cancelTicket(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const parsed = cancelSchema.safeParse({
    reason: formData.get("reason"),
    note: formData.get("note") ?? "",
    confirm: formData.get("confirmCancel"),
  });
  if (!parsed.success) {
    const fe = fieldErrorsFrom(parsed.error);
    if (fe.confirm) fe.confirmCancel = fe.confirm;
    return { status: "error", fieldErrors: fe };
  }
  const { reason, note } = parsed.data;
  return run(
    ctx,
    "ticket.cancel",
    (s) =>
      s.rpc("ticket_cancel", {
        p_ticket_id: ctx.ticketId,
        p_reason: reason,
        ...(note ? { p_note: note } : {}),
      }),
    "cancelled",
  );
}

export async function setPriority(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const priority = z.enum(["low", "normal", "high", "urgent"]).safeParse(formData.get("priority"));
  if (!priority.success) return { status: "error", fieldErrors: { priority: m.common.required } };
  return run(
    ctx,
    "ticket.priority",
    (s) => s.rpc("ticket_set_priority", { p_ticket_id: ctx.ticketId, p_priority: priority.data }),
    "priority",
  );
}

export async function addNote(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, ACT);
  if (!isCtx(ctx)) return ctx;
  const body = noteText(1, 2000).safeParse(formData.get("body") ?? "");
  if (!body.success)
    return {
      status: "error",
      fieldErrors: { body: body.error.issues[0]?.message ?? m.common.required },
    };
  return run(
    ctx,
    "ticket.note",
    (s) => s.rpc("ticket_add_note", { p_ticket_id: ctx.ticketId, p_body: body.data }),
    "note",
  );
}

export async function proposeUpdate(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, ["work.view"]);
  if (!isCtx(ctx)) return ctx;
  const body = noteText(3, 1000).safeParse(formData.get("body") ?? "");
  if (!body.success)
    return {
      status: "error",
      fieldErrors: { body: body.error.issues[0]?.message ?? m.common.required },
    };
  return run(
    ctx,
    "ticket.propose",
    (s) => s.rpc("ticket_propose_update", { p_ticket_id: ctx.ticketId, p_body: body.data }),
    "proposed",
  );
}

export async function publishUpdate(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const body = noteText(3, 1000).safeParse(formData.get("body") ?? "");
  if (!body.success)
    return {
      status: "error",
      fieldErrors: { body: body.error.issues[0]?.message ?? m.common.required },
    };
  const proposal = z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .safeParse(formData.get("proposalId") || undefined);
  return run(
    ctx,
    "ticket.publish",
    (s) =>
      s.rpc("ticket_publish_update", {
        p_ticket_id: ctx.ticketId,
        p_body: body.data,
        ...(proposal.success && proposal.data ? { p_proposal_event_id: proposal.data } : {}),
      }),
    "published",
  );
}

export async function retractEvent(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const eventId = z.coerce.number().int().positive().safeParse(formData.get("eventId"));
  const reason = noteText(3, 500).safeParse(formData.get("reason") ?? "");
  if (!eventId.success) return { status: "error", message: errorMessages.not_found };
  if (!reason.success)
    return {
      status: "error",
      fieldErrors: { reason: reason.error.issues[0]?.message ?? m.common.required },
    };
  return run(
    ctx,
    "ticket.retract",
    (s) =>
      s.rpc("ticket_retract_event", {
        p_ticket_id: ctx.ticketId,
        p_event_id: eventId.data,
        p_reason: reason.data,
      }),
    "retracted",
  );
}

const reasonText = noteText(3, 1000);

function reasonError(formData: FormData, field = "reason"): ActionState | string {
  const parsed = reasonText.safeParse(formData.get(field) ?? "");
  if (!parsed.success)
    return {
      status: "error",
      fieldErrors: { [field]: parsed.error.issues[0]?.message ?? m.common.required },
    };
  return parsed.data;
}

/** T8: management-reviewed closure of a resolved ticket (reason stays internal). */
export async function closeReviewed(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const reason = reasonError(formData);
  if (typeof reason !== "string") return reason;
  return run(
    ctx,
    "ticket.close_reviewed",
    (s) => s.rpc("ticket_close_reviewed", { p_ticket_id: ctx.ticketId, p_reason: reason }),
    "closed",
  );
}

/** T9 by management: the resolution isn't accepted; the ticket reopens with the same assignee. */
export async function rejectResolution(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const reason = reasonError(formData);
  if (typeof reason !== "string") return reason;
  return run(
    ctx,
    "ticket.reject_resolution",
    (s) => s.rpc("ticket_reject_resolution", { p_ticket_id: ctx.ticketId, p_reason: reason }),
    "rejected",
  );
}

/** T10b: reopen a closed ticket, optionally approving a pending reopen request. */
export async function reopenTicket(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const reason = reasonError(formData);
  if (typeof reason !== "string") return reason;
  const requestId = idSchema.safeParse(formData.get("requestId"));
  return run(
    ctx,
    "ticket.reopen",
    (s) =>
      s.rpc("ticket_reopen", {
        p_ticket_id: ctx.ticketId,
        p_reason: reason,
        ...(requestId.success ? { p_request_id: requestId.data } : {}),
      }),
    "reopened",
  );
}

/** T10c: decline a pending reopen request; the ticket stays closed. */
export async function declineReopen(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  const reason = reasonError(formData);
  if (typeof reason !== "string") return reason;
  const requestId = idSchema.safeParse(formData.get("requestId"));
  if (!requestId.success) return { status: "error", message: errorMessages.not_found };
  return run(
    ctx,
    "ticket.decline_reopen",
    (s) =>
      s.rpc("ticket_decline_reopen", {
        p_ticket_id: ctx.ticketId,
        p_request_id: requestId.data,
        p_reason: reason,
      }),
    "declined",
  );
}

/** Revoke every tracking link for this ticket (existing browser sessions stop working). */
export async function revokeTracking(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await context(formData, MANAGE);
  if (!isCtx(ctx)) return ctx;
  if (formData.get("confirmRevoke") !== "yes") {
    return { status: "error", fieldErrors: { confirmRevoke: m.common.required } };
  }
  return run(
    ctx,
    "ticket.revoke_tracking",
    (s) => s.rpc("ticket_revoke_tracking", { p_ticket_id: ctx.ticketId }),
    "revoked",
  );
}
