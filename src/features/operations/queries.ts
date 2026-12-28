import "server-only";

import { notFound } from "next/navigation";
import { z } from "zod";

import { endSessionIfRejected, idSchema, type Workspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import type { Database } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

/**
 * Read side of M3 maintenance operations (GEN-008 §6–§13). Every query runs as the signed-in
 * user: RLS and the gated read functions decide what is visible (organisation, assigned
 * buildings, own assignments). Filtering and paging happen in the database; the browser never
 * receives more than one bounded page.
 */

export type TicketStatus = Database["public"]["Enums"]["ticket_status"];
export type TicketPriority = Database["public"]["Enums"]["ticket_priority"];

export const TICKET_STATUSES = [
  "reported",
  "acknowledged",
  "assigned",
  "in_progress",
  "resolved",
  "closed",
  "reopened",
  "cancelled",
] as const satisfies readonly TicketStatus[];
export const PRIORITIES = [
  "urgent",
  "high",
  "normal",
  "low",
] as const satisfies readonly TicketPriority[];
const FINISHED: TicketStatus[] = ["resolved", "closed", "cancelled"];

export const PAGE_SIZE = 25;
const MAX_PAGE = 400; // 10,000 rows; beyond that, narrow the filters

/**
 * Inbox orders. "activity" (latest activity first) is the default and is never written to the
 * URL; every order ends on `id` so paging is deterministic. The text-search path
 * (`inbox_search`, `p_sort`) applies the same three orders with the same tie-breaks.
 */
export const INBOX_SORTS = ["activity", "newest", "priority"] as const;
export type InboxSort = (typeof INBOX_SORTS)[number];

/** Inbox filters from the URL. Anything malformed falls back to the default, never errors. */
export const inboxFilterSchema = z.object({
  status: z.enum(["open", "all", ...TICKET_STATUSES]).catch("open"),
  category: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,39}$/)
    .optional()
    .catch(undefined),
  building: idSchema.optional().catch(undefined),
  priority: z.enum(PRIORITIES).optional().catch(undefined),
  assignee: z
    .union([z.literal("none"), idSchema])
    .optional()
    .catch(undefined),
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .catch(undefined)
    .transform((v) => (v ? v : undefined)),
  page: z.coerce.number().int().min(1).max(MAX_PAGE).catch(1),
  /** Whitelisted; anything else (or the default) means latest activity. */
  sort: z
    .enum(INBOX_SORTS)
    .optional()
    .catch(undefined)
    .transform((v) => (v === "activity" ? undefined : v)),
});
export type InboxFilters = z.infer<typeof inboxFilterSchema>;

export function parseInboxFilters(
  raw: Record<string, string | string[] | undefined>,
): InboxFilters {
  const flat: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(raw)) flat[k] = Array.isArray(v) ? v[0] : v;
  return inboxFilterSchema.parse(flat);
}

/** Search text: lower-case, and strip the characters LIKE and PostgREST treat as wildcards. */
export function searchPattern(q: string): string | null {
  const cleaned = q
    .toLowerCase()
    .replace(/[%_*\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? `%${cleaned}%` : null;
}

/** True when the inbox uses the text-search function (`inbox_search`) rather than the view. */
export function isTextSearch<T extends Pick<InboxFilters, "q">>(
  filters: T,
): filters is T & { q: string } {
  return Boolean(filters.q && searchPattern(filters.q));
}

export type InboxRow = {
  id: string;
  reference: string;
  status: TicketStatus;
  priority: TicketPriority;
  description: string;
  buildingId: string;
  buildingName: string;
  location: string;
  categoryLabel: string;
  /** Category key for the icon; null on the text-search path (the page maps it from the label). */
  categoryKey: string | null;
  assigneeName: string | null;
  createdAt: string;
  lastActivityAt: string;
};

export async function listInbox(
  workspace: Workspace,
  filters: InboxFilters,
): Promise<{ rows: InboxRow[]; hasNext: boolean; offset: number }> {
  const supabase = await createClient();
  const offset = (filters.page - 1) * PAGE_SIZE;
  if (isTextSearch(filters)) {
    // Text search goes through inbox_search: it applies the same building authorisation as the
    // row-security policy explicitly, so the trigram index can be used (RLS can't push a LIKE
    // through to an index: ~800 ms → ~5 ms at 20k tickets, docs/PERFORMANCE.md).
    const { data, error } = await supabase.rpc("inbox_search", {
      p_organization_id: workspace.organization.id,
      p_query: filters.q,
      p_status: filters.status,
      ...(filters.category ? { p_category: filters.category } : {}),
      ...(filters.building ? { p_building: filters.building } : {}),
      ...(filters.priority ? { p_priority: filters.priority } : {}),
      ...(filters.assignee ? { p_assignee: filters.assignee } : {}),
      p_offset: offset,
      p_limit: PAGE_SIZE + 1,
      // Whitelisted again in the database; absent means latest activity.
      p_sort: filters.sort ?? "activity",
    });
    endSessionIfRejected(error);
    if (error) throw new Error(toSafeError(error, "requests.search").message);
    const found = (data ?? []).map((r) => ({
      id: r.id,
      reference: r.reference,
      status: r.status,
      priority: r.priority,
      description: r.description,
      buildingId: r.building_id,
      buildingName: r.building_name,
      location: `${r.floor_label} · ${r.space_name}`,
      categoryLabel: r.category_label,
      categoryKey: null,
      assigneeName: r.assignee_name,
      createdAt: r.created_at,
      lastActivityAt: r.last_activity_at,
    }));
    return { rows: found.slice(0, PAGE_SIZE), hasNext: found.length > PAGE_SIZE, offset };
  }
  let query = supabase
    .from("ticket_inbox")
    .select(
      "id, reference, status, priority, description, building_id, building_name, floor_label, space_name, category_key, category_label, assignee_name, created_at, last_activity_at",
    )
    .eq("organization_id", workspace.organization.id);
  if (filters.status === "open") query = query.not("status", "in", `(${FINISHED.join(",")})`);
  else if (filters.status !== "all") query = query.eq("status", filters.status);
  if (filters.category) query = query.eq("category_key", filters.category);
  if (filters.building) query = query.eq("building_id", filters.building);
  if (filters.priority) query = query.eq("priority", filters.priority);
  if (filters.assignee === "none") query = query.is("assignee_personnel_id", null);
  else if (filters.assignee) query = query.eq("assignee_personnel_id", filters.assignee);
  const pattern = filters.q ? searchPattern(filters.q) : null;
  if (pattern) query = query.like("search_text", pattern);

  // Orders: priority is an enum (low < normal < high < urgent), so descending puts urgent first.
  const ordered =
    filters.sort === "newest"
      ? query.order("created_at", { ascending: false })
      : filters.sort === "priority"
        ? query
            .order("priority", { ascending: false })
            .order("last_activity_at", { ascending: false })
        : query.order("last_activity_at", { ascending: false });

  // One extra row tells us whether a next page exists without counting the whole set.
  const { data, error } = await ordered
    .order("id", { ascending: false })
    .range(offset, offset + PAGE_SIZE);
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "requests.list").message);
  const rows = (data ?? []).map((r) => ({
    id: r.id ?? "",
    reference: r.reference ?? "",
    status: (r.status ?? "reported") as TicketStatus,
    priority: (r.priority ?? "normal") as TicketPriority,
    description: r.description ?? "",
    buildingId: r.building_id ?? "",
    buildingName: r.building_name ?? "",
    location: `${r.floor_label ?? ""} · ${r.space_name ?? ""}`,
    categoryLabel: r.category_label ?? "",
    categoryKey: r.category_key ?? null,
    assigneeName: r.assignee_name,
    createdAt: r.created_at ?? "",
    lastActivityAt: r.last_activity_at ?? "",
  }));
  return { rows: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE, offset };
}

/**
 * Validated photo counts for one page of tickets (read-only, RLS applies; at most PAGE_SIZE ids).
 * Decorative: a failure shows no counts rather than breaking the inbox.
 */
export async function inboxPhotoCounts(
  workspace: Workspace,
  ticketIds: string[],
): Promise<Record<string, number>> {
  if (ticketIds.length === 0) return {};
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ticket_attachments")
    .select("ticket_id")
    .eq("organization_id", workspace.organization.id)
    .eq("status", "validated")
    .in("ticket_id", ticketIds.slice(0, PAGE_SIZE));
  endSessionIfRejected(error);
  const counts: Record<string, number> = {};
  if (error) return counts;
  for (const r of data ?? []) counts[r.ticket_id] = (counts[r.ticket_id] ?? 0) + 1;
  return counts;
}

export async function inboxFilterOptions(workspace: Workspace) {
  const supabase = await createClient();
  const orgId = workspace.organization.id;
  const [categories, buildings, personnel] = await Promise.all([
    supabase
      .from("issue_categories")
      .select("key, label")
      .eq("organization_id", orgId)
      .order("sort_order")
      .order("label"),
    supabase.from("buildings").select("id, name").eq("organization_id", orgId).order("name"),
    supabase
      .from("maintenance_personnel")
      .select("id, display_name")
      .eq("organization_id", orgId)
      .order("display_name"),
  ]);
  for (const r of [categories, buildings, personnel]) {
    endSessionIfRejected(r.error);
    if (r.error) throw new Error(toSafeError(r.error, "requests.options").message);
  }
  return {
    categories: categories.data ?? [],
    buildings: buildings.data ?? [],
    personnel: personnel.data ?? [],
  };
}

export type TimelineEvent = {
  id: number;
  type: string;
  visibility: "public" | "internal";
  at: string;
  actorUserId: string | null;
  actorKind: string;
  data: Record<string, unknown>;
  retracted: { reason: string; at: string } | null;
};

export type TicketDetail = {
  id: string;
  reference: string;
  status: TicketStatus;
  priority: TicketPriority;
  description: string;
  buildingId: string;
  createdAt: string;
  hasContact: boolean;
  closure: { at: string; type: string; byKind: string | null } | null;
  reopenCount: number;
  /** Category key for the icon (null when it can't be read). */
  categoryKey: string | null;
  header: {
    buildingName: string;
    timezone: string;
    floorLabel: string;
    spaceName: string;
    categoryLabel: string;
    assigneePersonnelId: string | null;
    assigneeName: string | null;
  };
  attachments: { id: string }[];
  events: TimelineEvent[];
  actorNames: Record<string, string>;
};

/** One ticket for a manager or (current/former) assignee. RLS decides; otherwise 404. */
export async function getTicket(workspace: Workspace, rawId: string): Promise<TicketDetail> {
  const id = idSchema.safeParse(rawId);
  if (!id.success) notFound();
  const supabase = await createClient();
  const orgId = workspace.organization.id;
  const [ticket, header, attachments, events] = await Promise.all([
    supabase
      .from("tickets")
      .select(
        "id, reference, status, priority, description, building_id, category_id, created_at, has_contact, closed_at, closure_type, closed_by_kind, reopen_count",
      )
      .eq("organization_id", orgId)
      .eq("id", id.data)
      .maybeSingle(),
    supabase.rpc("ticket_header", { p_ticket_id: id.data }).maybeSingle(),
    supabase
      .from("ticket_attachments")
      .select("id")
      .eq("organization_id", orgId)
      .eq("ticket_id", id.data)
      .eq("status", "validated")
      .order("created_at"),
    supabase
      .from("ticket_events")
      .select("id, event_type, visibility, created_at, actor_user_id, actor_kind, data")
      .eq("organization_id", orgId)
      .eq("ticket_id", id.data)
      .order("id")
      .limit(500),
  ]);
  for (const r of [ticket, header, attachments, events]) {
    endSessionIfRejected(r.error);
    if (r.error) throw new Error(toSafeError(r.error, "ticket.get").message);
  }
  if (!ticket.data || !header.data) notFound();

  const raw = events.data ?? [];
  const retractions = new Map<number, { reason: string; at: string }>();
  for (const e of raw) {
    if (e.event_type !== "ticket.event_retracted") continue;
    const d = (e.data ?? {}) as Record<string, unknown>;
    const target = Number(d.event_id);
    if (Number.isFinite(target))
      retractions.set(target, { reason: String(d.reason ?? ""), at: e.created_at });
  }
  const timeline: TimelineEvent[] = raw.map((e) => ({
    id: e.id,
    type: e.event_type,
    visibility: e.visibility,
    at: e.created_at,
    actorUserId: e.actor_user_id,
    actorKind: e.actor_kind,
    data: (e.data ?? {}) as Record<string, unknown>,
    retracted: retractions.get(e.id) ?? null,
  }));

  // Staff and tenant-rep display names for this ticket's history (gated database function:
  // managers of the building and the ticket's assignees). Names survive account suspension.
  const actorNames: Record<string, string> = {};
  const { data: names } = await supabase.rpc("ticket_actor_names", { p_ticket_id: id.data });
  for (const n of names ?? []) if (n.display_name) actorNames[n.user_id] = n.display_name;

  // Category key for the icon only; unreadable means the neutral "other" tile.
  const { data: category } = await supabase
    .from("issue_categories")
    .select("key")
    .eq("organization_id", orgId)
    .eq("id", ticket.data.category_id)
    .maybeSingle();

  const h = header.data;
  const t = ticket.data;
  return {
    id: t.id,
    reference: t.reference,
    status: t.status,
    priority: t.priority,
    description: t.description,
    buildingId: t.building_id,
    createdAt: t.created_at,
    hasContact: Boolean(t.has_contact),
    closure:
      t.closed_at && t.closure_type
        ? { at: t.closed_at, type: t.closure_type, byKind: t.closed_by_kind }
        : null,
    reopenCount: t.reopen_count,
    categoryKey: category?.key ?? null,
    header: {
      buildingName: h.building_name,
      timezone: h.building_timezone,
      floorLabel: h.floor_label,
      spaceName: h.space_name,
      categoryLabel: h.category_label,
      assigneePersonnelId: h.assignee_personnel_id,
      assigneeName: h.assignee_name,
    },
    attachments: attachments.data ?? [],
    events: timeline,
    actorNames,
  };
}

/** Reporter contact: building managers and admins only (database-enforced). */
export async function getReporterContact(ticketId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("ticket_reporter_contact", { p_ticket_id: ticketId })
    .maybeSingle();
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "ticket.contact").message);
  return data;
}

/** Active personnel eligible for the ticket's building (the assignment function re-checks). */
export async function eligiblePersonnel(workspace: Workspace, buildingId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("maintenance_personnel")
    .select(
      "id, display_name, kind, membership_id, company_name, scopes:personnel_building_scopes!inner(building_id)",
    )
    .eq("organization_id", workspace.organization.id)
    .eq("is_active", true)
    .eq("scopes.building_id", buildingId)
    .order("display_name");
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "personnel.eligible").message);
  return (data ?? []).map((p) => ({
    id: p.id,
    name: p.display_name,
    kind: p.kind,
    hasAccount: p.membership_id !== null,
    company: p.company_name,
  }));
}

export type Assignment = {
  ticketId: string;
  reference: string;
  status: TicketStatus;
  priority: TicketPriority;
  categoryLabel: string;
  buildingName: string;
  timezone: string;
  location: string;
  assignedAt: string;
  endedAt: string | null;
  lastActivityAt: string;
};

/** The signed-in user's assignments (gated read function; at most 200, active first). */
export async function myAssignments(workspace: Workspace, includeEnded: boolean) {
  const supabase = await createClient();
  const [list, me] = await Promise.all([
    supabase.rpc("my_assignments", {
      p_organization_id: workspace.organization.id,
      p_include_ended: includeEnded,
    }),
    supabase
      .from("maintenance_personnel")
      .select("id")
      .eq("organization_id", workspace.organization.id)
      .eq("membership_id", workspace.membershipId)
      .maybeSingle(),
  ]);
  for (const r of [list, me]) {
    endSessionIfRejected(r.error);
    if (r.error) throw new Error(toSafeError(r.error, "work.list").message);
  }
  const rows: Assignment[] = (list.data ?? []).map((r) => ({
    ticketId: r.ticket_id,
    reference: r.reference,
    status: r.status,
    priority: r.priority,
    categoryLabel: r.category_label,
    buildingName: r.building_name,
    timezone: r.building_timezone,
    location: `${r.floor_label} · ${r.space_name}`,
    assignedAt: r.assigned_at,
    endedAt: r.ended_at,
    lastActivityAt: r.last_activity_at,
  }));
  return { isPersonnel: Boolean(me.data), rows };
}

/** Whether the signed-in user is the ACTIVE assignee of this ticket. */
export async function isActiveAssignee(workspace: Workspace, ticketId: string) {
  const { rows } = await myAssignments(workspace, false);
  return rows.some((r) => r.ticketId === ticketId);
}

/** Reopen requests for a ticket (managers; RLS). */
export async function reopenRequests(ticketId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ticket_reopen_requests")
    .select("id, requested_by_kind, reason, status, created_at, decided_at, decision_reason")
    .eq("ticket_id", ticketId)
    .order("created_at", { ascending: false })
    .limit(20);
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "ticket.reopen_requests").message);
  return data ?? [];
}

/** Notification states for a ticket (managers; no addresses or content). */
export async function ticketNotifications(ticketId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("ticket_notifications", { p_ticket_id: ticketId });
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "ticket.notifications").message);
  return data ?? [];
}
