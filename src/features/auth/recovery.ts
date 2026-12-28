/**
 * Password changes require a RECENT sign-in through an emailed single-use link.
 * Supabase records that as an `amr` entry with method "otp" (verified 2026-12-10 against the
 * local stack: a recovery-link sign-in yields [{"method":"otp","timestamp":…}]). A session that
 * was merely left open (password sign-in, or an old link) cannot change the password.
 */
export const RECOVERY_WINDOW_SECONDS = 15 * 60;

export function hasRecentLinkSignIn(
  amr: unknown,
  nowSeconds: number,
  windowSeconds: number = RECOVERY_WINDOW_SECONDS,
): boolean {
  if (!Array.isArray(amr)) return false;
  return amr.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const { method, timestamp } = entry as { method?: unknown; timestamp?: unknown };
    return (
      (method === "otp" || method === "recovery") &&
      typeof timestamp === "number" &&
      timestamp <= nowSeconds + 60 &&
      nowSeconds - timestamp <= windowSeconds
    );
  });
}

/** Shape check for an emailed token hash before it is sent to Auth (never logged). */
export function isRecoveryTokenHash(value: string): boolean {
  return /^[A-Za-z0-9_-]{16,256}$/.test(value);
}
