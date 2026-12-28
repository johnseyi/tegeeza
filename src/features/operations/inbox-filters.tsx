"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef } from "react";

/** URL defaults that are never written (the server applies them when absent). */
const DEFAULTS: Record<string, string> = { status: "open", sort: "activity" };

/**
 * The requests inbox filter form with a small progressive enhancement. Without JavaScript it is
 * a plain GET form (its submit button applies the filters). With JavaScript, changing a select
 * applies the filters at once and submitting navigates in place; search runs only on submit
 * (Enter or the button), never per keystroke. Either way the server reads the URL and applies
 * the usual authorisation; nothing is queried from the browser.
 */
export function InboxFilterForm({
  action,
  label,
  values,
  className,
  children,
}: {
  action: string;
  label: string;
  /** Current filter values from the URL, so links (tabs, chips) keep the fields in step. */
  values: Record<string, string>;
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);

  // Fields are uncontrolled; after a navigation that didn't start here, show the new values
  // without remounting (so focus is never lost).
  useEffect(() => {
    const form = ref.current;
    if (!form) return;
    for (const el of Array.from(form.elements)) {
      if (!(el instanceof HTMLSelectElement || el instanceof HTMLInputElement)) continue;
      if (!el.name || el.type === "hidden") continue;
      const next = values[el.name] ?? DEFAULTS[el.name] ?? "";
      if (el.value !== next) el.value = next;
    }
  }, [values]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const qs = new URLSearchParams();
    for (const [name, raw] of new FormData(event.currentTarget)) {
      if (typeof raw !== "string") continue;
      const value = raw.trim();
      if (!value || DEFAULTS[name] === value) continue;
      qs.set(name, value);
    }
    const search = qs.toString();
    router.push(search ? `${action}?${search}` : action);
  }

  function onChange(event: FormEvent<HTMLFormElement>) {
    if (event.target instanceof HTMLSelectElement) event.currentTarget.requestSubmit();
  }

  return (
    <form
      ref={ref}
      method="get"
      action={action}
      role="search"
      aria-label={label}
      onSubmit={onSubmit}
      onChange={onChange}
      className={className}
    >
      {children}
    </form>
  );
}
