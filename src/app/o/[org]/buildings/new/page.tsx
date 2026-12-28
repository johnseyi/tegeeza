import type { Metadata } from "next";
import Link from "next/link";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { PageHeader } from "@/components/ui/layout";
import { BuildingForm } from "@/features/setup/forms";
import { can } from "@/features/workspace/permissions";
import { getWorkspace } from "@/features/workspace/queries";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.building.newTitle };

export default async function NewBuildingPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "buildings.create")) return <AccessDenied />;
  const base = `/o/${workspace.organization.slug}`;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={m.building.newTitle}
        backLink={
          <Link href={base} className="inline-flex min-h-6 items-center gap-1 text-link">
            <Icon name="chevronLeft" className="size-3.5" />
            {m.building.back}
          </Link>
        }
      />
      <section
        aria-labelledby="section-building-details"
        className="grid gap-3 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-6"
      >
        <div className="flex flex-col gap-3">
          <div>
            <h2 id="section-building-details" className="text-[15px] leading-6 font-semibold">
              {m.building.details}
            </h2>
            <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
              {m.building.newIntro}
            </p>
          </div>
          <span
            aria-hidden="true"
            className="hidden size-12 items-center justify-center rounded-xl bg-tonal text-tonal-foreground lg:flex"
          >
            <Icon name="buildings" duotone className="size-6" />
          </span>
        </div>
        <div className="rounded-xl bg-surface p-4 shadow-card sm:p-5">
          <BuildingForm org={workspace.organization.slug} />
        </div>
      </section>
    </div>
  );
}
