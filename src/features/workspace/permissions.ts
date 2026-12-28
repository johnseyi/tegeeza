import type { Database } from "@/lib/supabase/database.types";

export type MembershipRole = Database["public"]["Enums"]["membership_role"];

/**
 * What each role may do in the setup experience (SPRINT_003_PLAN §5). This mirrors the RLS
 * policies so the UI only offers actions that will succeed, and server actions can refuse
 * early with a clear message. It is NOT the security boundary: the database (RLS, guards)
 * enforces every rule again, and building-level scope (assigned buildings) is decided there.
 */
export type Capability =
  | "org.edit"
  | "buildings.view"
  | "buildings.create"
  | "buildings.edit"
  | "structure.manage" // floors and spaces (assigned buildings for managers)
  | "tenants.view"
  | "tenants.manage"
  | "occupancy.manage" // record and end (assigned buildings for managers)
  | "members.view"
  | "members.manage"
  | "access.manage"
  | "reporting.manage" // QR reporting codes (assigned buildings for managers)
  | "reports.view" // requests inbox and ticket workspace (assigned buildings for managers)
  | "requests.manage" // acknowledge, assign, priority, publish, cancel (DEC-046)
  | "emergency.manage" // building emergency guidance (assigned buildings for managers)
  | "personnel.view"
  | "personnel.manage" // maintenance team: organisation administrators only
  | "work.view" // technician workspace: own assignments only
  | "company.view"; // tenant representative: own company's requests (public view + confirm/reopen)

const MATRIX: Record<MembershipRole, ReadonlySet<Capability>> = {
  org_admin: new Set<Capability>([
    "org.edit",
    "buildings.view",
    "buildings.create",
    "buildings.edit",
    "structure.manage",
    "tenants.view",
    "tenants.manage",
    "occupancy.manage",
    "members.view",
    "members.manage",
    "access.manage",
    "reporting.manage",
    "reports.view",
    "requests.manage",
    "emergency.manage",
    "personnel.view",
    "personnel.manage",
  ]),
  building_manager: new Set<Capability>([
    "buildings.view",
    "structure.manage",
    "tenants.view",
    "occupancy.manage",
    "reporting.manage",
    "reports.view",
    "requests.manage",
    "emergency.manage",
    "personnel.view",
    "work.view", // a building manager may also be maintenance personnel
  ]),
  technician: new Set<Capability>(["work.view"]),
  tenant_rep: new Set<Capability>(["company.view"]),
};

export function can(role: MembershipRole, capability: Capability): boolean {
  return MATRIX[role].has(capability);
}

export const roleLabels: Record<MembershipRole, string> = {
  org_admin: "Organisation administrator",
  building_manager: "Building manager",
  technician: "Maintenance technician",
  tenant_rep: "Tenant representative",
};
