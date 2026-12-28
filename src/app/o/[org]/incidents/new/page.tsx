import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";

import { AccessDenied } from "@/components/access-states";
import { Notice, PageHeader, Section } from "@/components/ui/layout";
import { CategoryIcon } from "@/components/ui/visuals";
import { CreateIncidentForm } from "@/features/incidents/forms";
import { TicketStatusBadge } from "@/features/operations/ui";
import { can } from "@/features/workspace/permissions";
import { endSessionIfRejected, getWorkspace, idSchema } from "@/features/workspace/queries";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { m } from "@/messages/en";

export const metadata: Metadata = { title: m.incidents.newTitle };

/** Selected inbox reports → one incident (same building, still open). The DB re-checks all. */
export default async function NewIncidentPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org } = await params;
  const workspace = await getWorkspace(org);
  if (!can(workspace.role, "requests.manage")) return <AccessDenied />;
  const raw = (await searchParams).ticket;
  const ids = z
    .array(idSchema)
    .max(100)
    .safeParse(Array.isArray(raw) ? raw : raw ? [raw] : []);
  const supabase = await createClient();
  const { data, error } =
    ids.success && ids.data.length
      ? await supabase
          .from("ticket_inbox")
          .select(
            "id, reference, status, building_id, building_name, floor_label, space_name, category_key, category_label",
          )
          .eq("organization_id", workspace.organization.id)
          .in("id", ids.data)
          .not("status", "in", "(closed,cancelled)")
      : { data: [], error: null };
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "incidents.new").message);
  const rows = data ?? [];
  const buildings = new Set(rows.map((r) => r.building_id));
  const back = (
    <Link
      href={`/o/${workspace.organization.slug}/requests`}
      className="inline-flex min-h-6 items-center text-link"
    >
      {m.ticket.backToRequests}
    </Link>
  );
  if (rows.length === 0 || buildings.size !== 1) {
    return (
      <div className="flex flex-col gap-4 lg:gap-5">
        <PageHeader title={m.incidents.newTitle} backLink={back} />
        <Notice tone="error" title={m.incidents.needOneBuilding} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <PageHeader title={m.incidents.newTitle} description={m.incidents.newIntro} backLink={back} />
      <Section
        title={m.incidents.selected}
        description={m.incidents.reportCount(rows.length)}
        flush
      >
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((r) => (
            <li key={r.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
              <CategoryIcon category={r.category_key} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-semibold">{r.reference}</span>
                    <span>{r.category_label}</span>
                  </p>
                  <TicketStatusBadge status={r.status ?? "reported"} />
                </div>
                <p className="mt-0.5 text-[13px] break-words text-muted-foreground">
                  {r.building_name} · {r.floor_label} · {r.space_name}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={m.incidents.create}>
        <CreateIncidentForm
          org={workspace.organization.slug}
          buildingId={[...buildings][0]!}
          ticketIds={rows.map((r) => r.id!).filter(Boolean)}
        />
      </Section>
    </div>
  );
}
