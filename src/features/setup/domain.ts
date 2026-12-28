import type { Database } from "@/lib/supabase/database.types";

/** Pure setup-domain rules shared by pages and actions (unit tested). */

export type SpaceKind = Database["public"]["Enums"]["space_kind"];
export type OccupancyType = Database["public"]["Enums"]["occupancy_type"];

export const SPACE_KINDS = [
  "office",
  "storage",
  "parking",
  "shared_office",
  "meeting_room",
  "common_area",
  "restroom",
  "kitchen",
  "plant_room",
  "other",
] as const satisfies readonly SpaceKind[];

/** Mirrors private.occupancy_type_allowed (DEC-021). null = the space cannot be occupied. */
export function allowedOccupancyType(kind: SpaceKind): OccupancyType | null {
  if (kind === "office" || kind === "storage" || kind === "parking") return "exclusive";
  if (kind === "shared_office" || kind === "meeting_room") return "shared";
  return null;
}

export function isValidTimeZone(value: string): boolean {
  if (value.length < 1 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Today's calendar date (YYYY-MM-DD) in the building's time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export type OccupancyPhase = "current" | "upcoming" | "past";

/** Occupancy periods are [starts_on, ends_on) — ends_on is the first unoccupied day. */
export function occupancyPhase(
  startsOn: string,
  endsOn: string | null,
  today: string,
): OccupancyPhase {
  if (startsOn > today) return "upcoming";
  if (endsOn !== null && endsOn <= today) return "past";
  return "current";
}

/** Formats a stored calendar date for display without shifting it across time zones. */
export function formatDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}
