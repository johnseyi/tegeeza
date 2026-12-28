import { redactText } from "@/lib/security/redact";

/**
 * Application error strategy (GEN-005 §10).
 *
 * - Users see a short message from a fixed catalogue, chosen by a *kind*. Raw database
 *   messages, SQL, schema, table, function, constraint names and hints are never shown.
 * - A known database guard (e.g. "last administrator") is recognised by its SQLSTATE plus a
 *   message fragment and mapped to a plain-language explanation from the catalogue.
 * - Server logs get a diagnostic record: SQLSTATE code and a reference id always; the
 *   redacted database message only outside production. Never tokens, cookies or row data.
 *
 * This covers errors that pass through the application. It does not change what the
 * Supabase Data API returns to a client calling it directly (see ARCHITECTURE §6.12).
 */

export type ErrorKind =
  | "not_found"
  | "forbidden"
  | "duplicate"
  | "occupancy_overlap"
  | "occupancy_kind"
  | "space_kind_change"
  | "last_admin"
  | "self_change"
  | "in_use"
  | "tenant_inactive"
  | "tenant_has_occupancies"
  | "invalid_timezone"
  | "session_ended"
  | "invalid_transition"
  | "not_eligible"
  | "stale"
  | "has_active_work"
  | "invalid"
  | "unavailable"
  | "unknown";

export const errorMessages: Record<ErrorKind, string> = {
  not_found: "We couldn't find that item, or you don't have access to it.",
  forbidden: "You don't have permission to do that.",
  duplicate: "An item with that name already exists here. Choose a different name.",
  occupancy_overlap:
    "That period overlaps an existing occupancy of this space. Check the dates or end the current occupancy first.",
  occupancy_kind:
    "This kind of space can't be occupied that way. Offices, storage and parking are exclusive; shared offices and meeting rooms are shared; other spaces can't be occupied.",
  space_kind_change:
    "This space has current or future occupancies that the new kind wouldn't allow. End them first.",
  last_admin:
    "An organisation must always keep at least one active administrator. Make someone else an administrator first.",
  self_change: "You can't change your own role or status. Ask another administrator.",
  in_use: "This item is linked to other records, so it can't be changed this way.",
  tenant_inactive:
    "This tenant company is marked as former. Mark it as active again before recording or extending an occupancy.",
  tenant_has_occupancies:
    "This company still has current or upcoming occupancies. End them on each space first, then mark the company as former.",
  invalid_timezone: "Choose a time zone from the list.",
  session_ended: "Your session has ended. Sign in again to continue.",
  invalid_transition:
    "This request has changed since you opened it, so that action no longer applies. Refresh to see its current status.",
  not_eligible:
    "That person can't take this request: they're inactive or not eligible for this building.",
  stale:
    "Someone else changed the assignment just now. Refresh the page to see who it's assigned to, then try again.",
  has_active_work: "Reassign this person's active requests before making them inactive.",
  invalid: "Some of the information isn't valid. Check the form and try again.",
  unavailable: "The service is temporarily unavailable. Try again in a moment.",
  unknown: "Something went wrong. Try again, and contact support if it keeps happening.",
};

type DbErrorLike = { code?: unknown; message?: unknown; status?: unknown };

const GUARDS: { code: string; fragment: string; kind: ErrorKind }[] = [
  { code: "23514", fragment: "at least one active administrator", kind: "last_admin" },
  { code: "42501", fragment: "cannot change their own role", kind: "self_change" },
  { code: "23514", fragment: "occupancy is not permitted on a space", kind: "occupancy_kind" },
  {
    code: "23514",
    fragment: "incompatible with its current or future occupancies",
    kind: "space_kind_change",
  },
  { code: "23514", fragment: "tenant company is not active", kind: "tenant_inactive" },
  {
    code: "23514",
    fragment: "tenant company has current or future occupancies",
    kind: "tenant_has_occupancies",
  },
  { code: "23514", fragment: "unknown time zone", kind: "invalid_timezone" },
];

export function classifyError(error: unknown): ErrorKind {
  if (!error || typeof error !== "object") return "unknown";
  const { code, message } = error as DbErrorLike;
  const codeText = typeof code === "string" ? code : "";
  const messageText = typeof message === "string" ? message : "";

  for (const guard of GUARDS) {
    if (codeText === guard.code && messageText.includes(guard.fragment)) return guard.kind;
  }
  switch (codeText) {
    case "PT401": // session revoked or past its limits (guard.check_request, DEC-038)
      return "session_ended";
    // Ticket operations (DEC-046): typed codes raised by the private operation functions.
    case "TK001":
      return "invalid_transition";
    case "TK003":
      return "not_eligible";
    case "TK004":
      return "stale";
    case "TK005":
      return "invalid";
    case "TK006":
      return "has_active_work";
    case "PGRST116": // no (single) row — RLS-filtered or absent; never distinguish the two
      return "not_found";
    case "42501":
      return "forbidden";
    case "23505":
      return "duplicate";
    case "23P01":
      return "occupancy_overlap";
    case "23503":
      return "in_use";
    case "23514":
    case "22P02":
    case "22007":
    case "22008":
    case "23502":
      return "invalid";
    case "PGRST301":
    case "PGRST000":
    case "08000":
    case "08006":
    case "57P01":
      return "unavailable";
    default:
      return "unknown";
  }
}

export type SafeError = { kind: ErrorKind; message: string; reference: string };

function newReference(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Converts any error into a user-safe error and records a restricted diagnostic.
 * `context` must be a static label (e.g. "buildings.create"), never user input.
 */
export function toSafeError(error: unknown, context: string): SafeError {
  const kind = classifyError(error);
  const reference = newReference();
  logDiagnostic(error, context, kind, reference);
  return { kind, message: errorMessages[kind], reference };
}

function logDiagnostic(error: unknown, context: string, kind: ErrorKind, reference: string) {
  // Expected business-rule outcomes are not noise worth logging in production.
  const expected = kind !== "unknown" && kind !== "unavailable";
  // Hosted environments log the same minimal record as production (no error detail).
  const isProduction = ["production", "staging", "preview"].includes(process.env.APP_ENV ?? "");
  if (isProduction && expected) return;

  const code =
    error && typeof error === "object" && typeof (error as DbErrorLike).code === "string"
      ? ((error as DbErrorLike).code as string)
      : undefined;
  const record: Record<string, string> = { context, kind, reference };
  if (code) record.code = code;
  if (!isProduction) {
    const raw =
      error && typeof error === "object" && typeof (error as DbErrorLike).message === "string"
        ? ((error as DbErrorLike).message as string)
        : error instanceof Error
          ? error.message
          : "";
    if (raw) record.detail = redactText(raw).slice(0, 300);
  }
  console.error("[app-error]", JSON.stringify(record));
}
