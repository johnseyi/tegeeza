import "server-only";

import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { requireUser, type SessionUser } from "@/features/auth/session";
import type { MembershipRole } from "@/features/workspace/permissions";
import { toSafeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";

/** The Data API rejected the session (revoked, too old or idle — DEC-038). */
export function endSessionIfRejected(error: { code?: string } | null) {
  if (error?.code === "PT401") redirect("/auth/session-ended");
}

export const slugSchema = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/);
export const idSchema = z.uuid();

export type WorkspaceSummary = {
  slug: string;
  name: string;
  role: MembershipRole;
};

export type Workspace = {
  user: SessionUser;
  organization: { id: string; slug: string; name: string; timezone: string; locale: string };
  role: MembershipRole;
  membershipId: string;
};

/** Organisations the signed-in user can work in (active memberships only). */
export async function listWorkspaces(): Promise<WorkspaceSummary[]> {
  const user = await requireUser("/workspaces");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organization_memberships")
    .select("role, organization:organizations!inner(slug, name)")
    .eq("user_id", user.id)
    .eq("status", "active")
    .order("created_at");
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "workspaces.list").message);
  return (data ?? [])
    .map((row) => ({ slug: row.organization.slug, name: row.organization.name, role: row.role }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Resolves `/o/[org]` for the signed-in user. Unknown slugs, organisations the user cannot
 * see, and organisations where the user has no ACTIVE membership all produce the same
 * not-found response, so the route never reveals whether an organisation exists.
 */
export const getWorkspace = cache(async (rawSlug: string): Promise<Workspace> => {
  const parsed = slugSchema.safeParse(rawSlug);
  const user = await requireUser(`/o/${parsed.success ? parsed.data : ""}`);
  if (!parsed.success) notFound();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organization_memberships")
    .select("id, role, organization:organizations!inner(id, slug, name, timezone, locale)")
    .eq("user_id", user.id)
    .eq("status", "active")
    .eq("organization.slug", parsed.data)
    .maybeSingle();
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "workspaces.get").message);
  if (!data) notFound();

  return { user, organization: data.organization, role: data.role, membershipId: data.id };
});

export type Building = {
  id: string;
  name: string;
  address: string | null;
  timezone: string;
};

/** A building in the workspace that the user can access (RLS decides), else not-found. */
export const getBuilding = cache(async (workspace: Workspace, rawId: string): Promise<Building> => {
  const parsed = idSchema.safeParse(rawId);
  if (!parsed.success) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("buildings")
    .select("id, name, address, timezone")
    .eq("organization_id", workspace.organization.id)
    .eq("id", parsed.data)
    .maybeSingle();
  endSessionIfRejected(error);
  if (error) throw new Error(toSafeError(error, "buildings.get").message);
  if (!data) notFound();
  return data;
});
