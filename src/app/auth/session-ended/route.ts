import { NextResponse } from "next/server";

import { env } from "@/lib/env";
import { siteUrl } from "@/lib/security/deployment";
import { createClient } from "@/lib/supabase/server";

/**
 * Reached when the database rejects a request because the session was revoked or exceeded
 * its limits (guard.check_request → PT401, DEC-038). Clears this browser's auth cookies so
 * the stale-but-unexpired token cannot keep the user in a redirect loop, then asks them to
 * sign in again.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  const target = siteUrl("/sign-in", env);
  target.searchParams.set("reason", "session-expired");
  return NextResponse.redirect(target, { headers: { "Cache-Control": "no-store" } });
}
