"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { isRecoveryTokenHash } from "@/features/auth/recovery";
import { requireUser } from "@/features/auth/session";
import { type ActionState, fieldErrorsFrom } from "@/lib/action-state";
import { toSafeError } from "@/lib/errors";
import { safeNextPath } from "@/lib/security/safe-redirect";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

const signInSchema = z.object({
  email: z.email({ error: m.auth.invalidCredentials }).max(320),
  password: z.string().min(1, { error: m.common.required }).max(128),
});

export async function signIn(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  // Same message whether the email is malformed, unknown or the password is wrong: no enumeration.
  if (!parsed.success) return { status: "error", message: m.auth.invalidCredentials };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    if (error.status === 429) return { status: "error", message: m.auth.rateLimited };
    if (error.status && error.status >= 500) {
      toSafeError(error, "auth.signIn");
      return { status: "error", message: m.auth.unavailable };
    }
    return { status: "error", message: m.auth.invalidCredentials };
  }
  redirect(safeNextPath(formData.get("next")));
}

/**
 * Verifies an emailed password link (POST only). Any session already open in this browser is
 * signed out first, so a forwarded link can never silently swap whose account is in use.
 */
export async function confirmRecovery(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const tokenHash = formData.get("token_hash");
  if (typeof tokenHash !== "string" || !isRecoveryTokenHash(tokenHash)) {
    redirect("/sign-in?reason=link-invalid");
  }
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  const { error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
  if (error) redirect("/sign-in?reason=link-invalid");
  redirect("/account/set-password");
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  // 'local' revokes this device's refresh token and clears its cookies.
  await supabase.auth.signOut({ scope: "local" });
  redirect("/sign-in?reason=signed-out");
}

const passwordSchema = z
  .object({
    password: z
      .string()
      .min(12, { error: m.auth.passwordTooShort })
      .max(128, { error: m.auth.passwordTooLong }),
    confirm: z.string(),
  })
  .refine((value) => value.password === value.confirm, {
    error: m.auth.passwordsDiffer,
    path: ["confirm"],
  });

export async function setPassword(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser("/account/set-password");
  // Only a recent emailed-link sign-in may set a password (an open session alone may not).
  if (!user.recentLinkSignIn) return { status: "error", message: m.auth.recoveryRequired };
  const parsed = passwordSchema.safeParse({
    password: formData.get("password"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsFrom(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "weak_password" || error.code === "same_password") {
      return { status: "error", fieldErrors: { password: m.auth.passwordWeak } };
    }
    const safe = toSafeError(error, "auth.setPassword");
    return { status: "error", message: safe.message, reference: safe.reference };
  }
  redirect("/workspaces");
}
