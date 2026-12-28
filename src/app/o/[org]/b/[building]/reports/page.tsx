import { redirect } from "next/navigation";

import { getWorkspace, idSchema } from "@/features/workspace/queries";

/** The Sprint 005 receipt view is superseded by the requests inbox (GEN-008 §6). */
export default async function ReportsRedirect({
  params,
}: {
  params: Promise<{ org: string; building: string }>;
}) {
  const { org, building } = await params;
  const workspace = await getWorkspace(org);
  const id = idSchema.safeParse(building);
  redirect(`/o/${workspace.organization.slug}/requests${id.success ? `?building=${id.data}` : ""}`);
}
