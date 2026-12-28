import { m } from "@/messages/en";

export default function Loading() {
  return (
    <p role="status" className="text-muted-foreground">
      {m.common.loading}
    </p>
  );
}
