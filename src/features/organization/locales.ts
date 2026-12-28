/** Interface languages the product supports (DEC-013). Must match the database constraint. */
export const SUPPORTED_LOCALES = [{ value: "en", label: "English" }] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number]["value"];

/** IANA time zones offered in forms (the database validates against its own list too). */
export function supportedTimeZones(): string[] {
  const zones = Intl.supportedValuesOf("timeZone");
  return zones.includes("UTC") ? zones : ["UTC", ...zones];
}
