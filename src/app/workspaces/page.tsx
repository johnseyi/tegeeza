import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Icon } from "@/components/icons";
import { Avatar, EmptyState } from "@/components/ui/layout";
import { EmptyArt } from "@/components/ui/visuals";
import { PublicHeading, PublicShell } from "@/components/public-shell";
import { SignOutButton } from "@/features/auth/forms";
import { roleLabels } from "@/features/workspace/permissions";
import { listWorkspaces } from "@/features/workspace/queries";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.workspaces.title };

export default async function WorkspacesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const workspaces = await listWorkspaces();
  const { choose } = await searchParams;
  // One workspace: go straight there (unless the user explicitly asked to choose).
  if (workspaces.length === 1 && choose === undefined) {
    redirect(`/o/${workspaces[0]!.slug}`);
  }

  return (
    <PublicShell width="list">
      <PublicHeading title={m.workspaces.title} intro={m.workspaces.intro} />
      <div className="mt-6">
        {workspaces.length === 0 ? (
          <EmptyState title={m.workspaces.none} illustration={<EmptyArt icon="buildings" />}>
            {m.workspaces.noneHelp}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-xl bg-surface shadow-card">
            {workspaces.map((workspace) => (
              <li key={workspace.slug}>
                <Link
                  href={`/o/${workspace.slug}`}
                  className="flex min-h-16 items-center gap-3 px-4 py-3 outline-none transition-colors duration-150 ease-out hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5"
                >
                  <Avatar name={workspace.name} size="lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold break-words">{workspace.name}</span>
                    <span className="block text-[13px] text-muted-foreground">
                      {roleLabels[workspace.role]}
                    </span>
                  </span>
                  <Icon name="chevron" className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-6 flex justify-center">
        <SignOutButton />
      </div>
    </PublicShell>
  );
}
