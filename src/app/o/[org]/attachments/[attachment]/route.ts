import { type NextRequest, NextResponse } from "next/server";

import { can } from "@/features/workspace/permissions";
import { getWorkspace, idSchema } from "@/features/workspace/queries";
import { createClient } from "@/lib/supabase/server";

/**
 * Staff-only photo delivery. Access = an active staff session (checked by the database on
 * every request, DEC-038) + RLS on the attachment: organisation admins, assigned building
 * managers, and technicians for tickets they are or were assigned to (via the ticket policy).
 * There are no public or long-lived URLs; each view is authorised individually.
 */
export const dynamic = "force-dynamic";

const DENY = () =>
  new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ org: string; attachment: string }> },
) {
  const { org, attachment } = await params;
  const workspace = await getWorkspace(org); // redirects to sign-in if needed; 404 for other orgs
  if (!can(workspace.role, "reports.view") && !can(workspace.role, "work.view")) return DENY();
  const id = idSchema.safeParse(attachment);
  if (!id.success) return DENY();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ticket_attachments")
    .select(
      "content_type, status, content:ticket_attachment_content!ticket_attachment_content_same_org(content)",
    )
    .eq("organization_id", workspace.organization.id)
    .eq("id", id.data)
    .maybeSingle();
  if (error || !data || data.status !== "validated") return DENY();
  const row = Array.isArray(data.content) ? data.content[0] : data.content;
  const hex = typeof row?.content === "string" ? row.content : "";
  if (!hex.startsWith("\\x")) return DENY();
  const bytes = Buffer.from(hex.slice(2), "hex");

  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": data.content_type,
      "Content-Length": String(bytes.length),
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": 'inline; filename="report-photo.jpg"',
      "Referrer-Policy": "no-referrer",
    },
  });
}
