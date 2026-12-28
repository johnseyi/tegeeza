/**
 * Cross-platform QR verification (GEN-010 §7): the in-house encoder's output, rendered as SVG and
 * rasterised like printed signage, must decode with zxing-wasm (ZXing-C++, dev-only dependency)
 * to EXACTLY the encoded text. Runs on any OS (no CoreImage). No network access (refused).
 *
 *   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/verify-qr-cross.ts
 *
 * A successful decode doesn't prove physical print quality under every condition: a manual
 * printed-sign scan stays a pilot prerequisite.
 */
import sharp from "sharp";

import { encodeQr, qrSvgPath } from "../src/lib/qr/encode.ts";
import { decodeImage } from "./lib/qr-zxing.ts";

type Ecl = "M" | "Q";
const results: { name: string; ok: boolean; detail?: string }[] = [];

function svgFor(text: string, ecl: Ecl, pixels: number): { svg: string; version: number } {
  const code = encodeQr(text, ecl);
  const { path, viewBox } = qrSvgPath(code);
  return {
    version: (code.size - 17) / 4,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${pixels}" height="${pixels}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`,
  };
}

async function check(name: string, text: string, ecl: Ecl, pixels: number, soften = 0) {
  const { svg, version } = svgFor(text, ecl, pixels);
  let image = sharp(Buffer.from(svg)).flatten({ background: "#ffffff" });
  // "Printed" variants: slight blur plus a light-grey background, like toner on paper.
  if (soften > 0) image = image.blur(soften).linear(0.85, 25);
  const decoded = await decodeImage(await image.png().toBuffer());
  const ok = decoded.length === 1 && decoded[0] === text;
  results.push({
    name: `${name} (v${version}-${ecl}, ${pixels}px${soften ? `, blur ${soften}` : ""})`,
    ok,
    ...(ok ? {} : { detail: JSON.stringify(decoded).slice(0, 120) }),
  });
  return version;
}

const covered = new Set<string>();
// 1. Every supported version (1–10) at both correction levels, with byte-mode payloads of growing length.
for (const ecl of ["M", "Q"] as const) {
  for (let len = 4; len <= 215; len += 3) {
    const text = `https://r.example.test/${"x".repeat(Math.max(0, len - 24))}`.slice(0, len);
    try {
      encodeQr(text, ecl);
    } catch {
      break; // beyond version 10's capacity at this correction level (the encoder refuses)
    }
    const v = await check(`length ${len}`, text, ecl, 600);
    covered.add(`${ecl}${v}`);
  }
}
// 2. Real reporting URLs (current /r and lightweight /g), at representative print sizes.
const code = `loc_${"Ab0_-".repeat(9).slice(0, 43)}`;
for (const url of [
  `https://reports.example.test/r/${code}`,
  `https://reports.example.test/g/${code}`,
]) {
  for (const [label, px, soften] of [
    ["A6 sign 40 mm @ 300 dpi", 472, 0],
    ["A6 sign 40 mm @ 300 dpi, printed", 472, 1],
    ["small sticker 25 mm @ 300 dpi", 295, 0],
    ["small sticker 25 mm @ 300 dpi, printed", 295, 0.8],
    ["phone screen preview", 220, 0],
  ] as const) {
    await check(`${label}: ${url.includes("/g/") ? "/g" : "/r"} URL`, url, "Q", px, soften);
  }
}

const failed = results.filter((r) => !r.ok);
const versions = [...covered].sort();
console.log(
  `[verify-qr-cross] decoded ${results.length - failed.length}/${results.length}; versions covered: ${versions.join(" ")}`,
);
for (const f of failed) console.log(`  FAIL ${f.name}: ${f.detail}`);
if (failed.length > 0 || versions.length < 20) process.exit(1);
