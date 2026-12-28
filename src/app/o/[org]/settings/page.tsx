import type { Metadata } from "next";

import { AccessDenied } from "@/components/access-states";
import { PageHeader } from "@/components/ui/layout";
import { OrganizationProfileForm } from "@/features/organization/forms";
import { supportedTimeZones } from "@/features/organization/locales";
import { can } from "@/features/workspace/permissions";
import { getWorkspace } from "@/features/workspace/queries";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.settings.title };

export default async function SettingsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "org.edit")) return <AccessDenied />;
  const { organization } = workspace;
  const timeZones = supportedTimeZones();
  if (!timeZones.includes(organization.timezone)) timeZones.unshift(organization.timezone);

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader title={m.settings.title} description={m.settings.intro} />
      <section
        aria-labelledby="settings-profile"
        className="flex flex-col gap-3 lg:flex-row lg:items-start lg:gap-8"
      >
        <div className="lg:w-72 lg:shrink-0 lg:pt-1">
          <h2 id="settings-profile" className="text-[15px] leading-6 font-semibold">
            {m.settings.profileTitle}
          </h2>
          <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
            {m.settings.profileIntro}
          </p>
        </div>
        <div className="min-w-0 flex-1 rounded-xl bg-surface shadow-card">
          <dl className="border-b border-line px-4 py-4 sm:px-5">
            <dt className="text-[13px] font-medium">{m.settings.slug}</dt>
            <dd className="mt-1">
              <span className="inline-flex rounded-md bg-muted px-2 py-0.5 font-medium break-all">
                /o/{organization.slug}
              </span>
              <span className="mt-1 block text-[13px] leading-5 text-muted-foreground">
                {m.settings.slugHint}
              </span>
            </dd>
          </dl>
          <div className="px-4 pt-4 pb-5 sm:px-5">
            <OrganizationProfileForm
              org={organization.slug}
              name={organization.name}
              timezone={organization.timezone}
              locale={organization.locale}
              timeZones={timeZones}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
