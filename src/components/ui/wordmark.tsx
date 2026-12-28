import { WORDMARK_GROUP_TRANSFORM, WORDMARK_PATHS, WORDMARK_VIEWBOX } from "@/lib/brand/wordmark";
import { cn } from "@/lib/utils";

/**
 * The approved Tegeeza wordmark (BRAND-001), drawn from the supplied artwork's own path data in
 * the current text colour. It is the product's visible name, so it carries an accessible name.
 * Inline SVG: no extra request, no font. The application symbol stays separate (BrandMark).
 */
export function Wordmark({ className, label = "Tegeeza" }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox={WORDMARK_VIEWBOX}
      role="img"
      aria-label={label}
      focusable="false"
      className={cn("h-5 w-auto shrink-0", className)}
    >
      <g fill="currentColor" transform={WORDMARK_GROUP_TRANSFORM}>
        {WORDMARK_PATHS.map((p) => (
          <path key={p.transform} transform={p.transform} d={p.d} />
        ))}
      </g>
    </svg>
  );
}
