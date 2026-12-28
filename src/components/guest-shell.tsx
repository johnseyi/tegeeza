import { BrandMark } from "@/components/ui/visuals";
import { Wordmark } from "@/components/ui/wordmark";
import { m } from "@/messages/en";

/**
 * Minimal frame for guest (no-account) pages: no staff links, no third-party resources. Server
 * component only (the mark is inline SVG rendered to HTML; nothing ships to the browser).
 */
export function GuestShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-app-bar text-app-bar-foreground">
        <div className="mx-auto flex min-h-14 max-w-xl items-center gap-3 px-4 py-2.5">
          <BrandMark className="size-8 shrink-0" />
          {/* Clear space around the wordmark: at least one lowercase letter height (12 px). */}
          <p className="flex items-center gap-3 text-[15px] font-semibold">
            <Wordmark className="h-[18px]" />
            <span aria-hidden="true" className="text-app-bar-muted">
              ·
            </span>
            <span>{m.guest.shellService}</span>
          </p>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-xl flex-1 px-4 py-6 sm:py-8">
        {children}
      </main>
    </div>
  );
}

/**
 * Safety section (GEN-013B): one block, never collapsed. The fixed statement that this service
 * doesn't respond to emergencies always leads (the building's text may not say it); the
 * building's approved guidance follows in regular weight (plain text, never HTML), then its
 * phone number as a call link. No number is ever invented: it appears only if configured.
 */
export function EmergencyNotice({
  guidance,
}: {
  guidance?: { message: string; phone: string | null } | null;
}) {
  return (
    <div
      className="rounded-xl border-l-4 border-warning-foreground bg-surface px-4 py-3.5 text-[15px] leading-6 shadow-card"
      role="note"
    >
      <p className="font-semibold text-warning-foreground">
        <span aria-hidden="true">⚠ </span>
        {m.guest.emergency}
      </p>
      {guidance ? (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-[13px] leading-5 font-semibold text-muted-foreground">
            {m.emergency.fromBuilding}
          </p>
          <p className="mt-0.5 whitespace-pre-wrap break-words">{guidance.message}</p>
          {guidance.phone ? (
            <p>
              {m.emergency.call}{" "}
              <a
                href={`tel:${guidance.phone.replace(/[^0-9+]/g, "")}`}
                className="inline-flex min-h-11 items-center font-semibold text-link underline underline-offset-4"
              >
                {guidance.phone}
              </a>
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
