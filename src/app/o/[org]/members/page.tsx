import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/access-states";
import { buttonVariants } from "@/components/ui/button";
import { Avatar, Notice, PageHeader, Section, StatusBadge } from "@/components/ui/layout";
import { can, roleLabels } from "@/features/workspace/permissions";
import { getWorkspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.members.title };

export default async function MembersPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "members.view")) return <AccessDenied />;

  const supabase = await createClient();
  const { data: memberships, error } = await supabase
    .from("organization_memberships")
    .select("id, user_id, role, status")
    .eq("organization_id", workspace.organization.id)
    .order("created_at");
  if (error) throw new Error(toSafeError(error, "members.load").message);

  const userIds = (memberships ?? []).map((row) => row.user_id);
  const { data: profiles, error: profileError } = userIds.length
    ? await supabase.from("profiles").select("user_id, display_name").in("user_id", userIds)
    : { data: [], error: null };
  if (profileError) throw new Error(toSafeError(profileError, "members.profiles").message);
  const rows = memberships ?? [];
  const names = new Map((profiles ?? []).map((p) => [p.user_id, p.display_name]));

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader title={m.members.title} description={m.members.intro} />
      <Notice tone="info" title={m.members.addHelpTitle}>
        {m.members.addHelp}
      </Notice>
      <Section title={m.members.listTitle} description={m.members.count(rows.length)} flush>
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((member) => {
            const name = names.get(member.user_id) || m.members.unnamed;
            const isSelf = member.id === workspace.membershipId;
            return (
              <li key={member.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <Avatar name={name} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">
                    {name}
                    {isSelf ? (
                      <span className="text-muted-foreground"> ({m.members.you})</span>
                    ) : null}
                  </p>
                  <p className="text-[13px] leading-5 text-muted-foreground">
                    {roleLabels[member.role]}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:gap-3">
                  <StatusBadge tone={member.status === "active" ? "positive" : "warning"}>
                    {member.status === "active" ? m.members.active : m.members.suspended}
                  </StatusBadge>
                  {!isSelf ? (
                    <Link
                      aria-label={`${m.members.manage}: ${name}`}
                      href={`/o/${workspace.organization.slug}/members/${member.id}`}
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                    >
                      {m.members.manage}
                    </Link>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </Section>
    </div>
  );
}
