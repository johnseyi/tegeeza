import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { env } from "@/lib/env";
import { requireSupabaseConfig } from "@/lib/env-schema";
import { authCookieOptions } from "@/lib/supabase/cookies";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Supabase client bound to the signed-in user's session (publishable key + user JWT).
 * Every query runs as `authenticated` with that user's identity, so RLS applies.
 * There is intentionally no service-role client anywhere in `src/` (enforced by a unit test).
 * Create one per request; never share across requests.
 */
export async function createClient() {
  const { url, publishableKey } = requireSupabaseConfig(env);
  const cookieStore = await cookies();
  return createServerClient<Database>(url, publishableKey, {
    cookieOptions: authCookieOptions(env),
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component, where cookies are read-only. The proxy refreshes
          // the session on every request, so this is safe to ignore.
        }
      },
    },
  });
}

export type AppSupabaseClient = Awaited<ReturnType<typeof createClient>>;
