import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Layout primitives (GEN-013 revision, Polaris-style; docs/DESIGN_SYSTEM.md).
 *  - PageHeader: back link, title with inline meta (badges), one line, actions on the right.
 *  - Section: the card (white, hairline edge, short shadow). Never nest a Section in a Section.
 *  - StatusBadge: a pill, always a word plus a symbol, never colour alone.
 *  - Notice: a banner announced to assistive technology; info (ⓘ), success (✓), error (✕).
 *  - Avatar, StatTile: small visual building blocks (initials, a number with its label).
 * No icons are imported here: this file is also used by client components, and the icon set
 * stays server-side (src/components/ui/visuals.tsx).
 */
export function PageHeader({
  title,
  description,
  actions,
  backLink,
  eyebrow,
  meta,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  backLink?: React.ReactNode;
  eyebrow?: React.ReactNode;
  /** Shown beside the title (status and priority badges). */
  meta?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        {backLink ? (
          <div className="mb-2 text-[13px] font-medium [&_a]:no-underline [&_a]:hover:underline">
            {backLink}
          </div>
        ) : null}
        {eyebrow ? (
          <p className="mb-0.5 text-[13px] font-medium text-muted-foreground">{eyebrow}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-[22px] leading-7 font-semibold tracking-tight break-words lg:text-xl lg:leading-7">
            {title}
          </h1>
          {meta ? <div className="flex flex-wrap items-center gap-1.5">{meta}</div> : null}
        </div>
        {description ? (
          <div className="mt-1 max-w-[72ch] text-muted-foreground">{description}</div>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Section({
  title,
  description,
  children,
  className,
  actions,
  flush = false,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  actions?: React.ReactNode;
  /** Content runs edge to edge (tables, lists with their own row padding). */
  flush?: boolean;
}) {
  const id = `section-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section
      aria-labelledby={id}
      className={cn("overflow-hidden rounded-xl bg-surface shadow-card", className)}
    >
      <div className="flex items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <div className="min-w-0">
          <h2 id={id} className="text-[15px] leading-6 font-semibold">
            {title}
          </h2>
          {description ? (
            <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
      <div className={flush ? "mt-3" : "px-4 pt-3 pb-4 sm:px-5 sm:pb-5"}>{children}</div>
    </section>
  );
}

export function EmptyState({
  title,
  children,
  illustration,
}: {
  title: string;
  children?: React.ReactNode;
  /** A drawing from src/components/ui/visuals.tsx; a quiet default otherwise. */
  illustration?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl bg-surface px-6 py-10 text-center shadow-card">
      {illustration ?? (
        <span
          aria-hidden="true"
          className="mb-1 flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"
        >
          <svg
            viewBox="0 0 24 24"
            className="size-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 7h16M4 12h10M4 17h7" />
          </svg>
        </span>
      )}
      <p className="text-[15px] font-semibold">{title}</p>
      {children ? (
        <div className="max-w-[48ch] text-[13px] leading-5 text-muted-foreground">{children}</div>
      ) : null}
    </div>
  );
}

/** Status shown with text and a symbol, never by colour alone. */
export function StatusBadge({
  tone,
  children,
}: {
  tone: "positive" | "neutral" | "warning";
  children: string;
}) {
  const symbol = tone === "positive" ? "●" : tone === "warning" ? "▲" : "○";
  return (
    <span
      className={cn(
        "inline-flex min-h-[22px] items-center gap-1 rounded-full px-2 text-xs leading-4 font-medium whitespace-nowrap",
        tone === "positive" && "bg-positive text-positive-foreground",
        tone === "warning" && "bg-warning text-warning-foreground",
        tone === "neutral" && "bg-neutral text-neutral-foreground",
      )}
    >
      <span aria-hidden="true" className="text-[9px]">
        {symbol}
      </span>
      {children}
    </span>
  );
}

export function Notice({
  tone,
  title,
  children,
}: {
  tone: "info" | "success" | "error";
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex gap-3 rounded-xl px-4 py-3 shadow-card",
        tone === "error" && "bg-critical text-critical-foreground",
        tone === "success" && "bg-positive text-positive-foreground",
        tone === "info" && "bg-info text-info-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center text-[15px] font-semibold"
      >
        {tone === "error" ? "✕" : tone === "success" ? "✓" : "ⓘ"}
      </span>
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        {children ? <div className="mt-0.5 text-[13px] leading-5">{children}</div> : null}
      </div>
    </div>
  );
}

/**
 * Rare or destructive actions, collapsed. A native <details>: works without JavaScript,
 * keyboard-operable, announced as expanded. Confirmation requirements inside are unchanged.
 */
export function MoreActions({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group overflow-hidden rounded-xl bg-surface shadow-card">
      <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 text-[15px] font-semibold outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5">
        {title}
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-4 text-muted-foreground transition-transform duration-150 ease-out group-open:rotate-180"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="flex flex-col gap-6 border-t border-line px-4 pt-4 pb-5 sm:px-5">
        {children}
      </div>
    </details>
  );
}

/** A titled block inside a card (never a card inside a card). */
export function SubSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {description ? (
        <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{description}</p>
      ) : null}
      <div className="mt-2.5">{children}</div>
    </div>
  );
}

/** Initials in a circle (no photos of people). Decorative unless given a label. */
export function Avatar({
  name,
  size = "md",
  label,
}: {
  name: string;
  size?: "sm" | "md" | "lg";
  label?: string;
}) {
  const initials =
    name
      .replace(/\(.*?\)/g, "")
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "?";
  // A stable tone per name, from the category palette (recognition only).
  const tones = [
    "bg-cat-plumbing text-cat-plumbing-fg",
    "bg-cat-air text-cat-air-fg",
    "bg-cat-lifts text-cat-lifts-fg",
    "bg-cat-doors text-cat-doors-fg",
    "bg-cat-cleaning text-cat-cleaning-fg",
    "bg-cat-pests text-cat-pests-fg",
  ];
  const tone = tones[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % tones.length];
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold tracking-wide",
        size === "sm" && "size-6 text-[10px]",
        size === "md" && "size-8 text-xs",
        size === "lg" && "size-10 text-sm",
        tone,
      )}
    >
      {initials}
    </span>
  );
}

/** A number with its label, for overviews. Only real counts; never a placeholder figure. */
export function StatTile({
  label,
  value,
  hint,
  tone = "neutral",
  href,
}: {
  label: string;
  value: number;
  hint?: string;
  tone?: "neutral" | "critical" | "warning" | "positive" | "info";
  href?: string;
}) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn(
            "size-2 rounded-full",
            tone === "critical" && "bg-critical-foreground",
            tone === "warning" && "bg-warning-foreground",
            tone === "positive" && "bg-positive-foreground",
            tone === "info" && "bg-info-foreground",
            tone === "neutral" && "bg-muted-foreground",
          )}
        />
        {label}
      </span>
      <span className="tabular mt-1 text-[28px] leading-9 font-semibold tracking-tight">
        {value}
      </span>
      {hint ? <span className="text-[13px] text-muted-foreground">{hint}</span> : null}
    </>
  );
  const cls =
    "flex min-w-0 flex-col rounded-xl bg-surface px-4 py-3.5 shadow-card outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return href ? (
    <a href={href} className={cn(cls, "transition-colors hover:bg-muted")}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}
