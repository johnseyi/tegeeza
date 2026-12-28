/**
 * TRACKING-001: tracking links carry the credential in the URL fragment, which browsers never
 * send in a request (`https://<site>/t#trk_…`). The browser exchanges it through POST /t/open
 * (request body); after that DEC-049 applies unchanged (HttpOnly cookie + `/t/v/<handle>`).
 *
 * Pure functions (no I/O), unit tested in tests/unit/tracking-link.test.ts.
 */

export const TRACKING_OPEN_PAGE = "/t";
export const TRACKING_OPEN_ACTION = "/t/open";
const TOKEN = /^trk_[A-Za-z0-9_-]{43}$/;
const TOKEN_ANYWHERE = /trk_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/;

/** The private tracking link shown to the occupant (fragment only; never a path or query). */
export function trackingLink(token: string, siteUrl: string): string {
  if (!TOKEN.test(token)) throw new Error("Not a tracking token");
  return `${new URL(TRACKING_OPEN_PAGE, siteUrl).toString()}#${token}`;
}

/**
 * Reads what a person typed or pasted into the manual form: the code itself, the whole saved link
 * (`…/t#trk_…`), or an older path link (`…/t/trk_…`). Surrounding spaces and line breaks (as
 * copied from messages) are ignored. Returns the token, or null.
 */
export function parseTrackingCode(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  const text = input.replace(/\s+/g, "").slice(0, 512);
  if (TOKEN.test(text)) return text;
  const match = TOKEN_ANYWHERE.exec(text);
  return match ? match[0] : null;
}
