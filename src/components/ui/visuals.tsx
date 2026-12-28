/**
 * Visual vocabulary (GEN-013 revision). SERVER-SIDE ONLY: imports the icon set, so never import
 * this file from a "use client" component (pass rendered elements as props instead).
 *
 *  - BrandMark: the product mark (abstract building + signal dot; no product name is decided).
 *  - CategoryIcon: a coloured tile per problem category, for recognition at a glance. The
 *    category is always also written in words next to it.
 *  - EmptyArt: the illustration slot for EmptyState.
 *  - BuildingIllustration: the sign-in artwork (hand-drawn here, no stock imagery).
 */
import { Icon, type IconName } from "@/components/icons";
import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" className={className ?? "size-8"}>
      <rect width="32" height="32" rx="8" className="fill-brand-mark" />
      <path
        d="M9.5 24V12.6L16 8.8l6.5 3.8V24"
        fill="none"
        className="stroke-app-bar"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M13.2 15.6h5.6M13.2 19.4h5.6M7.5 24h17"
        fill="none"
        className="stroke-app-bar"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="23.6" cy="8.4" r="3" className="fill-surface stroke-app-bar" strokeWidth="1.6" />
    </svg>
  );
}

const CATEGORY: Record<string, { icon: IconName; tile: string }> = {
  plumbing: { icon: "catPlumbing", tile: "bg-cat-plumbing text-cat-plumbing-fg" },
  electrical: { icon: "catElectrical", tile: "bg-cat-electrical text-cat-electrical-fg" },
  air_conditioning: { icon: "catAirConditioning", tile: "bg-cat-air text-cat-air-fg" },
  lifts: { icon: "catLifts", tile: "bg-cat-lifts text-cat-lifts-fg" },
  doors_windows: { icon: "catDoorsWindows", tile: "bg-cat-doors text-cat-doors-fg" },
  cleaning: { icon: "catCleaning", tile: "bg-cat-cleaning text-cat-cleaning-fg" },
  pest_control: { icon: "catPestControl", tile: "bg-cat-pests text-cat-pests-fg" },
  safety_security: { icon: "catSafetySecurity", tile: "bg-cat-safety text-cat-safety-fg" },
  other: { icon: "catOther", tile: "bg-cat-other text-cat-other-fg" },
};

/** A coloured tile for a problem category key (unknown keys look like "other"). */
export function CategoryIcon({
  category,
  size = "md",
}: {
  category: string | null | undefined;
  size?: "sm" | "md" | "lg";
}) {
  const c = CATEGORY[category ?? ""] ?? CATEGORY.other!;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        size === "sm" && "size-7 rounded-md [&_svg]:size-4",
        size === "md" && "size-9 rounded-lg [&_svg]:size-5",
        size === "lg" && "size-12 rounded-xl [&_svg]:size-7",
        c.tile,
      )}
    >
      <Icon name={c.icon} duotone />
    </span>
  );
}

/** Empty-state illustration: a duotone glyph on a soft disc with two quiet accents. */
export function EmptyArt({ icon }: { icon: IconName }) {
  return (
    <span aria-hidden="true" className="relative mb-2 flex size-20 items-center justify-center">
      <span className="absolute inset-0 rounded-full bg-tonal" />
      <span className="absolute top-1 right-0 size-3 rounded-full bg-tonal-strong" />
      <span className="absolute bottom-2 left-0 size-2 rounded-full bg-tonal-strong" />
      <Icon name={icon} duotone className="relative size-10 text-tonal-foreground" />
    </span>
  );
}

/**
 * Sign-in artwork: a building in section, one window lit where a problem was reported, a phone
 * scanning the sign, and the status travelling back. Decorative; the page says it in words.
 */
export function BuildingIllustration({ className }: { className?: string }) {
  const floors = [0, 1, 2, 3, 4, 5];
  const cols = [0, 1, 2, 3];
  return (
    <svg
      viewBox="0 0 400 320"
      aria-hidden="true"
      focusable="false"
      className={className ?? "h-auto w-full"}
    >
      {/* ground */}
      <ellipse cx="200" cy="292" rx="170" ry="14" className="fill-app-bar-hover" />
      {/* building */}
      <rect x="120" y="58" width="160" height="232" rx="8" className="fill-app-bar-hover" />
      <rect x="120" y="58" width="160" height="16" rx="8" className="fill-app-bar-field" />
      {floors.map((f) =>
        cols.map((c) => {
          const lit = f === 2 && c === 2;
          return (
            <rect
              key={`${f}-${c}`}
              x={136 + c * 34}
              y={88 + f * 32}
              width="24"
              height="18"
              rx="3"
              className={lit ? "fill-brand-mark" : "fill-app-bar-field"}
            />
          );
        }),
      )}
      <rect x="182" y="262" width="36" height="28" rx="3" className="fill-app-bar-field" />
      {/* pin above the lit window */}
      <path
        d="M218 118c0-9 7-16 16-16s16 7 16 16c0 12-16 26-16 26s-16-14-16-26z"
        className="fill-surface"
      />
      <circle cx="234" cy="118" r="6" className="fill-brand-mark" />
      {/* status card */}
      <g>
        <rect x="262" y="70" width="118" height="62" rx="10" className="fill-surface" />
        <rect x="276" y="84" width="50" height="8" rx="4" className="fill-muted-strong" />
        <rect x="276" y="100" width="72" height="14" rx="7" className="fill-positive" />
        <circle cx="286" cy="107" r="3.5" className="fill-positive-foreground" />
        <rect x="294" y="104" width="44" height="6" rx="3" className="fill-positive-foreground" />
      </g>
      {/* phone scanning */}
      <g>
        <rect x="28" y="168" width="78" height="124" rx="14" className="fill-surface" />
        <rect x="36" y="182" width="62" height="96" rx="6" className="fill-muted" />
        {[0, 1, 2].map((r) =>
          [0, 1, 2].map((c) => (
            <rect
              key={`q${r}${c}`}
              x={46 + c * 15}
              y={196 + r * 15}
              width={(r + c) % 2 === 0 ? 11 : 6}
              height={(r + c) % 2 === 0 ? 11 : 6}
              rx="1.5"
              className="fill-app-bar"
            />
          )),
        )}
        <rect x="46" y="252" width="42" height="12" rx="6" className="fill-brand-mark" />
      </g>
      {/* signal from phone to building */}
      <path
        d="M110 196c30-30 60-48 100-62"
        fill="none"
        className="stroke-brand-mark"
        strokeWidth="2.5"
        strokeDasharray="2 8"
        strokeLinecap="round"
      />
    </svg>
  );
}
