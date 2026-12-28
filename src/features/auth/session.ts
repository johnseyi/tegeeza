import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { hasRecentLinkSignIn } from "@/features/auth/recovery";
import { createClient } from "@/lib/supabase/server";

export type SessionUser = {
  id: string;
  email: string | null;
  /** Signed in through an emailed single-use link within the last 15 minutes. */
  recentLinkSignIn: boolean;
};

/**
 * The verified signed-in user for this request, or null.
 * Uses getClaims(), which validates the JWT — never the unverified cookie session.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims || typeof claims.sub !== "string") return null;
  return {
    id: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
    recentLinkSignIn: hasRecentLinkSignIn(claims.amr, Math.floor(Date.now() / 1000)),
  };
});

/** Server-side gate for protected pages and actions. */
export async function requireUser(nextPath: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    redirect(`/sign-in?next=${encodeURIComponent(nextPath)}`);
  }
  return user;
}
