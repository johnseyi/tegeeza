import "server-only";

import sharp from "sharp";

/**
 * Guest photo processing (M2B, GEN-007 §11). Every photo is decoded and RE-ENCODED; the
 * original bytes are never stored or served.
 *
 * Controls:
 *  - input ≤ 5 MB; container sniffed from magic bytes (JPEG, PNG, WebP only — never trusts the
 *    file name or declared MIME type; SVG/GIF/HEIC/PDF/anything else rejected);
 *  - header-only metadata read first: dimensions ≤ 8000 px per side and ≤ 40 MP, single frame;
 *    decoding is bounded by `limitInputPixels` and a processing timeout (decompression bombs);
 *  - EXIF orientation applied, then output is a fresh JPEG without EXIF/GPS/XMP/ICC metadata,
 *    downscaled to ≤ 2048 px; output ≤ 5 MB;
 *  - malformed or truncated files fail to decode and are rejected (`failOn: "warning"`).
 * Re-encoding removes metadata and neutralises polyglot/appended payloads, but it is NOT a
 * malware scanner (docs/M2_GUEST_INTAKE.md §8).
 */

export const MAX_INPUT_BYTES = 5 * 1024 * 1024;
export const MAX_SIDE = 8000;
export const MAX_PIXELS = 40_000_000;
export const OUTPUT_LONG_EDGE = 2048;

sharp.cache(false);
sharp.concurrency(1);

export type ProcessedPhoto = { data: Buffer; type: "image/jpeg"; width: number; height: number };
export type PhotoRejection = "too_large" | "unsupported_type" | "too_many_pixels" | "malformed";

export function sniffImageType(bytes: Uint8Array): "jpeg" | "png" | "webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "jpeg";
  if (
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)
  )
    return "png";
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  )
    return "webp";
  return null;
}

export async function processPhoto(
  input: Buffer,
): Promise<{ ok: true; photo: ProcessedPhoto } | { ok: false; reason: PhotoRejection }> {
  if (input.length === 0 || input.length > MAX_INPUT_BYTES)
    return { ok: false, reason: "too_large" };
  const sniffed = sniffImageType(input);
  if (!sniffed) return { ok: false, reason: "unsupported_type" };

  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(input, { limitInputPixels: MAX_PIXELS, failOn: "warning" }).metadata();
  } catch (error) {
    // libvips refuses images whose header exceeds the pixel limit before decoding them.
    if (error instanceof Error && /pixel limit/i.test(error.message)) {
      return { ok: false, reason: "too_many_pixels" };
    }
    return { ok: false, reason: "malformed" };
  }
  if (meta.format !== sniffed) return { ok: false, reason: "unsupported_type" };
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!width || !height) return { ok: false, reason: "malformed" };
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    return { ok: false, reason: "too_many_pixels" };
  }
  if ((meta.pages ?? 1) > 1) return { ok: false, reason: "unsupported_type" }; // animated

  try {
    const { data, info } = await sharp(input, { limitInputPixels: MAX_PIXELS, failOn: "warning" })
      .timeout({ seconds: 10 })
      .rotate() // honour EXIF orientation before metadata is dropped
      .resize({
        width: OUTPUT_LONG_EDGE,
        height: OUTPUT_LONG_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 82, chromaSubsampling: "4:2:0" })
      .toBuffer({ resolveWithObject: true });
    if (data.length > MAX_INPUT_BYTES) return { ok: false, reason: "too_large" };
    return {
      ok: true,
      photo: { data, type: "image/jpeg", width: info.width, height: info.height },
    };
  } catch {
    return { ok: false, reason: "malformed" };
  }
}
