import { GuestShell } from "@/components/guest-shell";
import { m } from "@/messages/en";

export default function TrackingNotFound() {
  return (
    <GuestShell>
      <h1 className="text-2xl font-semibold tracking-tight">{m.tracking.notFoundTitle}</h1>
      <p className="mt-3 text-muted-foreground">{m.tracking.notFoundBody}</p>
    </GuestShell>
  );
}
