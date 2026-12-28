import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * Guest capability tokens (DEC-005): purpose prefix + 256 random bits, base64url.
 * Only SHA-256 hashes are ever sent to the database; raw tokens live in the printed QR code
 * (location) or the reporter's link (tracking).
 */
export type TokenPurpose = "loc" | "trk";

const TOKEN_PATTERN: Record<TokenPurpose, RegExp> = {
  loc: /^loc_[A-Za-z0-9_-]{43}$/,
  trk: /^trk_[A-Za-z0-9_-]{43}$/,
};

export function generateToken(purpose: TokenPurpose): string {
  return `${purpose}_${randomBytes(32).toString("base64url")}`;
}

export function isToken(purpose: TokenPurpose, value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN[purpose].test(value);
}

export function hashToken(raw: string): Buffer {
  return createHash("sha256").update(raw, "utf8").digest();
}

/**
 * Rate-limit source key: HMAC-SHA256 of the client address taken ONLY from a header the
 * operator configured as platform-controlled (the platform overwrites it, so clients cannot
 * forge it). Without that configuration no forwarding header is trusted at all — every guest
 * shares the "untrusted" bucket rather than letting attackers choose their own identity.
 * The raw address is never stored or logged.
 */
export function sourceKey(
  headers: Headers,
  config: { trustedHeader?: string | undefined; secret: string },
): Buffer {
  let address = "untrusted";
  if (config.trustedHeader) {
    const value = headers.get(config.trustedHeader)?.split(",")[0]?.trim();
    if (value && value.length <= 64 && /^[0-9a-fA-F:.]+$/.test(value)) address = value;
  }
  return createHmac("sha256", config.secret).update(address).digest();
}
