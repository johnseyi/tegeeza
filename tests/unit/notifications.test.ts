import { describe, expect, it } from "vitest";

import { parseEnv } from "@/lib/env-schema";
import { classifyHttpStatus, parseRetryAfter } from "@/lib/notifications/provider";
import { ResendProvider } from "@/lib/notifications/resend";

describe("provider retry classification (READINESS-001)", () => {
  it("never retries a message the provider says can never be accepted", () => {
    for (const status of [400, 404, 409, 413, 422])
      expect(classifyHttpStatus(status)).toBe("never");
  });
  it("retries later, and stops the run, when the provider itself is unavailable or refusing", () => {
    for (const status of [401, 403, 429, 500, 502, 503, 504]) {
      expect(classifyHttpStatus(status)).toBe("later-stop-run");
    }
  });
  it("retries a request timeout later without stopping the run", () => {
    expect(classifyHttpStatus(408)).toBe("later");
  });
});

describe("Resend adapter (prepared, not activated)", () => {
  const message = {
    to: "occupant@example.test",
    subject: "Update on your report R-ABC123",
    text: "Body",
    notificationId: "0b5c2f3e-1111-4222-8333-444455556666",
  };
  const KEY = "re_test_key_never_real_0001";
  const fake = (status: number, body: unknown = {}) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { fn, calls };
  };

  it("sends the outbox id as the idempotency key and the API key only in the header", async () => {
    const { fn, calls } = fake(200, { id: "msg_1" });
    const r = await new ResendProvider(KEY, "notify@example.test", 1000, fn).send(message);
    expect(r).toEqual({ accepted: true, providerMessageId: "msg_1" });
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(calls[0]!.url).toBe("https://api.resend.com/emails");
    expect(headers["Idempotency-Key"]).toBe(message.notificationId);
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(String(calls[0]!.init.body)).not.toContain(KEY);
  });

  it("classifies refusals and never echoes the address, content or key", async () => {
    for (const [status, retry] of [
      [422, "never"],
      [429, "later-stop-run"],
      [401, "later-stop-run"],
      [503, "later-stop-run"],
    ] as const) {
      const { fn } = fake(status, { message: `bad ${message.to} ${KEY}` });
      const r = await new ResendProvider(KEY, "notify@example.test", 1000, fn).send(message);
      expect(r).toEqual({ accepted: false, error: `provider status ${status}`, retry });
    }
  });

  it("treats a timeout as retry-later (the idempotency key covers a hidden acceptance)", async () => {
    const fn = (async () => {
      throw Object.assign(new Error("t"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    const r = await new ResendProvider(KEY, "notify@example.test", 1000, fn).send(message);
    expect(r).toEqual({ accepted: false, error: "provider timeout", retry: "later" });
  });

  it("refuses to construct without credentials", () => {
    expect(() => new ResendProvider("", "notify@example.test")).toThrow();
  });
});

describe("notification delivery environment contract", () => {
  const base = { NOTIFY_DELIVERY: "mailpit", CRON_SECRET: "s".repeat(32) };
  const local = "postgresql://notify_endpoint_local:x@127.0.0.1:54322/postgres";
  it("is off by default", () => {
    expect(parseEnv({}).NOTIFY_DELIVERY).toBe("off");
  });
  it("requires the scheduler secret and a restricted login when on", () => {
    expect(() => parseEnv({ NOTIFY_DELIVERY: "mailpit" })).toThrow(/CRON_SECRET/);
    expect(() => parseEnv({ ...base, CRON_SECRET: "short" })).toThrow();
    expect(parseEnv({ ...base, NOTIFY_DATABASE_URL: local }).NOTIFY_DELIVERY).toBe("mailpit");
  });
  it("never allows the local mail catcher in preview or production", () => {
    for (const APP_ENV of ["preview", "production"]) {
      expect(() =>
        parseEnv({
          ...base,
          APP_ENV,
          NEXT_PUBLIC_SITE_URL: "https://staging.example.test",
          NOTIFY_DATABASE_URL: `${local}?sslmode=verify-full`,
        }),
      ).toThrow(/local use only/);
    }
  });
  it("requires credentials for Resend and verify-full TLS outside local use", () => {
    const resend = { ...base, NOTIFY_DELIVERY: "resend", NOTIFY_DATABASE_URL: local };
    expect(() => parseEnv(resend)).toThrow(/RESEND_API_KEY/);
    const configured = {
      ...resend,
      RESEND_API_KEY: "re_xxxxxxxxxxxx",
      NOTIFY_FROM: "n@example.test",
    };
    expect(parseEnv(configured).NOTIFY_DELIVERY).toBe("resend");
    expect(() =>
      parseEnv({
        ...configured,
        APP_ENV: "preview",
        NEXT_PUBLIC_SITE_URL: "https://s.example.test",
      }),
    ).toThrow(/verify-full/);
  });
});

describe("Retry-After guidance (READINESS-001 amendment)", () => {
  it("parses seconds and HTTP dates, and caps at one hour", () => {
    expect(parseRetryAfter("120")).toBe(120);
    expect(parseRetryAfter("999999")).toBe(3600);
    const now = Date.parse("2026-12-14T10:00:00Z");
    expect(parseRetryAfter("Mon, 14 Dec 2026 10:05:00 GMT", now)).toBe(300);
  });
  it("ignores missing, malformed or past values", () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("soon")).toBeUndefined();
    expect(
      parseRetryAfter("Mon, 14 Dec 2026 09:00:00 GMT", Date.parse("2026-12-14T10:00:00Z")),
    ).toBeUndefined();
  });
  it("the Resend adapter passes a throttling Retry-After through to the outbox", async () => {
    const fn = (async () =>
      new Response("{}", {
        status: 429,
        headers: { "retry-after": "30" },
      })) as unknown as typeof fetch;
    const r = await new ResendProvider(
      "re_test_key_never_real_0001",
      "n@example.test",
      1000,
      fn,
    ).send({
      to: "a@example.test",
      subject: "s",
      text: "t",
      notificationId: "id",
    });
    expect(r).toEqual({
      accepted: false,
      error: "provider status 429",
      retry: "later-stop-run",
      retryAfterSeconds: 30,
    });
  });
});
