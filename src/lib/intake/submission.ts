import "server-only";

import { z } from "zod";

import { env } from "@/lib/env";
import { processPhoto } from "@/lib/intake/images";
import { type Photo, submitReport } from "@/lib/intake/service";
import { sourceKey } from "@/lib/intake/tokens";

/**
 * One guest submission, shared by the interactive form's JSON endpoint and the lightweight
 * HTML form (GEN-009 §3), so validation, photo processing, rate limits and the intake
 * transaction are identical. Photos are decoded and re-encoded BEFORE the database is touched:
 * a bad photo means nothing is submitted, so success is never reported for a partial report.
 */
export const MAX_SUBMISSION_BYTES = 16 * 1024 * 1024; // 3 × 5 MB photos + text

export const submissionFieldsSchema = z.object({
  idempotencyKey: z.uuid(),
  category: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  description: z.string().trim().min(3).max(2000),
  name: z.string().trim().max(120).optional(),
  email: z.union([z.literal(""), z.email().max(254)]).optional(),
  phone: z
    .union([
      z.literal(""),
      z
        .string()
        .trim()
        .regex(/^\+?[0-9 ()-]{7,20}$/),
    ])
    .optional(),
});

export type SubmissionFailure = {
  ok: false;
  outcome: string;
  status: number;
  /** Which fields failed (lightweight form error summary). */
  fields?: string[];
  photo?: number;
  reason?: string;
};
export type SubmissionResult =
  { ok: true; reference: string; trackingToken: string; replayed: boolean } | SubmissionFailure;

export async function processSubmission(
  headers: Headers,
  locationToken: string,
  form: FormData,
): Promise<SubmissionResult> {
  if (!env.INTAKE_SOURCE_SECRET) return { ok: false, outcome: "unavailable", status: 503 };
  const text = (key: string) => {
    const value = form.get(key);
    return typeof value === "string" ? value : undefined;
  };
  const parsed = submissionFieldsSchema.safeParse({
    idempotencyKey: text("idempotencyKey"),
    category: text("category"),
    description: text("description"),
    name: text("name"),
    email: text("email"),
    phone: text("phone"),
  });
  if (!parsed.success) {
    return {
      ok: false,
      outcome: "invalid_input",
      status: 422,
      fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))],
    };
  }

  const files = form.getAll("photos").filter((f): f is File => typeof f !== "string" && f.size > 0);
  if (files.length > 0 && env.GUEST_PHOTOS_ENABLED !== "true")
    return { ok: false, outcome: "invalid_photos", status: 422 };
  if (files.length > 3) return { ok: false, outcome: "invalid_photos", status: 422 };

  const photos: Photo[] = [];
  for (const [index, file] of files.entries()) {
    const processed = await processPhoto(Buffer.from(await file.arrayBuffer()));
    if (!processed.ok)
      return {
        ok: false,
        outcome: "invalid_photos",
        status: 422,
        photo: index + 1,
        reason: processed.reason,
      };
    photos.push(processed.photo);
  }

  const result = await submitReport({
    locationToken,
    idempotencyKey: parsed.data.idempotencyKey,
    sourceKey: sourceKey(headers, {
      trustedHeader: env.INTAKE_TRUSTED_IP_HEADER,
      secret: env.INTAKE_SOURCE_SECRET,
    }),
    categoryKey: parsed.data.category,
    description: parsed.data.description,
    name: parsed.data.name || undefined,
    email: parsed.data.email || undefined,
    phone: parsed.data.phone || undefined,
    photos,
  });
  if (!result.ok) {
    const status =
      result.outcome === "rate_limited"
        ? 429
        : result.outcome === "location_unavailable"
          ? 404
          : result.outcome === "reporting_unavailable"
            ? 403
            : result.outcome === "unavailable"
              ? 503
              : 422;
    return { ok: false, outcome: result.outcome, status };
  }
  return result;
}
