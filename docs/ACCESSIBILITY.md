# Accessibility review — WCAG 2.2 AA (GEN-006 §4)

Status (2026-12-10): **automated subset passing; not an accessibility certification.**

## What was checked, and how

The automated checks live in `tests/e2e/a11y.spec.ts` and run in `pnpm test:e2e`
on desktop and Pixel 7. They use the existing Playwright; axe-core was **not**
added (that dependency hasn't been approved).

| WCAG 2.2 criterion | Automated check | Pages |
|---|---|---|
| 1.3.1, 4.1.2, 3.3.2 Names and labels | Every visible input, select, button and link has an accessible name (label, `aria-label` or text) | sign-in, password link, overview, building, tenants, members, settings, new building |
| 2.4.7 Focus visible | Tab through each page: every focused element's computed outline, box-shadow, border, background or underline differs from its unfocused state | same |
| 1.4.3 Contrast (minimum) | Every visible text node: colour and nearest opaque background resolved through a canvas, ratio ≥ 4.5 (≥ 3 for large text), **light and dark colour schemes** | same + dark scheme |
| 2.5.8 Target size (minimum) | Interactive elements ≥ 24×24 CSS px (inline links inside sentences and visually hidden skip links exempt) | same |
| 1.4.10 Reflow | No horizontal scrolling at 320 CSS px width | sign-in + all setup pages |
| 2.4.2, 3.1.1 Title and language | Non-empty `<title>`, `lang="en"` | all |
| 1.3.1 Structure | Exactly one `<main>` and one `<h1>` | all |
| 3.3.1, 4.1.3 Error identification and status messages | Invalid field gets `aria-invalid="true"` and `aria-describedby` pointing at the visible error. Results are announced through `role="status"` regions (also covered across the setup E2E tests). | new building (plus all setup E2E) |
| 2.1.1 Keyboard | Skip link, form completion and submission by keyboard (smoke + setup E2E) | sign-in, setup |

## Findings and fixes

| Finding | Criterion | Fix |
|---|---|---|
| Standalone text links were 17–18 px tall: building names on the overview, space names, "← back" links, "Back to workspaces" | 2.5.8 | All standalone links are now `inline-flex min-h-6` (≥ 24 px). The re-run passes. |
| Ending an occupancy removed its own confirmation (the form unmounts), so nothing was announced (Sprint 003) | 4.1.3 | Page-level announced notice after redirect |
| Forms cleared typed input after a validation error (React 19 form reset) (Sprint 003) | 3.3.1 / 3.3.7 friction | Values preserved except passwords |
| "Suspend access" was a single click (Sprint 003) | 3.3.4 (error prevention) | Explicit confirmation, also enforced on the server |

No contrast, focus-visibility, labelling, reflow or structure failures were
found on the checked pages, in either colour scheme.

## Not covered (manual work still required before pilot)

- Real screen readers (NVDA + Firefox, VoiceOver iOS, TalkBack Android):
  reading order, announcements of `role="status"` updates, and the
  time-zone `<select>` with about 420 options.
- Zoom to 200%/400% at desktop widths, text-spacing overrides (1.4.12),
  orientation, and Windows High Contrast / forced colours.
- Cognitive review of the wording, and 3.3.8 accessible authentication (sign-in
  is email + password with no cognitive test, so it is expected to pass;
  password managers are supported through `autocomplete`).
- Space detail and member detail pages are covered by the functional E2E tests,
  but not yet by the automated audit loop.
- The automated contrast check uses each text node's nearest opaque ancestor
  background. It can't judge text over images or gradients (none exist today).

## Sprint 005 — guest reporting and QR management (GEN-007 §14)

Automated (`tests/e2e/a11y.spec.ts`, desktop + Pixel 7; 14 tests pass):

- Guest form **with validation errors**, review, confirmation, tracking and
  the unavailable page: names, contrast, focus visibility, ≥ 24 px targets,
  one `h1`, `lang`.
- Guest pages reflow at **320 CSS px** without horizontal scrolling.
- **Defect found and fixed:** checkboxes and radio buttons were 20×20 px
  (2.5.8). They're now 24×24 everywhere (guest categories, confirmations,
  building access, reportable flag).

Keyboard (automated, in `guest.spec.ts`): a complete report using **only the
keyboard**:

- Tab reaches the category radios, arrow keys choose, and Tab moves to the
  description.
- Enter on **Review report** moves focus to the "Check your report" heading;
  Tab then Enter sends.
- Focus lands on the "Report received" heading.

Status announcements: review and confirmation headings receive focus. Errors
use `role="alert"`, and copy confirmation uses `role="status"`.

**Not done (honest gaps):**

- No real screen-reader session (VoiceOver, NVDA, TalkBack) was run in this
  environment, and no browser zoom at 200%/400% on desktop. 320 px reflow is
  the automated proxy for 400% zoom.
- These remain pilot prerequisites (TD-A11Y-MANUAL).
- The printed sign's legibility (contrast and size on paper) hasn't been
  tested in print.

## Sprint 006 — maintenance operations (GEN-008 §16)

Target remains WCAG 2.2 AA. **This is not an accessibility certification.**

**Automated** (`tests/e2e/a11y.spec.ts`, desktop and Pixel 7; 21 tests pass in the final run):

- **Pages:** the requests inbox (with results and with no matches), the maintenance
  team, the manager's ticket workspace, the technician's "My work" list and job page.
- **Checks:** accessible names, contrast in **light and dark** schemes, visible focus,
  ≥ 24 px targets, one `h1`/`main`, `lang`.
- **Reflow:** no horizontal scrolling at **320 CSS px** (the 400% zoom equivalent) and
  **640 CSS px** (the 200% zoom equivalent of a 1280 px window) on the inbox, ticket,
  personnel and technician pages.
- **Keyboard only:** a manager acknowledges and assigns a request using Tab, arrow
  keys and Enter.
- **Validation:** a missing resolution note sets `aria-invalid` and links the error
  through `aria-describedby`.
- **Announcements:** success messages are announced in a page-level `role="status"`
  notice, even when the action removes its own form.

**Defect found and fixed:** the Acknowledge and Start work confirmations were lost,
because a successful transition removes the button's form (the same pattern as
Sprint 005's revoke). Every ticket action now redirects with a page-level notice
(DEC-046), and Demo 002 and an accessibility test assert it.

**Design choices relevant to accessibility:**

- **Status and priority:** shown as text plus a shape (●, ◐, ✓, ✕; ▲▲, ▲, –, ▽),
  never colour alone. Priority has a screen-reader prefix.
- **Inbox:** a real `<table>` (caption, column and row headers) on wide screens, and
  a card list with the same content below 768 px. The hidden variant is
  `display:none`, so screen readers never hear both.
- **Timeline:** an ordered list. Visibility is spelled out ("Visible to reporter" /
  "Internal"); retractions are labelled, not only struck through.
- **Explicit actions:** buttons instead of a status dropdown. Destructive cancellation
  needs a reason and a confirmation checkbox.
- **Filters:** a plain GET form (`role="search"`) that works without JavaScript; the
  result count sits in a live region.

**Not done — pilot prerequisites (TD-A11Y-MANUAL):**

- **No real screen-reader session** (VoiceOver, NVDA, TalkBack) was possible in this
  environment. Announcement behaviour is inferred from roles and live regions, not
  heard.
- **Browser zoom** at 200%/400% wasn't run with real zoom. The viewport-width
  equivalents above are the proxy.
- Text-spacing overrides (1.4.12) and forced-colours mode weren't checked.
- A cognitive and wording review of the manager and technician screens is still
  needed.

## Sprint 007 — lifecycle actions, tenant view, lightweight guest page (GEN-009 §14)

**Automated, run** (`tests/e2e/a11y.spec.ts`, desktop and Pixel 7):

- **Pages audited in light and dark:** the lightweight guest form, the same form with
  validation errors, and the tracking page with the "Is the problem fixed?" actions.
  Checks: names, contrast, focus visibility, ≥ 24 px targets, structure. Plus reflow at
  320 CSS px.
- **Defect found and fixed:** the lightweight page's error-summary links were 18 px tall
  (2.5.8). They're now ≥ 28 px; asset version bumped.
- **Keyboard-free forms:** confirmation, "not fixed" and reopen requests work **with
  JavaScript disabled** (E2E `lifecycle.spec.ts`); the outcome is a `role="status"`
  message after the redirect.
- **Lightweight page error handling:**
  - an error summary (`role="alert"`) at the top, linking to each field;
  - the page title is prefixed "Error:";
  - fields carry `aria-invalid` and `aria-describedby`;
  - typed values are kept (E2E `guest-lite.spec.ts`).
- **No modal dialogs** in the product. Confirmations are inline checkbox plus button,
  with the error announced when missing.

**Manual checks — NOT executed in this environment:**

- real screen readers (VoiceOver, TalkBack, NVDA);
- 200%/400% browser zoom;
- text spacing (1.4.12);
- forced colours / high contrast;
- a human keyboard walkthrough of the new pages.

**No requirement is marked passed.** A reproducible procedure for a human tester is in
**docs/ACCESSIBILITY_MANUAL_PROCEDURE.md**. It covers both guest pages, tracking actions,
the manager and technician workspaces and the tenant view. This remains a **pilot
prerequisite** (TD-A11Y-MANUAL).

## Sprint 008 — incidents, lightweight page parity (GEN-010 §15)

**Automated (axe WCAG 2.2 AA subset, focus audit, 320 px reflow), light and dark:** the
incident list, the incident creation page and the incident workspace. Three findings were fixed (two on the incident workspace, one on the
lightweight page):

| Finding | WCAG | Fix |
|---|---|---|
| Incident workspace overflowed horizontally at 320 px (18 px): grid column children didn't shrink | 1.4.10 Reflow | `min-w-0` on the column containers |
| The remaining 1 px overflow: the "Resolve incident and selected reports" button couldn't wrap | 1.4.10 Reflow | That button's label is allowed to wrap |
| Lightweight page: the photo error wasn't programmatically linked to the file input (no `aria-invalid`, no `aria-describedby` to the error) | 1.3.1, 3.3.1 | Same `aria` helper as the other fields |

**Manual checks — NOT executed this sprint.** No real screen reader session (VoiceOver with
a human operator, TalkBack on a device or NVDA) has been run. No system software was
installed (GEN-010 §15). The procedure in ACCESSIBILITY_MANUAL_PROCEDURE.md is unchanged
and remains a pilot blocker (PILOT_READINESS B17). None of these items is marked as passed.

## GEN-013 — redesign re-checked

- `tests/e2e/a11y.spec.ts` 25/25 (light and dark, focus, 320 px reflow, target size). The
  first run caught 22 px guest radio controls; now 24 px inside 52 px tiles.
- Responsive sweep at 320–1920 px (9 widths, 10 pages): no sideways overflow, no clipped text.
- Notices separate info (ⓘ), success (✓) and error (✕); status is always a word plus a symbol.
- **Not performed:** screen-reader, manual zoom, high-contrast and real-device checks on the new
  interface (docs/ACCESSIBILITY_MANUAL_PROCEDURE.md).

