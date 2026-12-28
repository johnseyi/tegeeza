/**
 * Occupant-facing time display (GEN-012 §2): an instant (stored as UTC) shown in the building's
 * configured IANA time zone, with the zone's short name so nobody has to guess. An unknown or
 * missing zone falls back to UTC (labelled), never to the server's own zone.
 */
export function isValidTimeZone(zone: string | null | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function formatOccupantTime(iso: string, zone: string | null | undefined): string {
  const timeZone = isValidTimeZone(zone) ? zone : "UTC";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
    timeZoneName: "short",
  }).format(new Date(iso));
}
