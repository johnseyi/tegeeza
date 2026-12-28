/**
 * Cross-platform QR decoding for verification (GEN-010 §7) with zxing-wasm@3.1.8 (dev only).
 *
 * The package's default loader fetches its WebAssembly binary from a CDN. Here the binary is read
 * from node_modules, and while decoding any network fetch is refused, so verification never
 * downloads anything. Images are decoded from PNG/JPEG/SVG buffers rasterised with sharp.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import sharp from "sharp";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";

let ready: Promise<void> | null = null;

function blockNetwork() {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (/^https?:/i.test(url))
      throw new Error(`network access refused during QR verification: ${url}`);
    return original(input, init);
  }) as typeof fetch;
}

export function initDecoder(): Promise<void> {
  if (!ready) {
    blockNetwork();
    // Project-root relative (works for scripts and the Playwright runner alike).
    const wasmPath = path.join(
      process.cwd(),
      "node_modules",
      "zxing-wasm",
      "dist",
      "reader",
      "zxing_reader.wasm",
    );
    const wasmBinary = readFileSync(wasmPath);
    ready = Promise.resolve(
      prepareZXingModule({
        overrides: {
          wasmBinary: wasmBinary.buffer.slice(
            wasmBinary.byteOffset,
            wasmBinary.byteOffset + wasmBinary.byteLength,
          ),
        },
        fireImmediately: true,
      }),
    ).then(() => undefined);
  }
  return ready;
}

/** Decode every QR code in an image buffer (PNG, JPEG or SVG). Returns the decoded texts. */
export async function decodeImage(image: Buffer): Promise<string[]> {
  await initDecoder();
  const { data, info } = await sharp(image)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const imageData = {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    width: info.width,
    height: info.height,
    colorSpace: "srgb",
  };
  const results = await readBarcodes(imageData as unknown as ImageData, {
    formats: ["QRCode"],
    tryHarder: true,
    maxNumberOfSymbols: 4,
  });
  return results.filter((r) => r.isValid).map((r) => r.text);
}
