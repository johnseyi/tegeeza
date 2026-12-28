/**
 * Post-sign-in redirect targets. Only same-origin, allow-listed application paths are accepted;
 * anything else falls back to the default. Prevents open redirects (`//evil`, `/\evil`,
 * `https://evil`, encoded variants, control characters).
 */

export const DEFAULT_AFTER_SIGN_IN = "/workspaces";

const ALLOWED_PREFIXES = ["/workspaces", "/o/", "/account/"] as const;
const MAX_LENGTH = 512;

export function safeNextPath(candidate: unknown, fallback: string = DEFAULT_AFTER_SIGN_IN): string {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.length > MAX_LENGTH) {
    return fallback;
  }
  // Reject control characters and backslashes anywhere (browsers treat `\` like `/`).
  if (/[\u0000-\u001f\u007f\\]/.test(candidate)) return fallback;
  if (!candidate.startsWith("/") || candidate.startsWith("//")) return fallback;

  let decoded: string;
  try {
    decoded = decodeURIComponent(candidate);
  } catch {
    return fallback;
  }
  if (/[\u0000-\u001f\u007f\\]/.test(decoded) || decoded.startsWith("//")) return fallback;

  // Resolve against a dummy origin: the result must stay on that origin and keep the path.
  let url: URL;
  try {
    url = new URL(candidate, "http://app.invalid");
  } catch {
    return fallback;
  }
  if (url.origin !== "http://app.invalid") return fallback;

  const path = url.pathname;
  const allowed =
    path === "/workspaces" || ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix));
  if (!allowed) return fallback;

  return `${url.pathname}${url.search}`;
}
