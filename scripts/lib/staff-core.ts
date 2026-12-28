/**
 * Operator-only local staff provisioning (D3-1, GEN-005 §5). Used by scripts/staff.ts and by
 * test tooling. Never imported by application code (enforced by a unit test).
 */
import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  assertNotProduction,
  localSql,
  readLocalStatus,
  sqlLiteral,
  type LocalStatus,
} from "./local-supabase.ts";

export const ROLES = ["org_admin", "building_manager", "technician", "tenant_rep"] as const;
export type Role = (typeof ROLES)[number];

/** Synthetic identities only: the reserved `.test` top-level domain (RFC 2606). */
const SYNTHETIC_EMAIL =
  /^[a-z0-9](?:[a-z0-9._+-]{0,62})@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+test$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;

export class ProvisioningError extends Error {
  override readonly name = "ProvisioningError";
}

export function validateEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!SYNTHETIC_EMAIL.test(email) || email.length > 254) {
    throw new ProvisioningError(
      "Only synthetic identities are allowed: use an address ending in .test (e.g. name@example.test).",
    );
  }
  return email;
}

export function validateSlug(raw: string): string {
  if (!SLUG.test(raw))
    throw new ProvisioningError(
      "Organisation slug must be 3–63 lowercase letters, digits or hyphens.",
    );
  return raw;
}

export function validateRole(raw: string | undefined): Role {
  if (!raw || !(ROLES as readonly string[]).includes(raw)) {
    throw new ProvisioningError(`An explicit --role is required: one of ${ROLES.join(", ")}.`);
  }
  return raw as Role;
}

function validateText(raw: string, label: string, max: number): string {
  const value = raw.trim();
  if (value.length < 1 || value.length > max || /[\u0000-\u001f]/.test(value)) {
    throw new ProvisioningError(`${label} must be 1–${max} printable characters.`);
  }
  return value;
}

/** A random password nobody sees; the person sets their own through the recovery link. */
export function unusablePassword(): string {
  return randomBytes(32).toString("base64url");
}

function adminClient(status: LocalStatus): SupabaseClient {
  return createClient(status.apiUrl, status.secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function findUserId(email: string): string | null {
  const rows = localSql<{ id: string }>(
    `select id from auth.users where lower(email) = ${sqlLiteral(email)} limit 1`,
  );
  return rows[0]?.id ?? null;
}

export type ProvisionInput = {
  email: string;
  org: string;
  role: string | undefined;
  displayName?: string | undefined;
  tenantCompany?: string | undefined;
  /** Creates the organisation with this person as its first administrator (operator only). */
  bootstrapOrgName?: string | undefined;
  /** For automation/tests only. Omit to send a recovery link instead (no shared passwords). */
  password?: string | undefined;
};

export type ProvisionResult = {
  userId: string;
  membershipId: string;
  createdAccount: boolean;
  recoverySent: boolean;
};

export async function provisionStaff(
  input: ProvisionInput,
  status: LocalStatus = readLocalStatus(),
): Promise<ProvisionResult> {
  assertNotProduction();
  const email = validateEmail(input.email);
  const org = validateSlug(input.org);
  const role = validateRole(input.role);
  // Default to the (synthetic) email local part so administrators can tell members apart.
  const displayName = validateText(input.displayName ?? email.split("@")[0]!, "Display name", 200);
  const tenantCompany = input.tenantCompany
    ? validateText(input.tenantCompany, "Tenant company", 200)
    : undefined;
  if ((role === "tenant_rep") !== (tenantCompany !== undefined)) {
    throw new ProvisioningError(
      "--tenant-company is required for tenant_rep and not allowed for other roles.",
    );
  }
  if (input.bootstrapOrgName !== undefined && role !== "org_admin") {
    throw new ProvisioningError(
      "A new organisation can only be created with an org_admin as its first member.",
    );
  }
  if (input.password !== undefined && (input.password.length < 12 || input.password.length > 128)) {
    throw new ProvisioningError("Password must be 12–128 characters.");
  }

  // 1. Pre-flight checks before anything is created.
  const orgRows = localSql<{ id: string }>(
    `select id from public.organizations where slug = ${sqlLiteral(org)}`,
  );
  if (input.bootstrapOrgName !== undefined) {
    validateText(input.bootstrapOrgName, "Organisation name", 200);
    if (orgRows.length > 0) throw new ProvisioningError(`Organisation "${org}" already exists.`);
  } else if (orgRows.length === 0) {
    throw new ProvisioningError(
      `Organisation "${org}" does not exist. Use --bootstrap-org-name to create it.`,
    );
  }
  if (tenantCompany !== undefined) {
    const tc = localSql(
      `select 1 from public.tenant_companies tc join public.organizations o on o.id = tc.organization_id
       where o.slug = ${sqlLiteral(org)} and tc.name = ${sqlLiteral(tenantCompany)} and tc.status = 'active'`,
    );
    if (tc.length === 0)
      throw new ProvisioningError(
        `Active tenant company "${tenantCompany}" not found in "${org}".`,
      );
  }

  // 2. Account (reuse an existing synthetic account, e.g. someone in several organisations).
  let userId = findUserId(email);
  const createdAccount = userId === null;
  const admin = adminClient(status);
  if (userId === null) {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: input.password ?? unusablePassword(),
      email_confirm: true,
      user_metadata: { display_name: displayName },
    });
    if (error || !data.user)
      throw new ProvisioningError("Could not create the account in local Auth.");
    userId = data.user.id;
  }

  // 3. Membership (or organisation bootstrap). Compensate on failure so no orphan account remains.
  let membershipId: string;
  try {
    if (input.bootstrapOrgName !== undefined) {
      localSql(
        `select private.bootstrap_organization(${sqlLiteral(org)}, ${sqlLiteral(input.bootstrapOrgName.trim())}, ${sqlLiteral(userId)}::uuid)`,
      );
      const rows = localSql<{ id: string }>(
        `select m.id from public.organization_memberships m join public.organizations o on o.id = m.organization_id
         where o.slug = ${sqlLiteral(org)} and m.user_id = ${sqlLiteral(userId)}::uuid`,
      );
      membershipId = rows[0]?.id ?? "";
    } else {
      const rows = localSql<{ id: string }>(
        `insert into public.organization_memberships (organization_id, user_id, role, tenant_company_id)
         select o.id, ${sqlLiteral(userId)}::uuid, ${sqlLiteral(role)}::public.membership_role,
                ${tenantCompany !== undefined ? "(select tc.id from public.tenant_companies tc where tc.organization_id = o.id and tc.name = " + sqlLiteral(tenantCompany) + ")" : "null"}
         from public.organizations o where o.slug = ${sqlLiteral(org)}
         returning id`,
      );
      membershipId = rows[0]?.id ?? "";
    }
    if (!membershipId) throw new ProvisioningError("Membership was not created.");
  } catch (error) {
    if (createdAccount) {
      const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
      if (deleteError) {
        throw new ProvisioningError(
          `Membership failed AND the new account could not be removed. Remove it with: node scripts/staff.ts delete-account --email ${email}`,
        );
      }
    }
    if (error instanceof ProvisioningError) throw error;
    const detail =
      error instanceof Error && /duplicate key/.test(error.message) ? " (already a member)" : "";
    throw new ProvisioningError(
      `Membership could not be created${detail}.${createdAccount ? " The new account was removed again, so nothing was left behind." : ""}`,
    );
  }

  // 4. Let the person choose their own password (local email → Mailpit).
  let recoverySent = false;
  if (input.password === undefined) recoverySent = await sendRecovery(email, status);
  return { userId, membershipId, createdAccount, recoverySent };
}

/**
 * LOCAL AUTOMATION ONLY: set the password of an EXISTING synthetic account, so repeatable test
 * runs (each with its own random password) can reuse accounts created by an earlier run.
 * Refuses non-synthetic addresses. Returns false when the account does not exist.
 */
export async function setLocalTestPassword(
  rawEmail: string,
  password: string,
  status: LocalStatus,
): Promise<boolean> {
  assertNotProduction();
  const email = validateEmail(rawEmail);
  if (!/@(example\.(test|com|org|net)|[a-z0-9.-]+\.test)$/.test(email)) {
    throw new ProvisioningError("Only synthetic test accounts can be updated this way.");
  }
  if (password.length < 12 || password.length > 128) {
    throw new ProvisioningError("Password must be 12 to 128 characters.");
  }
  const [user] = localSql<{ id: string }>(
    `select id from auth.users where email = ${sqlLiteral(email)}`,
  );
  if (!user) return false;
  const { error } = await adminClient(status).auth.admin.updateUserById(user.id, { password });
  if (error) throw new ProvisioningError("Could not update the test account.");
  return true;
}

export async function sendRecovery(
  rawEmail: string,
  status: LocalStatus = readLocalStatus(),
): Promise<boolean> {
  const email = validateEmail(rawEmail);
  const client = createClient(status.apiUrl, status.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error } = await client.auth.resetPasswordForEmail(email);
  return !error;
}

/** Removes a person's membership in one organisation. The last-admin guard still applies. */
export function removeMembership(rawEmail: string, rawOrg: string): number {
  assertNotProduction();
  const email = validateEmail(rawEmail);
  const org = validateSlug(rawOrg);
  try {
    const rows = localSql(
      `delete from public.organization_memberships m using public.organizations o, auth.users u
       where o.id = m.organization_id and u.id = m.user_id and o.slug = ${sqlLiteral(org)} and lower(u.email) = ${sqlLiteral(email)}
       returning m.id`,
    );
    return rows.length;
  } catch (error) {
    if (error instanceof Error && error.message.includes("at least one active administrator")) {
      throw new ProvisioningError(
        "This person is the organisation's last active administrator. Make someone else an administrator first (ownership transfer), then retry.",
      );
    }
    throw new ProvisioningError("Membership could not be removed.");
  }
}

/** Deletes a synthetic account entirely (all memberships cascade; last-admin guard applies). */
export async function deleteAccount(
  rawEmail: string,
  status: LocalStatus = readLocalStatus(),
): Promise<boolean> {
  assertNotProduction();
  const email = validateEmail(rawEmail);
  const userId = findUserId(email);
  if (!userId) return false;
  const lastAdminOf = localSql<{ slug: string }>(
    `select o.slug from public.organization_memberships m join public.organizations o on o.id = m.organization_id
     where m.user_id = ${sqlLiteral(userId)}::uuid and m.role = 'org_admin' and m.status = 'active'
       and not exists (select 1 from public.organization_memberships other
                       where other.organization_id = m.organization_id and other.id <> m.id
                         and other.role = 'org_admin' and other.status = 'active')`,
  );
  if (lastAdminOf.length > 0) {
    throw new ProvisioningError(
      `This person is the last active administrator of: ${lastAdminOf.map((r) => r.slug).join(", ")}. ` +
        "Transfer ownership (make another member an administrator) before deleting the account.",
    );
  }
  const { error } = await adminClient(status).auth.admin.deleteUser(userId);
  if (error) throw new ProvisioningError("Could not delete the account in local Auth.");
  return true;
}

export function listMembers(rawOrg: string): { email: string; role: string; status: string }[] {
  const org = validateSlug(rawOrg);
  return localSql<{ email: string; role: string; status: string }>(
    `select u.email, m.role::text as role, m.status::text as status
     from public.organization_memberships m
     join public.organizations o on o.id = m.organization_id
     join auth.users u on u.id = m.user_id
     where o.slug = ${sqlLiteral(org)} order by m.role, u.email`,
  );
}
