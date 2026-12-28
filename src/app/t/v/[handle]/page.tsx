import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { TrackingServiceError, TrackingView } from "@/features/guest/tracking-view";
import { intakeEnabled } from "@/lib/intake/db";
import { trackTicket } from "@/lib/intake/service";
import { TRACKING_COOKIE, tokenForHandle, trackingCsrfToken } from "@/lib/intake/tracking-session";
import { m } from "@/messages/en";

export const metadata: Metadata = {
  title: m.tracking.title,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Token-free tracking view (GEN-008 §14). Shows a ticket only when this browser holds the
 * path-scoped cookie whose token derives exactly this handle, and the database still accepts
 * the token (revocation/expiry). Anything else gets the same neutral 404 page.
 */
export default async function TrackingSessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ handle: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!intakeEnabled()) notFound();
  const { handle } = await params;
  const token = tokenForHandle(handle, (await cookies()).get(TRACKING_COOKIE)?.value);
  if (!token) notFound();
  const ticket = await trackTicket(token);
  if (ticket === "error") return <TrackingServiceError />;
  if (!ticket) notFound();
  const csrf = trackingCsrfToken(handle, token);
  const raw = (await searchParams).notice;
  const key = Array.isArray(raw) ? raw[0] : raw;
  // Only fixed outcome codes produce text (nothing from the URL is reflected).
  const notice = key && Object.hasOwn(m.tracking.notices, key) ? m.tracking.notices[key] : null;
  return (
    <TrackingView
      ticket={ticket}
      notice={notice}
      actions={csrf ? { action: `/t/v/${handle}/action`, csrf } : undefined}
    />
  );
}
