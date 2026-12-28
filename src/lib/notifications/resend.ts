/**
 * Resend adapter (READINESS-001 WP2). PREPARED, NOT ACTIVATED: it is only constructed when
 * NOTIFY_DELIVERY=resend with credentials, and no environment has credentials. No dependency:
 * one HTTPS call to the documented REST endpoint.
 *
 * - Idempotency: the outbox row id is sent as `Idempotency-Key`. Resend keeps keys for 24 hours,
 *   so a retry of the same row within that window is not delivered twice by the provider.
 *   Outside that window, or across providers, delivery stays at-least-once.
 * - Errors are content-free codes ("provider status 422", "provider timeout"): never the
 *   address, body, API key or the provider's response text.
 * Relative imports only (shared with scripts run outside Next.js).
 */
import {
  classifyHttpStatus,
  parseRetryAfter,
  type NotificationProvider,
  type OutgoingEmail,
  type ProviderResult,
} from "./provider.ts";

const ENDPOINT = "https://api.resend.com/emails";

export class ResendProvider implements NotificationProvider {
  readonly name = "resend";
  private readonly apiKey: string;
  private readonly from: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(apiKey: string, from: string, timeoutMs = 8_000, fetchImpl: typeof fetch = fetch) {
    if (!apiKey || !from) throw new Error("Resend is not configured.");
    this.apiKey = apiKey;
    this.from = from;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  async send(message: OutgoingEmail): Promise<ProviderResult> {
    try {
      const response = await this.fetchImpl(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": message.notificationId,
        },
        body: JSON.stringify({
          from: this.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          headers: { "X-Notification-Id": message.notificationId },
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
      const body = (await response.json()) as { id?: unknown };
      return typeof body.id === "string"
        ? { accepted: true, providerMessageId: body.id }
        : { accepted: false, error: "provider response without id", retry: "later" };
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      // A timeout may hide an accepted message: retry later (the idempotency key covers it).
      return name === "TimeoutError"
        ? { accepted: false, error: "provider timeout", retry: "later" }
        : { accepted: false, error: "provider unreachable", retry: "later-stop-run" };
    }
  }
}
