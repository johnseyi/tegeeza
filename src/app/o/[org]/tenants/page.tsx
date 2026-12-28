import type { Metadata } from "next";

import { AccessDenied } from "@/components/access-states";
import { Icon } from "@/components/icons";
import { EmptyState, Notice, PageHeader, Section, StatusBadge } from "@/components/ui/layout";
import { EmptyArt } from "@/components/ui/visuals";
import { TenantForm, TenantStatusForm } from "@/features/setup/forms";
import { can } from "@/features/workspace/permissions";
import { getWorkspace } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.tenants.title };

export default async function TenantsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "tenants.view")) return <AccessDenied />;
  const canManage = can(workspace.role, "tenants.manage");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tenant_companies")
    .select("id, name, status")
    .eq("organization_id", workspace.organization.id)
    .order("status")
    .order("name");
  if (error) throw new Error(toSafeError(error, "tenants.load").message);
  const tenants = data ?? [];

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader title={m.tenants.title} description={m.tenants.intro} />
      {canManage ? null : <Notice tone="info" title={m.tenants.readOnly} />}
      {tenants.length === 0 ? (
        <EmptyState title={m.tenants.none} illustration={<EmptyArt icon="company" />}>
          {canManage ? m.tenants.noneHelp : null}
        </EmptyState>
      ) : (
        <Section
          title={m.tenants.listTitle}
          description={canManage ? m.tenants.formerHelp : m.tenants.count(tenants.length)}
          flush
        >
          <ul className="divide-y divide-line border-t border-line">
            {tenants.map((tenant) => (
              <li
                key={tenant.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-5"
              >
                <span
                  aria-hidden="true"
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-tonal text-tonal-foreground [&_svg]:size-5"
                >
                  <Icon name="company" duotone />
                </span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium break-words">{tenant.name}</span>
                  <StatusBadge tone={tenant.status === "active" ? "positive" : "neutral"}>
                    {tenant.status === "active" ? m.tenants.active : m.tenants.former}
                  </StatusBadge>
                </div>
                {canManage ? (
                  <div className="w-full pl-12 sm:w-auto sm:pl-0">
                    <TenantStatusForm
                      org={workspace.organization.slug}
                      tenantCompanyId={tenant.id}
                      status={tenant.status}
                      name={tenant.name}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {canManage ? (
        <Section title={m.tenants.add} description={m.tenants.addHelp}>
          <TenantForm org={workspace.organization.slug} />
        </Section>
      ) : null}
    </div>
  );
}
