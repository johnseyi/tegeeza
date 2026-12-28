import "server-only";

import { endSessionIfRejected, type Workspace } from "@/features/workspace/queries";
import type { TicketPriority, TicketStatus } from "@/features/operations/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";

/**
 * Read side of the Home overview (GEN-013 revision). Every figure is a real count from the
 * `ticket_inbox` view, read as the signed-in user so RLS decides what is visible (organisation
 * admins: every building; building managers: their assigned buildings). Counts use
 * `head: true` so no rows travel; the attention list is bounded.
 */

const FINISHED: TicketStatus[] = ["resolved", "closed", "cancelled"];
const FINISHED_LIST = `(${FINISHED.join(",")})`;

/** Statuses shown in the distribution: everything still in play, plus "resolved". */
export const PIPELINE_STATUSES = [
  "reported",
  "acknowledged",
  "assigned",
  "in_progress",
  "reopened",
  "resolved",
] as const satisfies readonly TicketStatus[];

export type AttentionRow = {
  id: string;
  reference: string;
  status: TicketStatus;
  priority: TicketPriority;
  categoryKey: string;
  categoryLabel: string;
  buildingName: string;
  location: string;
  assigneeName: string | null;
  createdAt: string;
};

export type HomeOverview = {
  open: number;
  urgent: number;
  high: number;
  unassigned: number;
  awaiting: number;
  byStatus: { status: (typeof PIPELINE_STATUSES)[number]; count: number }[];
  byBuilding: { id: string; name: string; open: number }[];
  attention: AttentionRow[];
  /** Any request at all, in any status (decides between "all clear" and "nothing yet"). */
  anyEver: boolean;
};

const ATTENTION_LIMIT = 6;

export async function homeOverview(workspace: Workspace): Promise<HomeOverview> {
  const supabase = await createClient();
  const orgId = workspace.organization.id;
  const count = () =>
    supabase
      .from("ticket_inbox")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId);

  const [open, urgent, high, unassigned, anyEver, buildings, attention, ...statusCounts] =
    await Promise.all([
      count().not("status", "in", FINISHED_LIST),
      count().not("status", "in", FINISHED_LIST).eq("priority", "urgent"),
      count().not("status", "in", FINISHED_LIST).eq("priority", "high"),
      count().not("status", "in", FINISHED_LIST).is("assignee_personnel_id", null),
      count(),
      supabase.from("buildings").select("id, name").eq("organization_id", orgId).order("name"),
      supabase
        .from("ticket_inbox")
        .select(
          "id, reference, status, priority, category_key, category_label, building_name, floor_label, space_name, assignee_name, created_at",
        )
        .eq("organization_id", orgId)
        .not("status", "in", FINISHED_LIST)
        .or("priority.in.(urgent,high),assignee_personnel_id.is.null")
        // ticket_priority orders low < normal < high < urgent: urgent first, then high, then
        // the unassigned rest; oldest first within each priority.
        .order("priority", { ascending: false })
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(ATTENTION_LIMIT),
      ...PIPELINE_STATUSES.map((s) => count().eq("status", s)),
    ]);

  const all = [open, urgent, high, unassigned, anyEver, buildings, attention, ...statusCounts];
  for (const r of all) {
    endSessionIfRejected(r.error);
    if (r.error) throw new Error(toSafeError(r.error, "home.load").message);
  }

  const buildingList = buildings.data ?? [];
  let byBuilding: HomeOverview["byBuilding"] = [];
  if (buildingList.length > 1) {
    const perBuilding = await Promise.all(
      buildingList.map((b) => count().not("status", "in", FINISHED_LIST).eq("building_id", b.id)),
    );
    for (const r of perBuilding) {
      endSessionIfRejected(r.error);
      if (r.error) throw new Error(toSafeError(r.error, "home.buildings").message);
    }
    byBuilding = buildingList.map((b, i) => ({
      id: b.id,
      name: b.name,
      open: perBuilding[i]?.count ?? 0,
    }));
  }

  return {
    open: open.count ?? 0,
    urgent: urgent.count ?? 0,
    high: high.count ?? 0,
    unassigned: unassigned.count ?? 0,
    awaiting: statusCounts[PIPELINE_STATUSES.indexOf("resolved")]?.count ?? 0,
    byStatus: PIPELINE_STATUSES.map((status, i) => ({
      status,
      count: statusCounts[i]?.count ?? 0,
    })),
    byBuilding,
    attention: (attention.data ?? []).map((r) => ({
      id: r.id,
      reference: r.reference,
      status: r.status,
      priority: r.priority,
      categoryKey: r.category_key,
      categoryLabel: r.category_label,
      buildingName: r.building_name,
      location: `${r.floor_label} · ${r.space_name}`,
      assigneeName: r.assignee_name,
      createdAt: r.created_at,
    })),
    anyEver: (anyEver.count ?? 0) > 0,
  };
}

/** Open requests per space in one building, from `tickets` (RLS applies). */
export async function openCountsBySpace(
  workspace: Workspace,
  buildingId: string,
): Promise<Map<string, number>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tickets")
    .select("space_id")
    .eq("organization_id", workspace.organization.id)
    .eq("building_id", buildingId)
    .not("status", "in", FINISHED_LIST)
    .limit(5000);
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "building.openCounts").message);
  const counts = new Map<string, number>();
  for (const r of data ?? []) counts.set(r.space_id, (counts.get(r.space_id) ?? 0) + 1);
  return counts;
}
