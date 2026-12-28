"use client";

import * as React from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The kit's field style (exported so every field in the app looks and behaves the same). */
export const controlClass = [
  "block w-full min-h-9 rounded-md border border-field-border bg-field px-3 py-1.5 text-sm text-surface-foreground",
  // touch: 44 px tall and 16 px text (no zoom on iOS)
  "pointer-coarse:min-h-11 pointer-coarse:text-base transition-[box-shadow,border-color] duration-150 ease-out",
  "placeholder:text-muted-foreground",
  "outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring",
  "aria-[invalid=true]:border-destructive disabled:opacity-60",
].join(" ");

/** Multi-line fields: the same style, taller. */
export const textareaClass = `${controlClass} min-h-24 field-sizing-content`;

type FieldProps = {
  id: string;
  label: string;
  hint?: string;
  error?: string | undefined;
  optional?: boolean;
  children: (describedBy: string | undefined, invalid: boolean) => React.ReactNode;
};

/** Label + control + hint + error, wired with aria-describedby / aria-invalid. */
export function Field({ id, label, hint, error, optional, children }: FieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium pointer-coarse:text-sm">
        {label}
        {optional ? <span className="font-normal text-muted-foreground"> (optional)</span> : null}
      </label>
      {hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {children(describedBy, Boolean(error))}
      {error ? (
        <p id={errorId} className="text-sm font-medium text-critical-foreground">
          <span aria-hidden="true">✕ </span>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn(controlClass, className)} {...props} />;
}

export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn(controlClass, "pr-8", className)} {...props} />;
}

/** Submit button that disables itself and announces progress while the action runs. */
export function SubmitButton({
  children,
  pendingLabel,
  variant,
  size,
  className,
  ariaLabel,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  ariaLabel?: string | undefined;
  variant?: "default" | "secondary" | "outline" | "ghost" | "destructive" | "link";
  size?: "default" | "sm";
  className?: string | undefined;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      disabled={pending}
      aria-disabled={pending}
      aria-label={pending ? undefined : ariaLabel}
      variant={variant ?? "default"}
      size={size ?? "default"}
      className={className}
    >
      {pending ? pendingLabel : children}
    </Button>
  );
}

/** Polite live region for the outcome of a form action. */
export function FormMessage({ state }: { state: { status: string; message?: string } }) {
  return (
    <p role="status" aria-live="polite" className="text-sm min-h-5">
      {state.status === "success" && state.message ? (
        <span className="font-medium text-success">
          <span aria-hidden="true">✓ </span>
          {state.message}
        </span>
      ) : null}
      {state.status === "error" && state.message ? (
        <span className="font-medium text-destructive">
          <span aria-hidden="true">✕ </span>
          {state.message}
        </span>
      ) : null}
    </p>
  );
}
