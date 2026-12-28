/**
 * Operator-only local staff account management (D3-1). LOCAL DEVELOPMENT ONLY.
 * See docs/OPERATIONS.md for account creation, recovery and removal.
 *
 *   node scripts/staff.ts create --email <x@y.test> --org <slug> --role <role>
 *        [--display-name <name>] [--tenant-company <name>] [--bootstrap-org-name <name>]
 *   node scripts/staff.ts recover --email <x@y.test>
 *   node scripts/staff.ts remove-membership --email <x@y.test> --org <slug>
 *   node scripts/staff.ts delete-account --email <x@y.test>
 *   node scripts/staff.ts list --org <slug>
 *
 * No passwords are printed, accepted on the command line or stored: new accounts get an
 * unusable random password and a recovery email (Mailpit, http://127.0.0.1:54324) to choose
 * their own. Keys are read from `supabase status` in memory only.
 */
import { parseArgs } from "node:util";

import { LocalOnlyError } from "./lib/local-supabase.ts";
import {
  deleteAccount,
  listMembers,
  ProvisioningError,
  provisionStaff,
  removeMembership,
  sendRecovery,
} from "./lib/staff-core.ts";

const MAILPIT = "http://127.0.0.1:54324";

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      email: { type: "string" },
      org: { type: "string" },
      role: { type: "string" },
      "display-name": { type: "string" },
      "tenant-company": { type: "string" },
      "bootstrap-org-name": { type: "string" },
    },
    strict: true,
  });
  const required = (name: "email" | "org") => {
    const value = values[name];
    if (!value) throw new ProvisioningError(`--${name} is required.`);
    return value;
  };

  switch (command) {
    case "create": {
      const result = await provisionStaff({
        email: required("email"),
        org: required("org"),
        role: values.role,
        displayName: values["display-name"],
        tenantCompany: values["tenant-company"],
        bootstrapOrgName: values["bootstrap-org-name"],
      });
      console.log(
        `${result.createdAccount ? "Created account and membership" : "Added membership to existing account"}: ` +
          `${values.email} → ${values.org} (${values.role}).`,
      );
      console.log(
        result.recoverySent
          ? `A link to choose a password was sent to Mailpit: ${MAILPIT}`
          : `The account exists but the password link could not be sent. Retry: node scripts/staff.ts recover --email ${values.email}`,
      );
      return 0;
    }
    case "recover": {
      const sent = await sendRecovery(required("email"));
      console.log(
        sent
          ? `Password link sent to Mailpit: ${MAILPIT}`
          : "Could not send the password link (check the address and local Auth rate limits).",
      );
      return sent ? 0 : 1;
    }
    case "remove-membership": {
      const removed = removeMembership(required("email"), required("org"));
      console.log(removed > 0 ? "Membership removed." : "No such membership.");
      return removed > 0 ? 0 : 1;
    }
    case "delete-account": {
      const deleted = await deleteAccount(required("email"));
      console.log(deleted ? "Account deleted (all memberships removed)." : "No such account.");
      return deleted ? 0 : 1;
    }
    case "list": {
      const rows = listMembers(required("org"));
      if (rows.length === 0) console.log("No members.");
      for (const row of rows) console.log(`${row.email}\t${row.role}\t${row.status}`);
      return 0;
    }
    default:
      console.error(
        "Commands: create | recover | remove-membership | delete-account | list (see file header).",
      );
      return 2;
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    if (error instanceof ProvisioningError || error instanceof LocalOnlyError) {
      console.error(error.message);
    } else if (error instanceof TypeError && "code" in error) {
      console.error(`Invalid arguments: ${error.message}`);
    } else {
      console.error(
        "Unexpected failure. Nothing secret was printed; re-run with a valid local stack.",
      );
    }
    process.exit(1);
  });
