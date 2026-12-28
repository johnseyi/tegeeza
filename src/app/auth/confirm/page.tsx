import type { Metadata } from "next";

import { Notice } from "@/components/ui/layout";
import { PublicCard, PublicHeading, PublicShell } from "@/components/public-shell";
import { ConfirmRecoveryForm } from "@/features/auth/forms";
import { isRecoveryTokenHash } from "@/features/auth/recovery";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.auth.confirmTitle };

/**
 * Landing page for emailed password links. Visiting it (GET) changes nothing: the
 * single-use token is only verified when the person presses Continue (POST). This stops
 * email link scanners from consuming tokens and prevents a link from silently swapping
 * the session already open in this browser (login CSRF). Headers: no-store, no-referrer
 * (next.config.ts).
 */
export default async function ConfirmPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token_hash: tokenHash, type } = await searchParams;
  const valid =
    type === "recovery" && typeof tokenHash === "string" && isRecoveryTokenHash(tokenHash);

  return (
    <PublicShell>
      <PublicCard>
        <PublicHeading
          title={m.auth.confirmTitle}
          intro={valid ? m.auth.confirmIntro : undefined}
        />
        {valid ? (
          <div className="mt-6">
            <ConfirmRecoveryForm tokenHash={tokenHash} />
          </div>
        ) : (
          <div className="mt-5">
            <Notice tone="error" title={m.auth.linkInvalid} />
          </div>
        )}
      </PublicCard>
    </PublicShell>
  );
}
