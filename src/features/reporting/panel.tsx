"use client";

import { useActionState, useMemo } from "react";

import { Button } from "@/components/ui/button";
import { Field, FormMessage, Input, SubmitButton } from "@/components/ui/form";
import { Notice } from "@/components/ui/layout";
import {
  type IssueState,
  type SignMarking,
  issueReportingCode,
  reprintReportingCode,
  revokeReportingCode,
} from "@/features/reporting/actions";
import { Wordmark } from "@/components/ui/wordmark";
import { idleState } from "@/lib/action-state";
import { wordmarkSvg } from "@/lib/brand/wordmark";
import { encodeQr, qrSvgPath } from "@/lib/qr/encode";
import { common } from "@/messages/sections/common";
import { reporting } from "@/messages/sections/reporting";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { common, reporting } as const;

type Props = {
  org: string;
  buildingId: string;
  spaceId: string;
  active: { id: string; since: string; label: string | null; reprintable: boolean } | null;
  reportable: boolean;
  guestEnabled: boolean;
  defaultLabel: string;
};

function Hidden({ org, buildingId, spaceId }: Pick<Props, "org" | "buildingId" | "spaceId">) {
  return (
    <>
      <input type="hidden" name="org" value={org} />
      <input type="hidden" name="buildingId" value={buildingId} />
      <input type="hidden" name="spaceId" value={spaceId} />
    </>
  );
}

export function ReportingCodePanel(props: Props) {
  const [issue, issueAction] = useActionState<IssueState, FormData>(issueReportingCode, idleState);
  const [revoke, revokeAction] = useActionState(revokeReportingCode, idleState);
  const [reprint, reprintAction] = useActionState<IssueState, FormData>(
    reprintReportingCode,
    idleState,
  );

  if (issue.issued) {
    return <IssuedSign {...issue.issued} />;
  }
  if (reprint.issued) {
    return <IssuedSign {...reprint.issued} />;
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Outside the revoke form: that form unmounts once the code is switched off. */}
      <FormMessage state={revoke} />
      {!props.guestEnabled ? <Notice tone="info" title={m.reporting.guestDisabled} /> : null}
      <p className="text-sm">
        {props.active ? (
          <>
            <span className="font-medium">
              <span aria-hidden="true">● </span>
              {m.reporting.activeSince}
            </span>{" "}
            {props.active.since}
            {props.active.label ? ` · “${props.active.label}”` : ""}
          </>
        ) : (
          m.reporting.none
        )}
      </p>
      {props.active?.reprintable ? (
        <form action={reprintAction} className="flex max-w-xl flex-col gap-2">
          <Hidden {...props} />
          <input type="hidden" name="tokenId" value={props.active.id} />
          <p className="text-sm text-muted-foreground">{m.reporting.reprintHint}</p>
          <div>
            <SubmitButton pendingLabel={m.reporting.reprinting} variant="secondary">
              {m.reporting.reprint}
            </SubmitButton>
          </div>
          <FormMessage state={reprint} />
        </form>
      ) : props.active ? (
        <Notice tone="info" title={m.reporting.legacyCode} />
      ) : null}
      {!props.reportable ? (
        <Notice tone="info" title={m.reporting.notReportable} />
      ) : (
        <form action={issueAction} className="flex max-w-xl flex-col gap-4" noValidate>
          <Hidden {...props} />
          <Field
            id="reporting-label"
            label={m.reporting.publicLabel}
            hint={m.reporting.publicLabelHint}
            optional
            error={issue.fieldErrors?.publicLabel}
          >
            {(d, invalid) => (
              <Input
                id="reporting-label"
                name="publicLabel"
                maxLength={120}
                placeholder={props.defaultLabel}
                defaultValue={props.active?.label ?? ""}
                aria-invalid={invalid}
                aria-describedby={d}
              />
            )}
          </Field>
          {props.active ? (
            <div className="rounded-lg bg-critical p-4 text-critical-foreground">
              <p className="text-sm">
                <span aria-hidden="true">▲ </span>
                {m.reporting.replaceWarning}
              </p>
              <label className="mt-2 flex min-h-11 items-center gap-3 text-sm">
                <input type="checkbox" name="confirmReplace" value="yes" className="size-6" />
                {m.reporting.replaceConfirm}
              </label>
              {issue.fieldErrors?.confirmReplace ? (
                <p className="text-sm font-medium text-destructive">
                  <span aria-hidden="true">✕ </span>
                  {issue.fieldErrors.confirmReplace}
                </p>
              ) : null}
            </div>
          ) : null}
          <FormMessage state={issue} />
          <div>
            <SubmitButton pendingLabel={m.reporting.creating}>
              {props.active ? m.reporting.replace : m.reporting.create}
            </SubmitButton>
          </div>
        </form>
      )}
      {props.active ? (
        <form action={revokeAction} className="flex max-w-xl flex-col gap-2 border-t pt-4">
          <Hidden {...props} />
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" name="confirmRevoke" value="yes" className="size-6" />
            {m.reporting.revokeConfirm}
          </label>
          {revoke.fieldErrors?.confirmRevoke ? (
            <p className="text-sm font-medium text-destructive">
              <span aria-hidden="true">✕ </span>
              {revoke.fieldErrors.confirmRevoke}
            </p>
          ) : null}
          <div>
            <SubmitButton variant="destructive" pendingLabel={m.common.saving}>
              {m.reporting.revoke}
            </SubmitButton>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** Splits text into lines of at most `max` characters, on word boundaries. */
function wrapText(text: string, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  // Words longer than a line are split so nothing runs off the 420 px sign.
  const words = text.split(/\s+/).flatMap((w) => w.match(new RegExp(`.{1,${max}}`, "g")) ?? []);
  for (const word of words) {
    if (line && (line + " " + word).length > max) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * The downloadable sign (GEN-013 §16): the same layout as the on-screen sign. Colours are paper
 * colours (they print the same in every theme); the QR is black on white with its 4-module quiet
 * zone and nothing drawn over it.
 */
function buildSignSvg(
  url: string,
  building: string,
  label: string,
  path: string,
  viewBox: string,
  marking: string | null,
): string {
  const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const css = (name: string) =>
    getComputedStyle(document.documentElement).getPropertyValue(`--sign-${name}`).trim();
  const W = 420;
  const dim = Number(viewBox.split(" ")[2]);
  const qr = 264;
  const labelLines = wrapText(label, 30);
  const scanLines = wrapText(m.reporting.signScan, 44);
  const urlLines = url.match(/.{1,48}/g) ?? [url];
  const warnLines = wrapText(m.reporting.signEmergency, 50);
  let y = 0;
  const out: string[] = [];
  out.push(`<rect width="${W}" height="100%" fill="${css("paper")}"/>`);
  // Non-production marking (WP4): a top strip that cannot be missed or cropped with the QR code.
  const top = marking ? 34 : 0;
  if (marking) {
    out.push(`<rect width="${W}" height="${top}" fill="${css("warn-bg")}"/>`);
    out.push(
      `<text x="${W / 2}" y="22" font-size="13" font-weight="700" text-anchor="middle" fill="${css("warn")}">${esc(marking)}</text>`,
    );
  }
  // Band: purpose and building
  out.push(`<rect y="${top}" width="${W}" height="112" fill="${css("band")}"/>`);
  out.push(
    `<text x="${W / 2}" y="${top + 50}" font-size="25" font-weight="700" text-anchor="middle" fill="${css("on-band")}">${esc(m.reporting.signHeading)}</text>`,
  );
  out.push(
    `<text x="${W / 2}" y="${top + 82}" font-size="16" text-anchor="middle" fill="${css("band-sub")}">${esc(building)}</text>`,
  );
  y = top + 150;
  for (const l of labelLines) {
    out.push(
      `<text x="${W / 2}" y="${y}" font-size="21" font-weight="700" text-anchor="middle" fill="${css("ink")}">${esc(l)}</text>`,
    );
    y += 27;
  }
  y += 6;
  out.push(
    `<g transform="translate(${(W - qr) / 2} ${y}) scale(${qr / dim})" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${path}" fill="#000000"/></g>`,
  );
  y += qr + 26;
  for (const l of scanLines) {
    out.push(
      `<text x="${W / 2}" y="${y}" font-size="15" font-weight="600" text-anchor="middle" fill="${css("ink")}">${esc(l)}</text>`,
    );
    y += 21;
  }
  out.push(
    `<text x="${W / 2}" y="${y + 2}" font-size="14" text-anchor="middle" fill="${css("ink")}">${esc(m.reporting.signNoAccount)}</text>`,
  );
  y += 32;
  out.push(
    `<text x="${W / 2}" y="${y}" font-size="11" text-anchor="middle" fill="${css("muted")}">${esc(m.reporting.signOrOpen)}</text>`,
  );
  y += 15;
  for (const l of urlLines) {
    out.push(
      `<text x="${W / 2}" y="${y}" font-size="11" text-anchor="middle" fill="${css("muted")}">${esc(l)}</text>`,
    );
    y += 15;
  }
  y += 14;
  const warnTop = y;
  const warnHeight = 24 + warnLines.length * 18;
  out.push(`<rect y="${warnTop}" width="${W}" height="${warnHeight}" fill="${css("warn-bg")}"/>`);
  let wy = warnTop + 28;
  for (const l of warnLines) {
    out.push(
      `<text x="${W / 2}" y="${wy}" font-size="13" font-weight="700" text-anchor="middle" fill="${css("warn")}">${esc(l)}</text>`,
    );
    wy += 18;
  }
  // BRAND-001: approved wordmark artwork plus the functional line, under the building's content.
  const productY = warnTop + warnHeight + 22;
  const markH = 14;
  const markW = Math.round((310 / 76) * markH * 100) / 100;
  const tagline = esc(m.reporting.signTagline);
  const gap = 10; // clear space >= one lowercase letter height (about 8 px at 14 px)
  const lineW = markW + gap + tagline.length * 5.6; // approximate text width at 11 px
  const x0 = (W - lineW) / 2;
  out.push(
    wordmarkSvg(css("band"), markH).replace("<svg ", `<svg x="${x0}" y="${productY - markH + 2}" `),
  );
  out.push(
    `<text x="${x0 + markW + gap}" y="${productY}" font-size="11" fill="${css("muted")}">${tagline}</text>`,
  );
  const H = productY + 12;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">\n${out.join("\n")}\n</svg>`;
}

/** The printable sign, shown once after issuing. Print CSS shows only `.print-sign`. */
function IssuedSign({
  url,
  buildingName,
  locationLabel,
  reprint,
  marking,
}: {
  url: string;
  buildingName: string;
  locationLabel: string;
  reprint?: boolean | undefined;
  marking: SignMarking;
}) {
  const { path, viewBox } = useMemo(() => qrSvgPath(encodeQr(url, "Q")), [url]);
  const markingText = marking ? m.reporting.signMarking[marking] : null;
  const download = () => {
    const svg = buildSignSvg(url, buildingName, locationLabel, path, viewBox, markingText);
    const href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = "reporting-sign.svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  return (
    <div className="flex flex-col gap-4">
      <div role="status" className="rounded-lg bg-muted p-4">
        <p className="font-semibold">
          <span aria-hidden="true">✓ </span>
          {reprint ? m.reporting.reprintTitle : m.reporting.issuedTitle}
        </p>
        <p className="mt-1 text-sm">
          {reprint ? m.reporting.reprintNote : m.reporting.issuedWarning}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => window.print()}>{m.reporting.print}</Button>
        <Button variant="outline" onClick={download}>
          {m.reporting.download}
        </Button>
      </div>
      <article
        className="print-sign mx-auto w-full max-w-sm overflow-hidden rounded-lg bg-sign-paper text-center text-sign-ink shadow-card"
        aria-label={m.reporting.signHeading}
      >
        {markingText ? (
          <p
            className="bg-sign-warn-bg px-6 py-2 text-xs font-bold tracking-wide text-sign-warn"
            data-testid="sign-marking"
          >
            {markingText}
          </p>
        ) : null}
        <div className="bg-sign-band px-6 py-5 text-sign-on-band">
          <p className="text-[22px] leading-7 font-bold">{m.reporting.signHeading}</p>
          <p className="mt-1 text-[15px] text-sign-band-sub">{buildingName}</p>
        </div>
        <div className="px-6 pt-5 pb-5">
          <p className="text-xl leading-6 font-bold break-words">{locationLabel}</p>
          <svg
            viewBox={viewBox}
            className="mx-auto mt-4 w-60 max-w-full"
            role="img"
            aria-label={`QR code linking to ${url}`}
            shapeRendering="crispEdges"
          >
            <rect width="100%" height="100%" fill="#fff" />
            <path d={path} fill="#000" />
          </svg>
          <p className="mt-4 text-[15px] leading-5 font-semibold">{m.reporting.signScan}</p>
          <p className="mt-1 text-sm">{m.reporting.signNoAccount}</p>
          <p className="mt-4 text-xs text-sign-muted">{m.reporting.signOrOpen}</p>
          <p className="font-mono text-xs break-all text-sign-muted" data-testid="sign-url">
            {url}
          </p>
        </div>
        <p className="bg-sign-warn-bg px-6 py-3.5 text-sm leading-5 font-bold text-sign-warn">
          <span aria-hidden="true">⚠ </span>
          {m.reporting.signEmergency}
        </p>
        <p className="flex items-center justify-center gap-2.5 px-6 py-3 text-[11px] leading-4 text-sign-muted">
          <Wordmark className="h-3.5 text-sign-band" />
          <span>{m.reporting.signTagline}</span>
        </p>
      </article>
    </div>
  );
}
