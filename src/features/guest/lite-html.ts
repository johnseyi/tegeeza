import { LITE_BRAND_MARK, LITE_CATEGORY_ICONS } from "@/features/guest/lite-icons";
import "server-only";

import { wordmarkSvg } from "@/lib/brand/wordmark";

import { emergency as emergencyText } from "@/messages/sections/emergency";
import { guest } from "@/messages/sections/guest";
import { lite } from "@/messages/sections/lite";

/**
 * Lightweight guest reporting pages (GEN-009 §3, Option B): server-rendered HTML with no
 * framework runtime. Everything interpolated is escaped. Assets are same-origin static files
 * (no inline script or style), so the page's CSP can be stricter than the app's.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
const e = escapeHtml;

// Bump when public/guest-lite.css or .js changes: the files are cached as immutable.
// Approved wordmark artwork, inline (about 1 KB compressed, no extra request), in the bar text colour.
const LITE_WORDMARK = wordmarkSvg("currentColor", 18);

export const ASSET_VERSION = "12"; // TRACKING-001 open-report page

function shell(title: string, body: string, script = "guest-lite.js"): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${e(title)}</title>
<link rel="stylesheet" href="/guest-lite.css?v=${ASSET_VERSION}">
<script src="/${script}?v=${ASSET_VERSION}" defer></script>
</head>
<body>
<header class="bar"><p class="brand">${LITE_BRAND_MARK}${LITE_WORDMARK}<span aria-hidden="true">·</span><span>${e(guest.shellService)}</span></p></header>
<main id="main">
${body}
</main>
</body>
</html>`;
}

export type LiteLocation = {
  buildingName: string;
  locationLabel: string;
  categories: { key: string; label: string }[];
  emergency: { message: string; phone: string | null } | null;
};

export type LiteValues = {
  idempotencyKey: string;
  category?: string;
  description?: string;
  name?: string;
  email?: string;
  phone?: string;
};

/**
 * One safety section (GEN-013B): the fixed statement first, worded once and never hidden (the
 * building's text may not contain it), then the building's approved guidance in regular weight,
 * then its phone number as a call link. `compact` tightens spacing only, never the content.
 */
function emergency(location: Pick<LiteLocation, "emergency">, compact = false): string {
  const g = location.emergency;
  return `<div class="safety${compact ? " compact" : ""}" role="note"><p class="safety-title"><span aria-hidden="true">⚠ </span>${e(guest.emergency)}</p>${
    g
      ? `<div class="guidance"><p class="label">${e(emergencyText.fromBuilding)}</p><p class="pre">${e(g.message)}</p>${
          g.phone
            ? `<p>${e(lite.call)} <a class="tel" href="tel:${e(g.phone.replace(/[^0-9+]/g, ""))}">${e(g.phone)}</a></p>`
            : ""
        }</div>`
      : ""
  }</div>`;
}

const FIELD_LABEL: Record<string, string> = {
  category: guest.categoryLegend,
  description: guest.description,
  email: lite.emailLabel,
  phone: lite.phoneLabel,
  name: lite.nameLabel,
  photos: guest.photos,
};

export function renderForm(opts: {
  action: string;
  location: LiteLocation;
  values: LiteValues;
  photosEnabled: boolean;
  errors?: { fields: string[]; message?: string; photosDropped?: boolean };
}): string {
  const { location, values, errors } = opts;
  const invalid = new Set(errors?.fields ?? []);
  const err = (field: string, text: string) =>
    invalid.has(field)
      ? `<p class="error" id="${field}-error"><span aria-hidden="true">✕ </span>${e(text)}</p>`
      : "";
  const aria = (field: string, hint?: string) =>
    `${invalid.has(field) ? ' aria-invalid="true"' : ""}${
      invalid.has(field) || hint
        ? ` aria-describedby="${[hint, invalid.has(field) ? `${field}-error` : ""].filter(Boolean).join(" ")}"`
        : ""
    }`;
  const summary = errors
    ? `<div class="summary" role="alert" aria-labelledby="summary-title"><h2 id="summary-title">${e(lite.errorTitle)}</h2>${
        errors.message ? `<p>${e(errors.message)}</p>` : ""
      }${errors.photosDropped ? `<p>${e(lite.photosAgain)}</p>` : ""}${
        errors.fields.length
          ? `<ul>${errors.fields
              .map(
                (f) =>
                  `<li><a href="#${f === "category" ? `cat-${location.categories[0]?.key ?? ""}` : f}">${e(FIELD_LABEL[f] ?? f)}</a></li>`,
              )
              .join("")}</ul>`
          : ""
      }</div>`
    : "";
  const radios = location.categories
    .map(
      (c) =>
        `<label class="choice"><input type="radio" name="category" id="cat-${e(c.key)}" value="${e(c.key)}" required${
          values.category === c.key ? " checked" : ""
        }> <span class="cat cat-${LITE_CATEGORY_ICONS[c.key] ? e(c.key) : "other"}">${LITE_CATEGORY_ICONS[c.key] ?? LITE_CATEGORY_ICONS.other}</span><span>${e(c.label)}</span></label>`,
    )
    .join("");
  const photos = opts.photosEnabled
    ? `<div class="field"><label for="photos">${e(guest.photos)} <span class="muted">(${e(lite.optional)})</span></label>
<p class="hint" id="photos-hint">${e(lite.photosHint)}</p>
<input type="file" id="photos" name="photos" accept="image/jpeg,image/png,image/webp" multiple data-max="3"${aria("photos", "photos-hint")}>
${err("photos", lite.photosError)}</div>`
    : "";
  return shell(
    `${errors ? `${lite.errorPrefix} ` : ""}${guest.pageTitle}`,
    `<h1>${e(guest.pageTitle)}</h1>
${summary}
<div class="card"><p class="muted">${e(guest.locationIntro)}</p><p class="place">${e(location.buildingName)}</p><p class="strong">${e(location.locationLabel)}</p></div>
${emergency(location)}
<form method="post" action="${e(opts.action)}" enctype="multipart/form-data" novalidate data-lite-form${(["sending", "sendingSlow", "stopped", "unknownOutcome", "resumed"] as const).map((k) => ` data-msg-${k.toLowerCase()}="${e(lite[k])}"`).join("")}>
<input type="hidden" name="idempotencyKey" value="${e(values.idempotencyKey)}">
<fieldset class="field"${invalid.has("category") ? ' aria-describedby="category-error"' : ""}><legend>${e(guest.categoryLegend)}</legend>${err("category", lite.categoryError)}<div class="choices">${radios}</div></fieldset>
<div class="field"><label for="description">${e(guest.description)}</label>
<p class="hint" id="description-hint">${e(lite.descriptionHint)}</p>${err("description", lite.descriptionError)}
<textarea id="description" name="description" rows="5" minlength="3" maxlength="2000" required${aria("description", "description-hint")}>${e(values.description ?? "")}</textarea></div>
${photos}
<fieldset class="field group"><legend>${e(lite.contactLegend)} <span class="muted">(${e(lite.optional)})</span></legend>
<p class="hint" id="contact-hint">${e(guest.contactHint)}</p>
<label for="name">${e(lite.nameLabel)}</label><input id="name" name="name" autocomplete="name" maxlength="120" value="${e(values.name ?? "")}"${aria("name")}>${err("name", lite.nameError)}
<label for="email">${e(lite.emailLabel)}</label><input id="email" name="email" type="email" autocomplete="email" maxlength="254" value="${e(values.email ?? "")}"${aria("email", "contact-hint")}>${err("email", lite.emailError)}
<label for="phone">${e(lite.phoneLabel)}</label><input id="phone" name="phone" type="tel" autocomplete="tel" maxlength="20" value="${e(values.phone ?? "")}"${aria("phone")}>${err("phone", lite.phoneError)}
</fieldset>
<p class="muted">${e(lite.sendNote)}</p>
<div class="notice" role="alert" data-send-notice hidden></div>
<button type="submit" class="primary">${e(lite.send)}</button>
<div class="sending card" data-sending hidden><p role="status" data-sending-status></p><progress max="100" value="0" aria-label="${e(lite.progressLabel)}" data-progress></progress> <button type="button" class="secondary" data-stop>${e(lite.stop)}</button></div>
</form>`,
  );
}

export function renderConfirmation(opts: {
  reference: string;
  /** The private fragment link (`…/t#trk_…`) shown for saving and copying. */
  trackingUrl: string;
  /** The raw credential, for the one-tap native form (TRACKING-001 C1). */
  trackingToken: string;
  location: LiteLocation;
}): string {
  // "Open tracking page" is a native form post (works without JavaScript): the credential goes in
  // the request body to /t/open, never in a path or query string.
  return shell(
    lite.receivedTitle,
    `<h1>✓ ${e(lite.receivedTitle)}</h1>
<p>${e(lite.receivedIntro)}</p>
<div class="card ref"><p class="muted">${e(lite.reference)}</p><p class="reference" data-testid="reference">${e(opts.reference)}</p></div>
<div class="card"><h2>${e(lite.followTitle)}</h2><p class="muted">${e(lite.followHint)}</p>
<p class="link" data-testid="tracking-url">${e(opts.trackingUrl)}</p>
<form class="actions" method="post" action="/t/open" data-testid="open-tracking-form"><input type="hidden" name="code" value="${e(opts.trackingToken)}"><button type="submit" class="primary">${e(lite.openTracking)}</button> <button type="button" class="secondary" data-copy="${e(opts.trackingUrl)}" hidden>${e(lite.copy)}</button></form>
<p class="muted" role="status" data-copy-status></p></div>
${emergency(opts.location, true)}`,
  );
}

/**
 * TRACKING-001: the page behind every private tracking link (`/t#trk_…`). The same HTML for
 * everyone; it never contains a credential. With JavaScript, /tracking-open.js reads the fragment,
 * removes it from the address bar and history entry, and posts it to /t/open (retrying on a
 * network failure, credential kept in memory only). Without JavaScript the fragment can't be
 * read, so the accessible form below is the way in: paste the saved link or code.
 */
export function renderTrackingOpen(
  opts: {
    message?: "invalid" | "rate_limited" | "unavailable" | "retired";
  } = {},
): string {
  const messages = {
    invalid: lite.openInvalid,
    rate_limited: lite.openRateLimited,
    unavailable: lite.openUnavailable,
    retired: lite.linkRetired,
  } as const;
  const message = opts.message ? messages[opts.message] : null;
  const isError = opts.message === "invalid" || opts.message === "rate_limited";
  return shell(
    lite.openTitle,
    `<h1>${e(lite.openTitle)}</h1>
<div class="card" data-opening hidden><p role="status" aria-live="polite" data-opening-status>${e(lite.opening)}</p>
<p data-opening-failed hidden><span class="notice">${e(lite.openFailed)}</span> <button type="button" class="primary" data-retry>${e(lite.retry)}</button></p></div>
${message ? `<div class="notice" id="open-message" role="${isError ? "alert" : "status"}" data-testid="open-message">${e(message)}</div>` : ""}
<p class="muted" data-no-script-note>${e(lite.openNoScript)}</p>
<form class="card" method="post" action="/t/open" data-open-form novalidate>
<p>${e(lite.openIntro)}</p>
<label for="tracking-code">${e(lite.codeLabel)}</label>
<p class="muted" id="tracking-code-hint">${e(lite.codeHint)}</p>
<input id="tracking-code" name="entered" type="text" inputmode="url" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="512" aria-describedby="tracking-code-hint${message ? " open-message" : ""}"${isError ? ' aria-invalid="true"' : ""}>
<input type="hidden" name="code" value="">
<p class="actions"><button type="submit" class="primary">${e(lite.openSubmit)}</button></p>
</form>`,
    "tracking-open.js",
  );
}

/**
 * ACTIVATION-001: a valid sign for a building that is not open for online reporting. Building
 * identity and its approved emergency guidance only; no reason, status or technical detail.
 * `notSent` adds a plain statement when the person had just pressed Send.
 */
export function renderReportingClosed(opts: {
  location: Pick<LiteLocation, "buildingName" | "locationLabel" | "emergency">;
  notSent?: boolean;
}): string {
  const l = opts.location;
  return shell(
    guest.reportingClosedTitle,
    `<h1>${e(guest.reportingClosedTitle)}</h1>
${opts.notSent ? `<p role="status"><strong>${e(guest.reportingClosedNotSent)}</strong></p>` : ""}
<div class="card"><p class="muted">${e(guest.reportingClosedLocationIntro)}</p><p class="place">${e(l.buildingName)}</p><p class="strong">${e(l.locationLabel)}</p></div>
<p>${e(guest.reportingClosedBody)}</p>
<p>${e(guest.reportingClosedTracking)}</p>
${emergency(l)}`,
  );
}

export function renderMessage(title: string, body: string): string {
  return shell(title, `<h1>${e(title)}</h1><p>${e(body)}</p>`);
}
