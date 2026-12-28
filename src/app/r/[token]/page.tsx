import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { EmergencyNotice, GuestShell } from "@/components/guest-shell";
import { GuestReportForm } from "@/features/guest/report-form";
import { env } from "@/lib/env";
import { resolveLocation } from "@/lib/intake/service";
import { m } from "@/messages/en";

export const metadata: Metadata = {
  title: m.guest.pageTitle,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Guest report page. Unknown, malformed, revoked, non-reportable and DISABLED all render the
 * same neutral not-found page; nothing about the organisation or tenants is ever shown.
 */
export default async function GuestReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const location = await resolveLocation(token);
  if (location === "error") {
    return (
      <GuestShell>
        <h1 className="text-2xl font-semibold tracking-tight">{m.guest.serviceTitle}</h1>
        <p className="mt-3 text-muted-foreground">{m.guest.serviceBody}</p>
        <div className="mt-6">
          <EmergencyNotice />
        </div>
      </GuestShell>
    );
  }
  if (!location) notFound();
  // ACTIVATION-001: valid sign, building not open for online reporting (usability check; the
  // database refuses new reports regardless).
  if ("closed" in location) {
    return (
      <GuestShell>
        <h1 className="text-2xl font-semibold tracking-tight">{m.guest.reportingClosedTitle}</h1>
        <div className="mt-4 rounded-lg bg-surface p-5 shadow-card">
          <p className="text-sm text-muted-foreground">{m.guest.reportingClosedLocationIntro}</p>
          <p className="mt-1 text-lg font-semibold">{location.buildingName}</p>
          <p className="font-medium">{location.locationLabel}</p>
        </div>
        <p className="mt-4">{m.guest.reportingClosedBody}</p>
        <p className="mt-3">{m.guest.reportingClosedTracking}</p>
        <div className="mt-6">
          <EmergencyNotice guidance={location.emergency} />
        </div>
      </GuestShell>
    );
  }

  return (
    <GuestShell>
      <h1 className="text-2xl font-semibold tracking-tight">{m.guest.pageTitle}</h1>
      <div className="mt-4 rounded-lg bg-surface p-5 shadow-card">
        <p className="text-sm text-muted-foreground">{m.guest.locationIntro}</p>
        <p className="mt-1 text-lg font-semibold">{location.buildingName}</p>
        <p className="font-medium">{location.locationLabel}</p>
      </div>
      <div className="mt-4">
        <EmergencyNotice guidance={location.emergency} />
      </div>
      <div className="mt-6">
        <GuestReportForm
          categories={location.categories}
          photosEnabled={env.GUEST_PHOTOS_ENABLED === "true"}
        />
      </div>
    </GuestShell>
  );
}
