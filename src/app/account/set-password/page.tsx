import type { Metadata } from "next";

import { Notice } from "@/components/ui/layout";
import { PublicCard, PublicHeading, PublicShell } from "@/components/public-shell";
import { SetPasswordForm } from "@/features/auth/forms";
import { requireUser } from "@/features/auth/session";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.auth.setPasswordTitle };

export default async function SetPasswordPage() {
  const user = await requireUser("/account/set-password");
  if (!user.recentLinkSignIn) {
    return (
      <PublicShell>
        <PublicCard>
          <PublicHeading title={m.auth.setPasswordTitle} />
          <div className="mt-5">
            <Notice tone="info" title={m.auth.recoveryRequired} />
          </div>
        </PublicCard>
      </PublicShell>
    );
  }
  return (
    <PublicShell>
      <PublicCard>
        <PublicHeading title={m.auth.setPasswordTitle} intro={m.auth.setPasswordIntro} />
        <div className="mt-6">
          <SetPasswordForm />
        </div>
      </PublicCard>
    </PublicShell>
  );
}
