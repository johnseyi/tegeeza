import Link from "next/link";

import { Icon, type IconName } from "@/components/icons";
import { MenuDetails } from "@/components/menu-details";
import { Avatar } from "@/components/ui/layout";
import { BrandMark } from "@/components/ui/visuals";
import { type NavItem, WorkspaceNav } from "@/components/workspace-nav";
import { SignOutButton } from "@/features/auth/forms";
import { environmentLabel } from "@/lib/environment-label";
import { can, roleLabels } from "@/features/workspace/permissions";
import { getWorkspace, type Workspace } from "@/features/workspace/queries";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { m } from "@/messages/en";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ org: string }>;
}) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  const base = `/o/${workspace.organization.slug}`;

  const nav = (href: string, label: string, match: NavItem["match"], icon: IconName): NavItem => ({
    href,
    label,
    match,
    icon: <Icon name={icon} />,
    activeIcon: <Icon name={icon} duotone />,
  });
  const items: NavItem[] = [];
  if (can(workspace.role, "reports.view"))
    items.push(nav(`${base}/home`, m.nav.home, "exact", "home"));
  if (can(workspace.role, "reports.view"))
    items.push(nav(`${base}/requests`, m.nav.requests, "prefix", "requests"));
  if (can(workspace.role, "reports.view"))
    items.push(nav(`${base}/incidents`, m.nav.incidents, "prefix", "incidents"));
  if (
    can(workspace.role, "work.view") &&
    (workspace.role === "technician" || (await isPersonnel(workspace)))
  )
    items.push(nav(`${base}/work`, m.nav.work, "prefix", "work"));
  if (can(workspace.role, "company.view"))
    items.push(nav(`${base}/company`, m.nav.company, "prefix", "company"));
  if (can(workspace.role, "buildings.view"))
    items.push(nav(base, m.nav.overview, "exact-or-buildings", "buildings"));
  if (can(workspace.role, "personnel.view"))
    items.push(nav(`${base}/personnel`, m.nav.personnel, "prefix", "team"));
  if (can(workspace.role, "tenants.view"))
    items.push(nav(`${base}/tenants`, m.nav.tenants, "prefix", "tenants"));
  if (can(workspace.role, "members.view"))
    items.push(nav(`${base}/members`, m.nav.members, "prefix", "members"));
  if (can(workspace.role, "org.edit"))
    items.push(nav(`${base}/settings`, m.nav.settings, "prefix", "settings"));

  const sidebar = items.length > 0;
  const tabBar = items.length > 1;
  const home = items[0]?.href ?? base;
  const email = workspace.user.email ?? "";
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 flex min-h-14 items-center gap-3 bg-app-bar px-3 text-app-bar-foreground sm:px-4">
        <Link
          href={home}
          className="flex min-w-0 items-center gap-2.5 rounded-lg py-1.5 pr-2 outline-none focus-visible:ring-2 focus-visible:ring-app-bar-foreground lg:w-auto lg:max-w-sm"
        >
          <BrandMark className="size-8 shrink-0" />
          <span className="min-w-0">
            <span className="block text-[13px] leading-4 font-semibold break-words">
              {workspace.organization.name}
            </span>
            <span className="block text-xs leading-4 text-app-bar-muted">
              {roleLabels[workspace.role]}
            </span>
          </span>
        </Link>
        {can(workspace.role, "reports.view") ? (
          <form
            action={`${base}/requests`}
            role="search"
            className="hidden flex-1 justify-center lg:flex"
          >
            <label className="relative w-full max-w-lg">
              <span className="sr-only">{m.nav.search}</span>
              <Icon
                name="search"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-app-bar-muted"
              />
              <input
                type="search"
                name="q"
                placeholder={m.nav.searchPlaceholder}
                className="h-9 w-full rounded-lg bg-app-bar-field pr-3 pl-9 text-[13px] text-app-bar-foreground outline-none placeholder:text-app-bar-muted focus-visible:ring-2 focus-visible:ring-app-bar-foreground"
              />
            </label>
          </form>
        ) : null}
        <MenuDetails className="group relative ml-auto">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-1.5 outline-none hover:bg-app-bar-hover focus-visible:ring-2 focus-visible:ring-app-bar-foreground">
            <span className="sr-only">{m.nav.account}</span>
            <Avatar name={email} size="md" />
            <Icon
              name="chevronDown"
              className="hidden size-3.5 text-app-bar-muted transition-transform duration-150 ease-out group-open:rotate-180 sm:block"
            />
          </summary>
          <div className="absolute top-full right-0 z-50 mt-2 w-72 rounded-xl bg-surface p-1.5 text-foreground shadow-float">
            <div className="flex items-center gap-3 px-2.5 py-2.5">
              <Avatar name={email} size="lg" />
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{m.nav.signedInAs}</p>
                <p className="text-[13px] font-semibold break-all">{email}</p>
                <p className="text-xs text-muted-foreground">
                  {roleLabels[workspace.role]} · {workspace.organization.name}
                </p>
              </div>
            </div>
            <div className="my-1 border-t border-line" />
            <Link
              href="/workspaces?choose"
              className="flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon name="switch" className="size-4 text-muted-foreground" />
              {m.workspaces.switch}
            </Link>
            <SignOutButton inMenu icon={<Icon name="signOut" className="size-4" />} />
          </div>
        </MenuDetails>
      </header>
      {sidebar ? (
        <WorkspaceNav
          items={items}
          label={m.nav.label}
          moreLabel={m.nav.more}
          moreIcon={<Icon name="more" />}
        />
      ) : null}
      <main id="main" className={cn("min-w-0", sidebar && "lg:pl-60", tabBar && "pb-24 lg:pb-0")}>
        <div className="mx-auto w-full max-w-[1120px] px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          {children}
          {environmentLabel() ? (
            <p className="mt-10 text-xs text-muted-foreground">
              {m.app.name} · {environmentLabel()}
            </p>
          ) : null}
        </div>
      </main>
    </div>
  );
}

/** Only list "My work" for a building manager who is actually on the maintenance team. */
async function isPersonnel(workspace: Workspace): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("maintenance_personnel")
    .select("id")
    .eq("organization_id", workspace.organization.id)
    .eq("membership_id", workspace.membershipId)
    .maybeSingle();
  return Boolean(data);
}
