"use client";

import { errorPage } from "@/messages/sections/errorPage";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { errorPage } as const;

/**
 * Last-resort error boundary. Shows a generic message only; Next.js replaces server error
 * messages with a digest in production, and nothing from `error` is rendered here.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="main" className="mx-auto max-w-prose px-4 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">{m.errorPage.title}</h1>
      <p className="mt-3 text-muted-foreground">
        {m.errorPage.body}
        {error.digest ? m.errorPage.reference(error.digest) : ""}.
      </p>
      <button
        type="button"
        onClick={reset}
        className="mt-6 inline-flex min-h-11 items-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
      >
        {m.errorPage.retry}
      </button>
    </main>
  );
}
