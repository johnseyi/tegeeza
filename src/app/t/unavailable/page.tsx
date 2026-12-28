import { notFound } from "next/navigation";

/** Neutral 404 for unknown, revoked or expired tracking links (renders t/not-found.tsx). */
export default function TrackingUnavailablePage() {
  notFound();
}
