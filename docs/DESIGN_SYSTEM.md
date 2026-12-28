# Design System

Status: **GEN-013 revision, implemented** (DEC-067). The console follows **Shopify Polaris's
published design principles** (an admin for people who operate things all day) with this
product's own brand on top: a deep-forest top bar and primary action, a mint mark, and colour
otherwise only where it means something (status, problem category). Icons are **Phosphor**
(vendored), type is **Inter** (self-hosted).

**BRAND-001 (2026-12-14): the product is Tegeeza.**

- Tagline: "Making spaces work better."
- Functional line: "Report. Coordinate. Resolve."
- Origin: "Born in Uganda. Built for better spaces."
- Category: connected building operations platform.

The approved palette (Forest #153D35, Emerald #237B65, Sage #C5DED1, Canvas #F5F6F2, Ink
#202B28) maps onto the existing tokens: primary, ring, tonal-strong, background, foreground. The
existing product symbol is retained.

The approved wordmark (Inter Bold letterforms, outlined; `public/brand/`) is integrated through
`src/components/ui/wordmark.tsx` and `src/lib/brand/wordmark.ts` (path data generated verbatim
from the supplied SVG).

The brand standards (v1.0) govern its
use:

- forest on light, white on forest;
- aspect ratio kept;
- clear space of at least one lowercase letter height;
- the symbol at small sizes;
- no effects or recolouring.

Every brand value is a token.

Source of truth: `src/app/globals.css` (tokens), `src/components/ui/*` (primitives),
`src/components/ui/visuals.tsx` (mark, category tiles, illustrations; server-only),
`src/components/icons.tsx` (icon set; server-only), `src/app/o/[org]/layout.tsx` and
`src/components/workspace-nav.tsx` (frame), `public/guest-lite.css` (lightweight guest page).
Page templates and builder rules: `docs/design/GEN013_REVISION_SPEC.md`. Measurements and
decisions: `docs/design/GEN013_UIUX.md`.

## 1. Experience principles

1. **One obvious next step.** At most one primary (dark) button per screen at rest; the second
   rank is a white bevelled button; the third rank is plain.
2. **Recognise before reading.** Every request carries its category tile (colour + glyph +
   word), its status pill (word + symbol) and, where relevant, an assignee avatar and age.
3. **Real data only.** Overviews and diagrams draw from live requests; no placeholder figures.
4. **Calm surfaces.** Neutral canvas, white cards with a hairline edge; rows inside cards are
   separated by hairlines; never a card inside a card.
5. **Status never by colour alone.** Always a word plus a symbol (● ◐ ○ ✓ ▲ ⚠ ⓘ ✕).
6. **Rare and destructive actions are tucked away, never removed** ("More actions", with every
   confirmation unchanged).
7. **Mobile-first guest reporting** with no JavaScript required; staff pages work on phones
   with a bottom tab bar.
8. **Plain language, no em dashes** (§8).

## 2. Accessibility baseline (WCAG 2.2 AA)

- Text ≥ 4.5:1; field borders and focus rings ≥ 3:1 (field border `#8a938f` on white).
- Targets: 36 px controls with a mouse, 44 to 48 px on touch (`pointer-coarse:`), never under
  24 px; tab-bar cells 64 px.
- Inputs: 14 px on laptops, 16 px on touch (no iOS zoom).
- Visible focus everywhere; labels always visible; hints visible (not placeholder-only).
- Decorative drawings (floor diagram, illustrations) are hidden from assistive technology and
  their information is always also present as text.
- Light and dark themes; sign colours never change with the theme.

## 3. Tokens

| Role | Light | Use |
|---|---|---|
| `background` / `foreground` | `#f1f2f0` / `#1f2523` | Canvas, text |
| `surface`, `muted`, `muted-strong` | `#ffffff`, `#f6f7f5`, `#eceeeb` | Cards, insets/hover, pressed |
| `muted-foreground`, `line` | `#5c6662`, `#e4e6e3` | Secondary text, hairlines |
| `primary` / `primary-hover` | `#153d35` / `#1c4b41` | The one primary action |
| `app-bar`, `app-bar-field`, `app-bar-muted` | `#0f2b25`, `#1d3b34`, `#a9c4b9` | Top bar, its search, its secondary text |
| `sidebar`, `sidebar-hover`, `sidebar-active` | `#e9ebe8`, `#f3f4f2`, `#ffffff` | Laptop navigation |
| `brand-mark` | `#3fae8c` | The mark |
| `tonal*` | sage family | Selected rows and chips |
| `positive`, `warning`, `critical`, `info`, `neutral` (+ `-foreground`) | tint + word | Status pills, notices |
| `cat-*` / `cat-*-fg` | nine pairs | Problem-category tiles |
| `sign-*` | fixed paper colours | Printable QR sign |

Depth: `shadow-card` (hairline edge + short shadow), `shadow-button` (white bevel),
`shadow-button-primary`, `shadow-float` (menus), `shadow-nav-active`. Shape: 8 px controls,
12 px cards. Motion: `--ease-out` `cubic-bezier(0.23, 1, 0.32, 1)`.

Type: Inter variable (self-hosted, Latin subset, 47 KB). Page titles 20 px (22 px on phones),
card titles 15 px semibold, body 14 px on laptops and 15 px on phones, secondary 13 px, stat
values 28 px. Tabular figures throughout.

## 4. Components

| Component | Where | Notes |
|---|---|---|
| `Button` | `ui/button.tsx` | `default` (primary), `secondary`/`outline` (white bevel), `ghost` (plain), `destructive`, `link` |
| `Field`, `Input`, `Select`, `SubmitButton`, `controlClass`, `textareaClass` | `ui/form.tsx` | Label, hint and error wired with `aria-describedby`; textareas grow |
| `PageHeader` | `ui/layout.tsx` | Back link, title, `meta` badges beside the title, actions |
| `Section` | `ui/layout.tsx` | The card; `flush` for edge-to-edge lists |
| `EmptyState` + `EmptyArt` | `ui/layout.tsx`, `ui/visuals.tsx` | Illustrated empty states |
| `StatusBadge`, `TicketStatusBadge`, `PriorityBadge` | `ui/layout.tsx`, `features/operations/ui.tsx` | Word plus symbol |
| `Notice` | `ui/layout.tsx` | info (ⓘ), success (✓), error (✕, `role="alert"`) |
| `Avatar` | `ui/layout.tsx` | Initials only, stable tone per name |
| `StatTile` | `ui/layout.tsx` | A real count with its label, optionally a link to the filtered list |
| `CategoryIcon` | `ui/visuals.tsx` | Coloured duotone tile per category key |
| `BrandMark`, `BuildingIllustration` | `ui/visuals.tsx` | Mark and sign-in artwork (in-repository drawings) |
| `MoreActions`, `SubSection` | `ui/layout.tsx` | Collapsed rare actions; titled block inside a card |
| `Icon` | `components/icons.tsx` | Phosphor regular, or `duotone` for emphasis |

Icons and visuals are server-only: client components receive rendered icons as props, so the
icon set never ships in the browser bundle.

## 5. Frame

- **Top bar** (dark): brand mark, workspace name and role (links to the role's first area),
  request search (roles that can see requests), and the account menu (initials avatar) with
  "Switch workspace" and "Sign out".
- **Laptop:** a light sidebar lists every area the role may use; the current one sits on a
  white raised row with a duotone icon.
- **Phone:** a bottom tab bar with four areas (icon over a word) plus "More" as a sheet. A role
  with one destination gets no bar.
- One navigation landmark and one order on every size, built only from `can()`.

## 6. Page templates

- **Index** (requests, incidents, my work, team, members, tenants): one card with view tabs,
  filters and a hairline-separated resource list; rows are whole-row links with category tile,
  title, place, badges, assignee and age.
- **Detail** (request, incident, task): back link, title with badges, a main column (summary,
  photos, activity timeline) and a 340 px rail led by the next step.
- **Overview** (Home): stat tiles from real counts, "Needs attention", "Requests by status"
  (a bar plus a worded legend), and per-building counts when there is more than one building.
- **Building:** a stacked floor diagram (top floor first; spaces as tiles with occupancy symbol
  and open-request count), then the floors list, then annotated forms.
- **Tracking (occupant):** status band, facts, a five-step progress stepper (an ordered list
  with `aria-current="step"`), published updates and the timeline.
- **Sign-in:** brand panel with mark, headline, three factual lines and illustration on laptops;
  a compact brand band on phones; one centred card with one primary button.

## 7. Motion

| Element | Trigger | Animation | Duration | Easing |
|---|---|---|---|---|
| Buttons | press | `scale(0.98)` | 150 ms | `--ease-out` |
| Rows, nav items, tiles | hover | background colour | 150 ms | `--ease-out` |
| Disclosure chevrons | open | rotate 180° | 150 ms | `--ease-out` |
| Fields | focus | ring and border colour | 150 ms | `--ease-out` |

No page transitions and no animation library; `prefers-reduced-motion` removes all of it.

## 8. Copy standards

- Short, direct, kind. Guests see "report", staff see "request".
- Errors say what happened and what to do next; confirmations say what happens next.
- **No em dash (U+2014) in any user-facing string**; enforced by
  `tests/unit/no-em-dash.test.ts` (DEC-066). Joiners between data use " · ".
- Nothing is cut with "…" except long free text previews in lists (which keep the full text on
  the detail page); names and places wrap.
- All strings live in `src/messages/sections/*` (DEC-013).

## 9. Not decided yet

Formal name and trademark clearance (pending per the brand standards); illustration style
beyond the current set.
