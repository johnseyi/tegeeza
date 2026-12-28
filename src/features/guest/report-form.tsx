"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, Input, textareaClass } from "@/components/ui/form";
import { common } from "@/messages/sections/common";
import { guest } from "@/messages/sections/guest";
import { parseTrackingCode } from "@/lib/intake/tracking-link";

// Only the catalogue sections this client component needs (keeps unrelated strings out of
// the browser bundle).
const m = { common, guest } as const;

type Category = { key: string; label: string };
type Result = { reference: string; trackingUrl: string };
type Draft = { category: string; description: string };

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^\+?[0-9 ()-]{7,20}$/;

/** Downscale a photo in the browser to save mobile data (the server re-encodes regardless). */
async function compress(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.82),
    );
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file; // unsupported in this browser: send as-is; the server validates
  }
}

/**
 * Compact guest form: location (shown by the page) → category → description → optional photos
 * and contact → review → confirmation. The idempotency key is created once per report and
 * reused for retries, so a lost response never creates a duplicate; the description survives
 * failures (sessionStorage holds the category and description only — never contact details).
 */
export function GuestReportForm({
  categories,
  photosEnabled,
}: {
  categories: Category[];
  photosEnabled: boolean;
}) {
  const ids = useId();
  const storageKey =
    typeof window === "undefined" ? "" : `report-draft:${window.location.pathname}`;
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<"edit" | "review" | "sending" | "done">("edit");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState(false);
  const idempotency = useRef<{ key: string; fingerprint: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const draft = JSON.parse(saved) as Draft;
        // Restoring a client-only draft after hydration (sessionStorage is unavailable during SSR).
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (typeof draft.description === "string") setDescription(draft.description);
        if (categories.some((c) => c.key === draft.category)) setCategory(draft.category);
      }
    } catch {
      /* storage unavailable: nothing to restore */
    }
  }, [storageKey, categories]);

  useEffect(() => {
    if (stage === "done" || !storageKey) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ category, description } satisfies Draft));
    } catch {
      /* ignore */
    }
  }, [category, description, stage, storageKey]);

  useEffect(() => {
    if (stage === "review" || stage === "done") headingRef.current?.focus();
  }, [stage]);

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (!category) next.category = m.guest.required;
    const d = description.trim();
    if (d.length < 3 || d.length > 2000) next.description = m.guest.descriptionLength;
    if (email.trim() && !EMAIL.test(email.trim())) next.email = m.guest.emailInvalid;
    if (phone.trim() && !PHONE.test(phone.trim())) next.phone = m.guest.phoneInvalid;
    if (photos.length > 3) next.photos = m.guest.tooManyPhotos;
    if (photos.some((p) => p.size > MAX_PHOTO_BYTES * 4)) next.photos = m.guest.photoTooLarge;
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function send() {
    setStage("sending");
    setMessage("");
    const body = new FormData();
    const fingerprint = JSON.stringify([
      category,
      description.trim(),
      name.trim(),
      email.trim(),
      phone.trim(),
      photos.map((p) => `${p.name}:${p.size}`),
    ]);
    // Same content → same key (safe retry). Edited content → a new report key.
    if (!idempotency.current || idempotency.current.fingerprint !== fingerprint) {
      idempotency.current = { key: crypto.randomUUID(), fingerprint };
    }
    body.set("idempotencyKey", idempotency.current.key);
    body.set("category", category);
    body.set("description", description.trim());
    body.set("name", name.trim());
    body.set("email", email.trim());
    body.set("phone", phone.trim());
    for (const photo of photos) {
      const compressed = await compress(photo);
      if (compressed.size > MAX_PHOTO_BYTES) {
        setErrors({ photos: m.guest.photoTooLarge });
        setStage("edit");
        return;
      }
      body.append("photos", compressed, "photo.jpg");
    }
    try {
      const response = await fetch(`${window.location.pathname}/submit`, {
        method: "POST",
        body,
        cache: "no-store",
      });
      const data = (await response.json()) as {
        ok: boolean;
        reference?: string;
        trackingUrl?: string;
        outcome?: string;
      };
      if (data.ok && data.reference && data.trackingUrl) {
        setResult({ reference: data.reference, trackingUrl: data.trackingUrl });
        setStage("done");
        try {
          sessionStorage.removeItem(storageKey);
        } catch {
          /* ignore */
        }
        return;
      }
      const key = (data.outcome ?? "unavailable") as keyof typeof m.guest.errors;
      setMessage(m.guest.errors[key] ?? m.guest.errors.unavailable);
    } catch {
      setMessage(m.guest.errors.network);
    }
    setStage("review");
  }

  if (stage === "done" && result) {
    return (
      <section aria-labelledby={`${ids}-done`} className="flex flex-col gap-4">
        <h2
          id={`${ids}-done`}
          ref={headingRef}
          tabIndex={-1}
          className="text-xl font-semibold outline-none"
        >
          <span aria-hidden="true">✓ </span>
          {m.guest.successTitle}
        </h2>
        <p role="status">{m.guest.successBody}</p>
        <div className="rounded-xl bg-surface p-5 shadow-card">
          <p className="text-sm text-muted-foreground">{m.guest.reference}</p>
          <p className="text-2xl font-semibold tracking-wide" data-testid="reference">
            {result.reference}
          </p>
        </div>
        <div className="rounded-xl bg-surface p-5 shadow-card">
          <h3 className="font-semibold">{m.guest.trackingTitle}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{m.guest.trackingIntro}</p>
          <p
            className="mt-3 rounded-lg bg-muted px-3 py-2.5 text-sm break-all"
            data-testid="tracking-url"
          >
            {result.trackingUrl}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(result.trackingUrl);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
            >
              {m.guest.copy}
            </Button>
            {/* TRACKING-001: a native form post; the credential travels in the body, not a URL. */}
            <form method="post" action="/t/open" data-testid="open-tracking-form">
              <input
                type="hidden"
                name="code"
                value={parseTrackingCode(result.trackingUrl) ?? ""}
              />
              <Button type="submit">{m.guest.openTracking}</Button>
            </form>
          </div>
          <p role="status" className="mt-2 min-h-5 text-sm">
            {copied ? m.guest.copied : ""}
          </p>
        </div>
      </section>
    );
  }

  const reviewing = stage === "review" || stage === "sending";
  const categoryLabel = categories.find((c) => c.key === category)?.label ?? "";

  if (reviewing) {
    return (
      <section aria-labelledby={`${ids}-review`} className="flex flex-col gap-4">
        <h2
          id={`${ids}-review`}
          ref={headingRef}
          tabIndex={-1}
          className="text-xl font-semibold outline-none"
        >
          {m.guest.reviewTitle}
        </h2>
        <dl className="flex flex-col gap-3 rounded-xl bg-surface p-5 shadow-card">
          <div>
            <dt className="text-[13px] text-muted-foreground">{m.guest.categoryLegend}</dt>
            <dd>{categoryLabel}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-muted-foreground">{m.guest.description}</dt>
            <dd className="whitespace-pre-wrap break-words">{description.trim()}</dd>
          </div>
          {photosEnabled ? (
            <div>
              <dt className="text-[13px] text-muted-foreground">{m.guest.photos}</dt>
              <dd>{photos.length > 0 ? `${photos.length}` : m.guest.reviewNone}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-[13px] text-muted-foreground">{m.guest.contactLegend}</dt>
            <dd>
              {[name, email, phone].filter((v) => v.trim()).join(" · ") || m.guest.reviewNone}
            </dd>
          </div>
        </dl>
        <p role="alert" className="min-h-5 text-sm font-medium text-destructive">
          {message ? (
            <>
              <span aria-hidden="true">✕ </span>
              {message}
            </>
          ) : null}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            onClick={send}
            disabled={stage === "sending"}
            aria-disabled={stage === "sending"}
            size="lg"
          >
            {stage === "sending" ? m.guest.sending : m.guest.send}
          </Button>
          <Button
            variant="outline"
            size="lg"
            onClick={() => setStage("edit")}
            disabled={stage === "sending"}
          >
            {m.guest.edit}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <form
      className="flex flex-col gap-6"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (validate()) setStage("review");
      }}
    >
      <fieldset aria-describedby={errors.category ? `${ids}-category-error` : undefined}>
        <legend className="mb-2 font-medium">{m.guest.categoryLegend}</legend>
        <div className="flex flex-col gap-2">
          {categories.map((c) => (
            <label
              key={c.key}
              className="flex min-h-13 cursor-pointer items-center gap-3 rounded-xl border border-line bg-surface px-4 has-[:checked]:border-2 has-[:checked]:border-primary has-[:checked]:bg-tonal has-[:checked]:font-semibold has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring"
            >
              <input
                type="radio"
                name="category"
                value={c.key}
                checked={category === c.key}
                onChange={() => setCategory(c.key)}
                className="size-6 accent-[var(--primary)]"
              />
              {c.label}
            </label>
          ))}
        </div>
        {errors.category ? (
          <p id={`${ids}-category-error`} className="mt-2 text-sm font-medium text-destructive">
            <span aria-hidden="true">✕ </span>
            {errors.category}
          </p>
        ) : null}
      </fieldset>

      <Field
        id={`${ids}-description`}
        label={m.guest.description}
        hint={m.guest.descriptionHint}
        error={errors.description}
      >
        {(describedBy, invalid) => (
          <textarea
            id={`${ids}-description`}
            name="description"
            rows={4}
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            className={textareaClass}
          />
        )}
      </Field>

      {photosEnabled ? (
        <Field
          id={`${ids}-photos`}
          label={m.guest.photos}
          hint={m.guest.photosHint}
          error={errors.photos}
          optional
        >
          {(describedBy, invalid) => (
            <div className="flex flex-col gap-2">
              <input
                id={`${ids}-photos`}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(e) => setPhotos(Array.from(e.target.files ?? []).slice(0, 3))}
                className="block w-full min-h-11 text-sm file:mr-3 file:min-h-11 file:rounded-md file:border-0 file:bg-tonal file:px-3 file:font-semibold file:text-tonal-foreground"
              />
              {photos.length > 0 ? (
                <ul className="flex flex-col gap-1 text-sm">
                  {photos.map((p, i) => (
                    <li key={`${p.name}-${i}`} className="flex items-center justify-between gap-2">
                      <span className="break-all">{p.name}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setPhotos(photos.filter((_, j) => j !== i))}
                      >
                        {m.guest.photoRemove}
                        <span className="sr-only">: {p.name}</span>
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
        </Field>
      ) : null}

      <fieldset className="flex flex-col gap-4 rounded-xl bg-muted p-4">
        <legend className="px-1 font-medium">
          {m.guest.contactLegend}{" "}
          <span className="font-normal text-muted-foreground">({m.common.optional})</span>
        </legend>
        <p className="text-sm text-muted-foreground">{m.guest.contactHint}</p>
        <Field id={`${ids}-name`} label={m.guest.name} optional>
          {(d) => (
            <Input
              id={`${ids}-name`}
              autoComplete="name"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-describedby={d}
            />
          )}
        </Field>
        <Field id={`${ids}-email`} label={m.guest.email} optional error={errors.email}>
          {(d, invalid) => (
            <Input
              id={`${ids}-email`}
              type="email"
              autoComplete="email"
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={invalid}
              aria-describedby={d}
            />
          )}
        </Field>
        <Field id={`${ids}-phone`} label={m.guest.phone} optional error={errors.phone}>
          {(d, invalid) => (
            <Input
              id={`${ids}-phone`}
              type="tel"
              autoComplete="tel"
              maxLength={20}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              aria-invalid={invalid}
              aria-describedby={d}
            />
          )}
        </Field>
      </fieldset>
      <p className="text-sm text-muted-foreground">{m.guest.anonymousNote}</p>
      <Button type="submit" size="lg">
        {m.guest.review}
      </Button>
    </form>
  );
}
