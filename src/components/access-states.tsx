import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { EmptyArt } from "@/components/ui/visuals";
import { m } from "@/messages/en";

/**
 * Access states, as one centred card (server-only: uses the icon set). Rendered both inside the
 * workspace frame and in the public frame (not-found), which adds the brand mark above it.
 */
const card =
  "mx-auto flex w-full max-w-[400px] flex-col items-center rounded-xl bg-surface p-6 text-center shadow-card sm:p-8";

/** Neutral response for unknown or inaccessible resources (never reveals which). */
export function NotFoundOrNoAccess() {
  return (
    <div className={card}>
      <EmptyArt icon="search" />
      <h1 className="mt-2 text-xl leading-7 font-semibold tracking-tight text-balance">
        {m.access.notFoundTitle}
      </h1>
      <p className="mt-2 text-muted-foreground">{m.access.notFoundBody}</p>
      <Link
        href="/workspaces?choose"
        className={buttonVariants({ variant: "secondary", className: "mt-6" })}
      >
        {m.access.backToWorkspaces}
      </Link>
    </div>
  );
}

/** Shown when the user is in the workspace but their role excludes this area. */
export function AccessDenied() {
  return (
    <div role="alert" className={card}>
      <EmptyArt icon="lock" />
      <h1 className="mt-2 text-xl leading-7 font-semibold tracking-tight text-balance">
        {m.access.deniedTitle}
      </h1>
      <p className="mt-2 text-muted-foreground">{m.access.deniedBody}</p>
    </div>
  );
}
