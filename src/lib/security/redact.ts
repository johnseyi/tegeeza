/**
 * Redaction of bearer tokens before anything is logged, traced or sent to analytics.
 *
 * Strategy (DEC-005, extended in READINESS-001 WP3):
 *  1. Capability URLs: the segment after /r/ and /g/ (location codes, printed on public signs),
 *     /t/ (tracking token, PRIVATE) and /t/v/ (tracking-view handle, usable only with its cookie)
 *     is always replaced.
 *  2. Prefixed tokens (loc_…, trk_…) are replaced wherever they appear in free text, as are
 *     JWTs, Supabase keys, provider API keys (re_…), bearer credentials and connection strings.
 *  3. Query parameters with sensitive names are replaced.
 * Raw tokens must never reach logs; call these helpers at every logging boundary.
 */

export const REDACTED = "[REDACTED]";

// Longest match first: "/t/v/<handle>" keeps "/t/v/" and hides the handle.
const CAPABILITY_PATH = /\/(t\/v|r|g|t)\/[^/?#\s]+/g;
const PREFIXED_TOKEN = /\b(loc|trk)_[A-Za-z0-9_-]{8,}/g;
// JWTs (access/refresh tokens) and Supabase API keys, wherever they appear in free text.
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const SUPABASE_KEY = /\bsb_(secret|publishable)_[A-Za-z0-9_-]{8,}/g;
// Email provider API keys (Resend: re_…), bearer credentials and database connection strings.
const PROVIDER_KEY = /\bre_[A-Za-z0-9_]{8,}/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const CONNECTION_STRING = /\bpostgres(?:ql)?:\/\/[^\s"']+/gi;
const SENSITIVE_PARAMS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "code",
  "key",
  "apikey",
  "secret",
  "password",
  "signature",
]);

/** Redact capability tokens from a path or URL string (absolute or relative). */
export function redactUrl(input: string): string {
  const [beforeHash = "", hash] = splitOnce(input, "#");
  const [path = "", query] = splitOnce(beforeHash, "?");
  const safePath = redactText(
    path.replace(CAPABILITY_PATH, (_m, kind: string) => `/${kind}/${REDACTED}`),
  );
  const safeQuery = query === undefined ? "" : `?${redactQuery(query)}`;
  const safeHash = hash === undefined ? "" : `#${REDACTED}`;
  return `${safePath}${safeQuery}${safeHash}`;
}

/** Redact prefixed tokens from arbitrary text (log messages, error messages). */
export function redactText(input: string): string {
  return input
    .replace(PREFIXED_TOKEN, (_m, prefix: string) => `${prefix}_${REDACTED}`)
    .replace(JWT, REDACTED)
    .replace(SUPABASE_KEY, (_m, kind: string) => `sb_${kind}_${REDACTED}`)
    .replace(CONNECTION_STRING, "[connection-string]")
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(PROVIDER_KEY, `re_${REDACTED}`);
}

function redactQuery(query: string): string {
  return query
    .split("&")
    .map((pair) => {
      const [rawName = "", value] = splitOnce(pair, "=");
      if (value === undefined) return redactText(pair);
      const name = safeDecode(rawName).toLowerCase();
      return SENSITIVE_PARAMS.has(name)
        ? `${rawName}=${REDACTED}`
        : `${rawName}=${redactText(value)}`;
    })
    .join("&");
}

function splitOnce(value: string, separator: string): [string, string | undefined] {
  const index = value.indexOf(separator);
  return index === -1 ? [value, undefined] : [value.slice(0, index), value.slice(index + 1)];
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
