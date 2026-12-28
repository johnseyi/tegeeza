import { NotFoundOrNoAccess } from "@/components/access-states";
import { PublicShell } from "@/components/public-shell";

export default function NotFound() {
  return (
    <PublicShell>
      <NotFoundOrNoAccess />
    </PublicShell>
  );
}
