import { Icon, type IconName } from "@/components/icons";
import { BrandMark, BuildingIllustration } from "@/components/ui/visuals";
import { Wordmark } from "@/components/ui/wordmark";
import { environmentLabel } from "@/lib/environment-label";
import { cn } from "@/lib/utils";
import { m } from "@/messages/en";

/**
 * Frame for signed-out and pre-workspace pages (sign-in, set password, workspace chooser).
 * Server-only (uses the icon set). Two shapes:
 *  - default: the brand mark above one centred column on the canvas;
 *  - `brandPanel`: a split screen. On laptops the left half is a deep-forest panel (framing,
 *    three factual benefits, the building artwork); on phones it collapses to a compact band
 *    above the form.
 */
export function PublicShell({
  children,
  brandPanel = false,
  width = "form",
}: {
  children: React.ReactNode;
  brandPanel?: boolean;
  /** "form" ~400 px (sign-in, passwords); "list" ~480 px (workspace chooser). */
  width?: "form" | "list";
}) {
  const column = (
    <div className="flex min-w-0 flex-1 flex-col">
      <main
        id="main"
        className="flex flex-1 flex-col items-center justify-center px-4 py-8 sm:px-6 sm:py-14 lg:px-12"
      >
        <div className={cn("w-full", width === "list" ? "max-w-[480px]" : "max-w-[400px]")}>
          <BrandMark className={cn("mb-6 size-10", brandPanel && "hidden")} />
          {children}
        </div>
      </main>
      {environmentLabel() ? (
        <footer className="px-4 pb-6 text-center text-xs text-muted-foreground">
          {environmentLabel()}
        </footer>
      ) : null}
    </div>
  );

  if (!brandPanel) return <div className="flex min-h-dvh flex-col bg-background">{column}</div>;

  return (
    <div className="flex min-h-dvh flex-col bg-background lg:grid lg:grid-cols-2">
      <BrandPanel />
      {column}
    </div>
  );
}

const BENEFITS: { icon: IconName; text: string }[] = [
  { icon: "qr", text: m.auth.brandBenefitScan },
  { icon: "clipboard", text: m.auth.brandBenefitAssign },
  { icon: "inProgress", text: m.auth.brandBenefitProgress },
];

function BrandPanel() {
  return (
    <aside
      aria-label={m.auth.brandPanelLabel}
      className="bg-app-bar text-app-bar-foreground lg:sticky lg:top-0 lg:h-dvh"
    >
      {/* Phones and tablets: a compact band. */}
      <div className="flex min-h-16 items-center gap-3 px-4 py-3 sm:px-6 lg:hidden">
        <BrandMark className="size-9 shrink-0" />
        <div className="min-w-0">
          {/* Clear space: at least one lowercase letter height (about 11 px at 18 px). */}
          <Wordmark className="mb-3 h-[18px] text-app-bar-foreground" />
          <p className="text-[13px] leading-5 text-app-bar-muted">{m.auth.brandHeadline}</p>
        </div>
      </div>

      {/* Laptops: the full panel. */}
      <div className="hidden h-full flex-col gap-10 overflow-y-auto px-12 py-12 lg:flex xl:px-16">
        <div className="flex items-center gap-3.5">
          <BrandMark className="size-10 shrink-0" />
          <Wordmark className="h-[22px] text-app-bar-foreground" />
        </div>
        <div className="flex max-w-md flex-col gap-8">
          <div>
            <p className="text-[32px] leading-10 font-semibold tracking-tight text-balance">
              {m.auth.brandHeadline}
            </p>
            <p className="mt-3 text-[15px] leading-6 text-app-bar-muted">{m.auth.brandIntro}</p>
          </div>
          <ul className="flex flex-col gap-4">
            {BENEFITS.map((b) => (
              <li key={b.icon} className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-app-bar-hover text-brand-mark"
                >
                  <Icon name={b.icon} duotone className="size-5" />
                </span>
                <span className="pt-1.5 text-[15px] leading-6">{b.text}</span>
              </li>
            ))}
          </ul>
          <p className="text-[13px] leading-5 text-app-bar-muted">{m.auth.brandOrigin}</p>
        </div>
        <div className="mt-auto max-w-md">
          <BuildingIllustration className="h-auto w-full max-h-[34vh]" />
        </div>
      </div>
    </aside>
  );
}

/** The white card that holds a public page's form or message. */
export function PublicCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-xl bg-surface p-6 shadow-card sm:p-8", className)}>{children}</div>
  );
}

/** Heading block for a public card: the page's h1 and one line under it. */
export function PublicHeading({ title, intro }: { title: string; intro?: React.ReactNode }) {
  return (
    <div>
      <h1 className="text-2xl leading-8 font-semibold tracking-tight">{title}</h1>
      {intro ? <p className="mt-1.5 text-muted-foreground">{intro}</p> : null}
    </div>
  );
}
