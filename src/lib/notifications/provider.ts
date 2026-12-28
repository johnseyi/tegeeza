/**
 * Provider-neutral delivery (DEC-007). The worker only knows `NotificationProvider`; the local
 * implementation posts to Mailpit's HTTP API and refuses anything that isn't loopback, and the
 * worker refuses non-synthetic recipients. No live provider is configured or approved.
 * "Accepted" means the provider took the message — never that a person received or read it.
 * Relative imports only (used by the worker script outside Next.js).
 */
export type OutgoingEmail = {
  to: string;
  subject: string;
  text: string;
  /** Stable per outbox row: lets duplicates (at-least-once delivery) be recognised. */
  notificationId: string;
};

/**
 * Retry classification for a refused message:
 * - "later": this message may succeed on a later attempt (backoff, bounded by max attempts);
 * - "later-stop-run": the provider itself is unavailable or refusing (outage, rate limit,
 *   credentials): retry later and stop the current run so the rest of the batch is not wasted;
 * - "never": the provider says this message can never be accepted (e.g. invalid address):
 *   fail it at once.
 * The error text is a short, content-free code: never an address, body or credential.
 */
export type RetryClass = "later" | "later-stop-run" | "never";

export type ProviderResult =
  | { accepted: true; providerMessageId: string }
  | { accepted: false; error: string; retry: RetryClass; retryAfterSeconds?: number };

/** Parse an HTTP Retry-After header (seconds or HTTP date); bounded to one hour. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value.trim())
    ? Number(value.trim())
    : Math.ceil((Date.parse(value) - now) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.min(seconds, 3600);
}

/** Classify an HTTP status from a provider API. */
export function classifyHttpStatus(status: number): RetryClass {
  if (status === 408) return "later";
  if (status === 401 || status === 403 || status === 429 || status >= 500) return "later-stop-run";
  if (status >= 400) return "never";
  return "later";
}

export interface NotificationProvider {
  readonly name: string;
  send(message: OutgoingEmail): Promise<ProviderResult>;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function assertLoopbackUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname)) {
    throw new Error("Only a local (loopback) mail catcher is allowed.");
  }
  return url;
}

/** Synthetic recipients only: reserved test domains (RFC 2606 `.test` / `example.*`). */
export function isSyntheticAddress(address: string): boolean {
  const at = address.lastIndexOf("@");
  if (at < 1) return false;
  const domain = address.slice(at + 1).toLowerCase();
  return (
    domain.endsWith(".test") ||
    domain === "example.com" ||
    domain === "example.org" ||
    domain === "example.net"
  );
}

export class MailpitProvider implements NotificationProvider {
  readonly name = "mailpit-local";
  private readonly endpoint: URL;
  private readonly from: string;
  private readonly timeoutMs: number;
  // Explicit fields (no parameter properties): this file also runs under Node's type stripping.
  constructor(baseUrl: string, from: string, timeoutMs = 10_000) {
    this.endpoint = new URL("/api/v1/send", assertLoopbackUrl(baseUrl));
    this.from = from;
    this.timeoutMs = timeoutMs;
  }

  async send(message: OutgoingEmail): Promise<ProviderResult> {
    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          From: { Email: this.from, Name: "Tegeeza (local)" },
          To: [{ Email: message.to }],
          Subject: message.subject,
          Text: message.text,
          Headers: { "X-Notification-Id": message.notificationId },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
        return {
          accepted: false,
          error: `provider status ${response.status}`,
          retry: classifyHttpStatus(response.status),
          ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
        };
      }
      const body = (await response.json()) as { ID?: unknown };
      return typeof body.ID === "string"
        ? { accepted: true, providerMessageId: body.ID }
        : { accepted: false, error: "provider response without id", retry: "later" };
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      return name === "TimeoutError"
        ? { accepted: false, error: "provider timeout", retry: "later" }
        : { accepted: false, error: "provider unreachable", retry: "later-stop-run" };
    }
  }
}
