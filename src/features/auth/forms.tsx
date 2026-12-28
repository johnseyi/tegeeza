"use client";

import { Field, FormMessage, Input, SubmitButton } from "@/components/ui/form";
import { confirmRecovery, setPassword, signIn, signOut } from "@/features/auth/actions";
import { useFormAction } from "@/lib/use-form-action";
import { auth } from "@/messages/sections/auth";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { auth } as const;

export function SignInForm({ next }: { next: string }) {
  const [state, action] = useFormAction(signIn, ["password"]);
  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="next" value={next} />
      <Field id="email" label={m.auth.email}>
        {(describedBy) => (
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            inputMode="email"
            spellCheck={false}
            defaultValue={state.values?.email}
            required
            aria-describedby={describedBy}
            className="min-h-10"
          />
        )}
      </Field>
      <Field id="password" label={m.auth.password}>
        {(describedBy) => (
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            aria-describedby={describedBy}
            className="min-h-10"
          />
        )}
      </Field>
      <div className="flex flex-col gap-1">
        <FormMessage state={state} />
        <SubmitButton
          pendingLabel={m.auth.signingIn}
          className="min-h-11 w-full text-[15px] pointer-coarse:min-h-12"
        >
          {m.auth.signIn}
        </SubmitButton>
      </div>
    </form>
  );
}

export function SetPasswordForm() {
  const [state, action] = useFormAction(setPassword, ["password", "confirm"]);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <Field id="password" label={m.auth.newPassword} error={state.fieldErrors?.password}>
        {(describedBy, invalid) => (
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            required
            aria-invalid={invalid}
            aria-describedby={describedBy}
          />
        )}
      </Field>
      <Field id="confirm" label={m.auth.confirmPassword} error={state.fieldErrors?.confirm}>
        {(describedBy, invalid) => (
          <Input
            id="confirm"
            name="confirm"
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={invalid}
            aria-describedby={describedBy}
          />
        )}
      </Field>
      <FormMessage state={state} />
      <SubmitButton pendingLabel={m.auth.savingPassword}>{m.auth.savePassword}</SubmitButton>
    </form>
  );
}

export function ConfirmRecoveryForm({ tokenHash }: { tokenHash: string }) {
  const [state, action] = useFormAction(confirmRecovery, ["token_hash"]);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token_hash" value={tokenHash} />
      <FormMessage state={state} />
      <SubmitButton pendingLabel={m.auth.confirmContinuing}>{m.auth.confirmContinue}</SubmitButton>
    </form>
  );
}

export function SignOutButton({
  onDark = false,
  inMenu = false,
  icon,
}: {
  onDark?: boolean;
  /** A full-width row inside the account menu. */
  inMenu?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <form action={signOut}>
      <SubmitButton
        variant={onDark || inMenu ? "ghost" : "outline"}
        size="sm"
        pendingLabel={m.auth.signingOut}
        className={
          inMenu
            ? "min-h-10 w-full justify-start gap-2.5 px-2.5 text-[13px] font-medium"
            : onDark
              ? "text-app-bar-foreground hover:bg-app-bar-hover focus-visible:ring-app-bar-foreground focus-visible:ring-offset-app-bar"
              : undefined
        }
      >
        {icon}
        {m.auth.signOut}
      </SubmitButton>
    </form>
  );
}
