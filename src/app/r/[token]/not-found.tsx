import { EmergencyNotice, GuestShell } from "@/components/guest-shell";
import { m } from "@/messages/en";

/** Same response for unknown, revoked, malformed, unavailable and disabled reporting codes. */
export default function GuestNotFound() {
  return (
    <GuestShell>
      <h1 className="text-2xl font-semibold tracking-tight">{m.guest.unavailableTitle}</h1>
      <p className="mt-3 text-muted-foreground">{m.guest.unavailableBody}</p>
      <div className="mt-6">
        <EmergencyNotice />
      </div>
    </GuestShell>
  );
}
