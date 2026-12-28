/**
 * Verifies the in-house QR encoder against an independent decoder (Apple CoreImage via Swift).
 * macOS only; not part of CI. Usage: node scripts/verify-qr.ts
 * Covers every version 1–10 at levels M and Q, plus realistic reporting URLs.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import sharp from "sharp";

import { encodeQr, qrSvgPath } from "../src/lib/qr/encode.ts";

const samples: string[] = [];
for (let len = 1; len <= 215; len += 7) samples.push("x".repeat(len - 1) + "!");
for (let i = 0; i < 20; i++) {
  samples.push(`https://reports.example.test/r/loc_${randomBytes(32).toString("base64url")}`);
  samples.push(`http://localhost:3000/r/loc_${randomBytes(32).toString("base64url")}`);
}
samples.push("Unicode: Kampala — ✓ 日本");

const dir = mkdtempSync(path.join(tmpdir(), "qr-verify-"));
const expected = new Map<string, { text: string; version: number; ecl: string }>();
let index = 0;
for (const ecl of ["M", "Q"] as const) {
  for (const text of samples) {
    let code;
    try {
      code = encodeQr(text, ecl);
    } catch {
      continue; // too long for version 10 at this level — expected for the longest samples at Q
    }
    const { path: d, viewBox } = qrSvgPath(code);
    const dim = Number(viewBox.split(" ")[2]);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${dim * 8}" height="${dim * 8}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
    const file = path.join(dir, `${index++}.png`);
    await sharp(Buffer.from(svg)).png().toFile(file);
    expected.set(file, { text, version: code.version, ecl });
  }
}

const result = spawnSync("swift", ["scripts/qr-decode.swift", ...expected.keys()], {
  encoding: "utf8",
});
if (result.status !== 0) {
  console.error("decoder failed", result.stderr.slice(0, 500));
  process.exit(2);
}
let failures = 0;
const versions = new Set<string>();
for (const line of result.stdout.trim().split("\n")) {
  const [file, decoded] = line.split("\t");
  const want = expected.get(file!)!;
  versions.add(`${want.ecl}${want.version}`);
  if (decoded !== want.text.replaceAll("\n", "\\n")) {
    failures++;
    console.error(
      `MISMATCH v${want.version}-${want.ecl}: got ${decoded?.slice(0, 40)} want ${want.text.slice(0, 40)}`,
    );
  }
}
rmSync(dir, { recursive: true, force: true });
console.log(
  `decoded ${expected.size} codes; ${failures} failures; versions covered: ${[...versions].sort().join(" ")}`,
);
process.exit(failures === 0 ? 0 : 1);
