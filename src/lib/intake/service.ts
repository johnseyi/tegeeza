import "server-only";

import { env } from "@/lib/env";
import { deploymentMatches } from "@/lib/intake/deployment";
import { intakeDiagnostic, intakeEnabled, intakeQuery, sqlState } from "@/lib/intake/db";
import { generateToken, hashToken, isToken } from "@/lib/intake/tokens";

export type GuestOutcome =
  | "location_unavailable"
  | "rate_limited"
  | "invalid_category"
  | "invalid_input"
  | "changed_after_send"
  | "invalid_photos"
  | "reporting_unavailable"
  | "unavailable";

const OUTCOME_BY_SQLSTATE: Record<string, GuestOutcome> = {
  IN001: "location_unavailable",
  IN002: "rate_limited",
  IN003: "invalid_category",
  IN004: "invalid_input",
  IN005: "changed_after_send",
  IN006: "invalid_photos",
  IN007: "reporting_unavailable",
};

export type ResolvedLocation = {
  buildingName: string;
  locationLabel: string;
  categories: { key: string; label: string }[];
  /** Building-approved public guidance (GEN-008 §15); null = show the neutral notice. */
  emergency: { message: string; phone: string | null } | null;
};

/**
 * ACTIVATION-001: a valid sign for a building that is not open for online reporting. Only the
 * building's identity and approved emergency guidance are shown; never why (no commercial or
 * technical detail reaches the guest).
 */
export type ClosedLocation = {
  closed: true;
  buildingName: string;
  locationLabel: string;
  emergency: { message: string; phone: string | null } | null;
};

/**
 * null = unavailable (unknown, revoked, malformed, not reportable, or reporting disabled).
 * ClosedLocation = valid sign, but the building is not open for online reporting.
 */
export async function resolveLocation(
  rawToken: string,
): Promise<ResolvedLocation | ClosedLocation | "error" | null> {
  if (!intakeEnabled() || !isToken("loc", rawToken)) return null;
  try {
    const rows = await intakeQuery<{
      availability: string;
      building_name: string | null;
      location_label: string | null;
      categories: { key: string; label: string }[] | null;
      emergency_message: string | null;
      emergency_phone: string | null;
      db_environment: string | null;
    }>(
      `select r.availability, r.building_name, r.location_label, r.categories, r.emergency_message,
              r.emergency_phone, intake.deployment_environment() as db_environment
         from intake.resolve_location($1) r`,
      [hashToken(rawToken)],
    );
    const row = rows[0];
    if (row && !deploymentMatches(env.APP_ENV, row.db_environment)) {
      intakeDiagnostic("intake.resolve", new Error("database environment does not match the app"));
      return "error";
    }
    if (!row || !row.building_name || !row.location_label) return null;
    const emergency = row.emergency_message
      ? { message: row.emergency_message, phone: row.emergency_phone }
      : null;
    if (row.availability === "reporting_unavailable") {
      return {
        closed: true,
        buildingName: row.building_name,
        locationLabel: row.location_label,
        emergency,
      };
    }
    if (row.availability !== "available") return null;
    return {
      buildingName: row.building_name,
      locationLabel: row.location_label,
      categories: row.categories ?? [],
      emergency: row.emergency_message
        ? { message: row.emergency_message, phone: row.emergency_phone }
        : null,
    };
  } catch (error) {
    intakeDiagnostic("intake.resolve", error);
    return "error";
  }
}

export type Photo = { data: Buffer; type: "image/jpeg"; width: number; height: number };

export type SubmitInput = {
  locationToken: string;
  idempotencyKey: string;
  sourceKey: Buffer;
  categoryKey: string;
  description: string;
  name?: string | undefined;
  email?: string | undefined;
  phone?: string | undefined;
  photos: Photo[];
};

export type SubmitResult =
  | { ok: true; reference: string; trackingToken: string; replayed: boolean }
  | { ok: false; outcome: GuestOutcome };

/**
 * Submits one report in ONE database transaction (ticket, event, tracking capability, photos,
 * idempotency record, rate-limit counters). Success is returned only after that commit.
 * A retry with the same idempotency key and content returns the same reference plus a NEW
 * tracking token (the database only keeps hashes), so a lost response is recoverable.
 */
export async function submitReport(input: SubmitInput): Promise<SubmitResult> {
  if (!intakeEnabled() || !isToken("loc", input.locationToken))
    return { ok: false, outcome: "location_unavailable" };
  const trackingToken = generateToken("trk");
  try {
    if (env.APP_ENV === "production") {
      const [d] = await intakeQuery<{ e: string | null }>(
        "select intake.deployment_environment() as e",
        [],
      );
      if (!deploymentMatches(env.APP_ENV, d?.e ?? null)) {
        intakeDiagnostic("intake.submit", new Error("database environment does not match the app"));
        return { ok: false, outcome: "unavailable" };
      }
    }
    const rows = await intakeQuery<{ reference: string; replayed: boolean }>(
      `select reference, replayed from intake.submit_report(
         $1, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10::bytea[], $11::text[], $12::int[], $13::int[])`,
      [
        hashToken(input.locationToken),
        hashToken(trackingToken),
        input.idempotencyKey,
        input.sourceKey,
        input.categoryKey,
        input.description,
        input.name ?? null,
        input.email ?? null,
        input.phone ?? null,
        input.photos.map((p) => p.data),
        input.photos.map((p) => p.type),
        input.photos.map((p) => p.width),
        input.photos.map((p) => p.height),
      ],
    );
    const row = rows[0];
    if (!row) return { ok: false, outcome: "unavailable" };
    return { ok: true, reference: row.reference, trackingToken, replayed: row.replayed };
  } catch (error) {
    const outcome = OUTCOME_BY_SQLSTATE[sqlState(error) ?? ""];
    if (outcome) return { ok: false, outcome };
    intakeDiagnostic("intake.submit", error);
    return { ok: false, outcome: "unavailable" };
  }
}

export type TrackedTicket = {
  reference: string;
  locationLabel: string;
  categoryLabel: string;
  status: string;
  reportedAt: string;
  /** The building's IANA time zone, for display (GEN-012 §2); times stay UTC instants. */
  timeZone: string;
  /** `tenant_confirmed` | `management_reviewed` when closed. */
  closureType: string | null;
  /** A reopen request is waiting for building management. */
  reopenPending: boolean;
  /** Public events only; `to` for status changes, `body` for published updates, `closure` for closures. */
  events: { type: string; at: string; to?: string; body?: string; closure?: string }[];
};

export async function trackTicket(rawToken: string): Promise<TrackedTicket | "error" | null> {
  if (!intakeEnabled() || !isToken("trk", rawToken)) return null;
  try {
    const rows = await intakeQuery<{
      reference: string;
      location_label: string;
      category_label: string;
      status: string;
      reported_at: Date;
      closure_type: string | null;
      reopen_pending: boolean;
      events: { type: string; at: string; to?: string; body?: string; closure?: string }[];
      time_zone: string | null;
    }>(
      "select reference, location_label, category_label, status, closure_type, reported_at, reopen_pending, events, time_zone from intake.track($1)",
      [hashToken(rawToken)],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      reference: row.reference,
      locationLabel: row.location_label,
      categoryLabel: row.category_label,
      status: row.status,
      reportedAt: new Date(row.reported_at).toISOString(),
      timeZone: row.time_zone ?? "UTC",
      closureType: row.closure_type,
      reopenPending: row.reopen_pending,
      events: row.events ?? [],
    };
  } catch (error) {
    intakeDiagnostic("intake.track", error);
    return "error";
  }
}

export type OpenTrackingOutcome = "ok" | "invalid" | "rate_limited" | "error";

/**
 * TRACKING-001: validates a tracking credential posted to /t/open. The database answers "ok" for
 * any valid (not revoked, not expired) credential and counts failed attempts per source.
 */
export async function openTracking(
  rawToken: string,
  sourceHash: Buffer,
): Promise<OpenTrackingOutcome> {
  if (!intakeEnabled() || !isToken("trk", rawToken)) return "invalid";
  try {
    const rows = await intakeQuery<{ outcome: string }>(
      "select intake.open_tracking($1, $2) as outcome",
      [hashToken(rawToken), sourceHash],
    );
    const outcome = rows[0]?.outcome;
    return outcome === "ok" || outcome === "invalid" || outcome === "rate_limited"
      ? outcome
      : "error";
  } catch (error) {
    intakeDiagnostic("intake.open_tracking", error);
    return "error";
  }
}

export const TRACKING_ACTIONS = ["confirm", "reject", "request_reopen"] as const;
export type TrackingAction = (typeof TRACKING_ACTIONS)[number];
export type TrackingActionOutcome =
  "done" | "stale" | "invalid" | "unavailable" | "rate_limited" | "error";

/**
 * Occupant action through the tracking capability (GEN-009 §6–§7): confirm a resolution, reject
 * it with a reason, or request reopening of a closed ticket. The database checks the capability
 * (revocation, expiry), rate-limits per capability, and applies the change only if the ticket is
 * still in the status the page showed (`expectedStatus`), so duplicates and races are safe.
 */
export async function trackingAction(
  rawToken: string,
  action: TrackingAction,
  expectedStatus: string,
  reason: string | null,
): Promise<TrackingActionOutcome> {
  if (!intakeEnabled() || !isToken("trk", rawToken)) return "unavailable";
  try {
    const rows = await intakeQuery<{ outcome: string }>(
      "select intake.tracking_action($1, $2, $3, $4) as outcome",
      [hashToken(rawToken), action, expectedStatus, reason],
    );
    const outcome = rows[0]?.outcome;
    return outcome === "done" ||
      outcome === "stale" ||
      outcome === "invalid" ||
      outcome === "unavailable" ||
      outcome === "rate_limited"
      ? outcome
      : "error";
  } catch (error) {
    intakeDiagnostic("intake.tracking_action", error);
    return "error";
  }
}
