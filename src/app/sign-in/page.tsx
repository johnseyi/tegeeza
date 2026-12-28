import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Notice } from "@/components/ui/layout";
import { PublicCard, PublicHeading, PublicShell } from "@/components/public-shell";
import { SignInForm } from "@/features/auth/forms";
import { getSessionUser } from "@/features/auth/session";
import { safeNextPath } from "@/lib/security/safe-redirect";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.auth.signInTitle };

const REASONS = {
  "session-expired": { tone: "info", text: m.auth.sessionExpired },
  "signed-out": { tone: "info", text: m.auth.signedOut },
  "link-invalid": { tone: "error", text: m.auth.linkInvalid },
} as const;

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : undefined);
  if (await getSessionUser()) redirect(next);

  const reasonKey = typeof params.reason === "string" ? params.reason : "";
  const reason = reasonKey in REASONS ? REASONS[reasonKey as keyof typeof REASONS] : null;

  return (
    <PublicShell brandPanel>
      {reason ? (
        <div className="mb-4">
          <Notice tone={reason.tone} title={reason.text} />
        </div>
      ) : null}
      <PublicCard>
        <PublicHeading title={m.auth.signInTitle} intro={m.auth.signInIntro} />
        <div className="mt-6">
          <SignInForm next={next} />
        </div>
      </PublicCard>
      <p className="mt-5 px-2 text-center text-[13px] leading-5 text-muted-foreground">
        {m.auth.noPublicSignup}
      </p>
    </PublicShell>
  );
}
