import { crc32, deflateSync } from "node:zlib";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { parseEnv } from "@/lib/env-schema";
import { isRestrictedIdentity } from "@/lib/intake/db";
import { MAX_INPUT_BYTES, processPhoto, sniffImageType } from "@/lib/intake/images";
import { generateToken, hashToken, isToken, sourceKey } from "@/lib/intake/tokens";
import { encodeQr, qrSvgPath } from "@/lib/qr/encode";

import { TEST_CA_PEM } from "./fixtures/db-tls";

describe("guest capability tokens", () => {
  it("are purpose-prefixed, 256-bit, base64url and unique", () => {
    const tokens = new Set(Array.from({ length: 500 }, () => generateToken("loc")));
    expect(tokens.size).toBe(500);
    for (const t of tokens) {
      expect(isToken("loc", t)).toBe(true);
      expect(isToken("trk", t)).toBe(false);
      expect(Buffer.from(t.slice(4), "base64url")).toHaveLength(32);
    }
  });

  it.each([
    "",
    "loc_",
    "loc_short",
    `trk_${"a".repeat(43)}`,
    `loc_${"a".repeat(42)}`,
    `loc_${"a".repeat(42)}=`,
    `loc_${"a".repeat(42)}/`,
  ])("rejects malformed location token %j", (value) => {
    expect(isToken("loc", value)).toBe(false);
  });

  it("hashes with SHA-256 (32 bytes) so raw tokens never reach the database", () => {
    const raw = generateToken("trk");
    expect(hashToken(raw)).toHaveLength(32);
    expect(hashToken(raw).equals(hashToken(raw))).toBe(true);
    expect(hashToken(raw).toString("hex")).not.toContain(raw);
  });
});

describe("rate-limit source identity", () => {
  const secret = "s".repeat(32);
  const headers = (h: Record<string, string>) => new Headers(h);

  it("ignores X-Forwarded-For unless a trusted header is configured (no spoofing)", () => {
    const a = sourceKey(headers({ "x-forwarded-for": "1.1.1.1" }), { secret });
    const b = sourceKey(headers({ "x-forwarded-for": "2.2.2.2" }), { secret });
    expect(a.equals(b)).toBe(true);
  });

  it("uses only the configured platform header, never other forwarding headers", () => {
    const cfg = { secret, trustedHeader: "x-real-ip" };
    const a = sourceKey(headers({ "x-real-ip": "10.0.0.1", "x-forwarded-for": "9.9.9.9" }), cfg);
    const b = sourceKey(headers({ "x-real-ip": "10.0.0.1", "x-forwarded-for": "8.8.8.8" }), cfg);
    const c = sourceKey(headers({ "x-real-ip": "10.0.0.2" }), cfg);
    expect(a.equals(b)).toBe(true);
    expect(a.equals(c)).toBe(false);
  });

  it("never exposes the address (HMAC) and rejects garbage header values", () => {
    const cfg = { secret, trustedHeader: "x-real-ip" };
    const key = sourceKey(headers({ "x-real-ip": "10.0.0.1" }), cfg);
    expect(key).toHaveLength(32);
    expect(key.toString("hex")).not.toContain("10.0.0.1");
    const garbage = sourceKey(headers({ "x-real-ip": "<script>" }), cfg);
    const untrusted = sourceKey(headers({}), { secret });
    expect(garbage.equals(untrusted)).toBe(true);
  });
});

describe("intake gateway identity check (fail closed)", () => {
  const good = {
    role: "intake_app_local",
    superuser: false,
    bypassRls: false,
    memberOf: ["intake_gateway"],
    canReadTickets: false,
  };
  it("accepts only a login role whose sole membership is intake_gateway", () => {
    expect(isRestrictedIdentity(good)).toBe(true);
  });
  it.each([
    ["superuser", { superuser: true }],
    ["BYPASSRLS", { bypassRls: true }],
    ["extra membership", { memberOf: ["intake_gateway", "authenticated"] }],
    ["no membership", { memberOf: [] }],
    ["can read tickets", { canReadTickets: true }],
    ["the postgres role", { role: "postgres" }],
  ])("rejects %s", (_label, override) => {
    expect(isRestrictedIdentity({ ...good, ...override })).toBe(false);
  });
});

describe("production configuration", () => {
  const base = {
    APP_ENV: "production",
    NEXT_PUBLIC_SITE_URL: "https://reports.example.test",
    GUEST_REPORTING_ENABLED: "true",
    INTAKE_SOURCE_SECRET: "x".repeat(40),
    INTAKE_TRUSTED_IP_HEADER: "x-real-ip",
    DATABASE_CA_CERT: TEST_CA_PEM,
  };
  it("requires TLS with certificate verification for the intake connection", () => {
    expect(() =>
      parseEnv({ ...base, INTAKE_DATABASE_URL: "postgresql://u:p@db.example.test:6543/postgres" }),
    ).toThrow(/verify-full/);
    expect(() =>
      parseEnv({
        ...base,
        INTAKE_DATABASE_URL: "postgresql://u:p@db.example.test:6543/postgres?sslmode=require",
      }),
    ).toThrow(/verify-full/);
    expect(() =>
      parseEnv({
        ...base,
        INTAKE_DATABASE_URL: "postgresql://u:p@db.example.test:6543/postgres?sslmode=verify-full",
      }),
    ).not.toThrow();
  });
  it("requires the database CA certificate, and rejects anything that is not a PEM certificate", () => {
    const url = "postgresql://u:p@db.example.test:6543/postgres?sslmode=verify-full";
    expect(() =>
      parseEnv({ ...base, INTAKE_DATABASE_URL: url, DATABASE_CA_CERT: undefined }),
    ).toThrow(/DATABASE_CA_CERT/);
    expect(() =>
      parseEnv({ ...base, INTAKE_DATABASE_URL: url, DATABASE_CA_CERT: "not a certificate" }),
    ).toThrow(/DATABASE_CA_CERT/);
  });
  it("requires a source secret and a trusted client-IP header", () => {
    const url = "postgresql://u:p@db.example.test:6543/postgres?sslmode=verify-full";
    expect(() =>
      parseEnv({ ...base, INTAKE_DATABASE_URL: url, INTAKE_TRUSTED_IP_HEADER: undefined }),
    ).toThrow();
    expect(() =>
      parseEnv({ ...base, INTAKE_DATABASE_URL: url, INTAKE_SOURCE_SECRET: undefined }),
    ).toThrow();
  });
  it("keeps guest reporting off by default", () => {
    expect(parseEnv({}).GUEST_REPORTING_ENABLED).toBe("false");
    expect(parseEnv({}).GUEST_PHOTOS_ENABLED).toBe("false");
  });
});

describe("QR encoder (structure; decoding is verified by scripts/verify-qr.ts)", () => {
  it("chooses the smallest version and draws the three finder patterns", () => {
    const code = encodeQr(`http://localhost:3000/r/${generateToken("loc")}`, "Q");
    expect(code.size).toBe(code.version * 4 + 17);
    const finderAt = (x: number, y: number) =>
      [0, 1, 2, 3, 4, 5, 6].every(
        (i) =>
          code.modules[y]![x + i] &&
          code.modules[y + 6]![x + i] &&
          code.modules[y + i]![x] &&
          code.modules[y + i]![x + 6],
      );
    expect(finderAt(0, 0)).toBe(true);
    expect(finderAt(code.size - 7, 0)).toBe(true);
    expect(finderAt(0, code.size - 7)).toBe(true);
  });
  it("refuses text that does not fit version 10", () => {
    expect(() => encodeQr("x".repeat(400), "Q")).toThrow();
  });
  it("renders an SVG path with a 4-module quiet zone", () => {
    const { viewBox } = qrSvgPath(encodeQr("hello", "M"));
    expect(viewBox).toBe("0 0 29 29");
  });
});

// --- Photo processing with real image bytes --------------------------------------------------
async function jpegWithGps(width = 640, height = 480): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 50, b: 50 } } })
    .jpeg()
    .withExif({
      IFD0: { Make: "SyntheticCam", Model: "Test" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "0/1 20/1 0/1" },
    })
    .toBuffer();
}

function pngHeaderOnly(width: number, height: number): Buffer {
  // A tiny PNG that CLAIMS huge dimensions (decompression-bomb shape).
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])));
    return Buffer.concat([len, Buffer.from(type), data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.alloc(1024))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("guest photo processing", () => {
  it("re-encodes to JPEG and strips EXIF including GPS", async () => {
    const input = await jpegWithGps();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const result = await processPhoto(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const meta = await sharp(result.photo.data).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(result.photo.data.includes(Buffer.from("SyntheticCam"))).toBe(false);
  });

  it("downscales large photos to 2048 px on the long edge", async () => {
    const big = await sharp({
      create: { width: 4000, height: 3000, channels: 3, background: "#888" },
    })
      .png()
      .toBuffer();
    const result = await processPhoto(big);
    expect(result.ok && Math.max(result.photo.width, result.photo.height)).toBe(2048);
  });

  it("accepts PNG and WebP inputs (output is always JPEG)", async () => {
    for (const make of [
      (s: ReturnType<typeof sharp>) => s.png(),
      (s: ReturnType<typeof sharp>) => s.webp(),
    ]) {
      const input = await make(
        sharp({ create: { width: 50, height: 50, channels: 4, background: "#00f8" } }),
      ).toBuffer();
      const result = await processPhoto(input);
      expect(result.ok && result.photo.type).toBe("image/jpeg");
    }
  });

  it.each([
    [
      "an SVG (scriptable)",
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    ],
    ["a GIF", Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "binary")],
    ["a PDF named as an image", Buffer.from("%PDF-1.7\n%âãÏÓ\n")],
    ["plain text", Buffer.from("not an image at all")],
  ])("rejects %s by content, not name", async (_label, bytes) => {
    expect(await processPhoto(bytes)).toEqual({ ok: false, reason: "unsupported_type" });
  });

  it("rejects truncated / malformed images", async () => {
    const good = await jpegWithGps();
    expect(await processPhoto(good.subarray(0, Math.floor(good.length / 3)))).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(await processPhoto(Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02]))).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("rejects decompression bombs from the header, before decoding", async () => {
    const started = Date.now();
    expect(await processPhoto(pngHeaderOnly(30000, 30000))).toEqual({
      ok: false,
      reason: "too_many_pixels",
    });
    expect(await processPhoto(pngHeaderOnly(9000, 100))).toEqual({
      ok: false,
      reason: "too_many_pixels",
    });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("rejects inputs over 5 MB and empty inputs", async () => {
    expect(await processPhoto(Buffer.alloc(MAX_INPUT_BYTES + 1, 0xff))).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(await processPhoto(Buffer.alloc(0))).toEqual({ ok: false, reason: "too_large" });
  });

  it("detects a disguised file by magic bytes even with polyglot content appended", async () => {
    const jpeg = await jpegWithGps(32, 32);
    const polyglot = Buffer.concat([jpeg, Buffer.from("<?php system($_GET['x']); ?>")]);
    expect(sniffImageType(polyglot)).toBe("jpeg");
    const result = await processPhoto(polyglot);
    // Either rejected as malformed, or re-encoded so the appended payload is gone.
    if (result.ok) expect(result.photo.data.includes(Buffer.from("<?php"))).toBe(false);
  });
});
