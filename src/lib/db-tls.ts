import type { PoolConfig } from "pg";

/**
 * TLS settings for the server-only database pools (intake, notify, maintenance).
 *
 * Hosted Supabase poolers present certificates that chain to Supabase's own root CA, which is
 * not in Node's default trust store. node-postgres also lets a connection string's `sslmode`
 * replace any `ssl` object passed in code (pg-connection-string). So, when the URL asks for
 * `sslmode=verify-full`, the ssl* parameters are removed from the URL and replaced by an explicit
 * `ssl` object that trusts only the configured CA, keeps `rejectUnauthorized: true` and keeps
 * Node's default hostname verification (no `checkServerIdentity` override).
 *
 * Hosted environments without a CA fail closed: no connection is attempted. URLs without
 * `sslmode=verify-full` (local development) are passed through unchanged.
 *
 * Pure (no I/O) so it can be unit tested. Errors never include the URL or the certificate.
 */

export class DatabaseTlsConfigError extends Error {
  override readonly name = "DatabaseTlsConfigError";
}

const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/;
const SSL_PARAMS = ["sslmode", "sslrootcert", "sslcert", "sslkey", "sslnegotiation", "ssl"];

/** Accepts a PEM pasted with real newlines or with literal "\n" sequences. */
export function normaliseCaCertificate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const pem = value.replace(/\\n/g, "\n").trim();
  return PEM_CERTIFICATE.test(pem) ? `${pem}\n` : undefined;
}

export function isCaCertificate(value: string): boolean {
  return normaliseCaCertificate(value) !== undefined;
}

export function databaseConnectionConfig(input: {
  url: string;
  caCert: string | undefined;
  hosted: boolean;
}): Pick<PoolConfig, "connectionString" | "ssl"> {
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    throw new DatabaseTlsConfigError("Database URL is not valid");
  }
  const verifyFull = parsed.searchParams.get("sslmode") === "verify-full";
  if (!verifyFull) {
    if (input.hosted) {
      throw new DatabaseTlsConfigError("Hosted database connections require sslmode=verify-full");
    }
    return { connectionString: input.url };
  }
  const ca = normaliseCaCertificate(input.caCert);
  if (!ca) {
    if (input.hosted) {
      throw new DatabaseTlsConfigError(
        "Hosted database connections require DATABASE_CA_CERT (PEM certificate)",
      );
    }
    // Local verify-full without a CA: keep node-postgres's own behaviour (default trust store).
    return { connectionString: input.url };
  }
  for (const name of SSL_PARAMS) parsed.searchParams.delete(name);
  return {
    connectionString: parsed.toString(),
    ssl: { ca, rejectUnauthorized: true },
  };
}
