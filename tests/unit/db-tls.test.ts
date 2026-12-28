import ConnectionParameters from "pg/lib/connection-parameters";
import { describe, expect, it } from "vitest";

import {
  DatabaseTlsConfigError,
  databaseConnectionConfig,
  isCaCertificate,
  normaliseCaCertificate,
} from "@/lib/db-tls";

import { TEST_CA_PEM } from "./fixtures/db-tls";

type Parsed = {
  ssl: { ca?: string; rejectUnauthorized?: boolean; checkServerIdentity?: unknown };
  host: string;
  port: number;
  user: string;
};
/** What node-postgres itself resolves from a pool config (its typings omit connectionString). */
const resolve = (config: object): Parsed =>
  new ConnectionParameters(config as never) as unknown as Parsed;

const hostedUrl =
  "postgresql://intake_app_staging.ref:secret@pooler.example.test:6543/postgres?sslmode=verify-full";

describe("database TLS (staging CA trust)", () => {
  it("strips sslmode and passes an explicit CA with full verification", () => {
    const config = databaseConnectionConfig({ url: hostedUrl, caCert: TEST_CA_PEM, hosted: true });
    expect(config.connectionString).not.toMatch(/ssl/);
    expect(config.connectionString).toContain("pooler.example.test:6543");
    expect(config.ssl).toEqual({ ca: `${TEST_CA_PEM}\n`, rejectUnauthorized: true });
    // No checkServerIdentity override: Node's hostname verification stays on.
    expect(config.ssl).not.toHaveProperty("checkServerIdentity");
  });

  it("node-postgres keeps the explicit CA (the URL no longer overrides it)", () => {
    const config = databaseConnectionConfig({ url: hostedUrl, caCert: TEST_CA_PEM, hosted: true });
    const params = resolve(config);
    expect(params.ssl.ca).toBe(`${TEST_CA_PEM}\n`);
    expect(params.ssl.rejectUnauthorized).toBe(true);
    expect(params.ssl.checkServerIdentity).toBeUndefined();
    expect(params.host).toBe("pooler.example.test");
    expect(params.port).toBe(6543);
    expect(params.user).toBe("intake_app_staging.ref");
  });

  it("the unmodified URL would have discarded an ssl object passed in code (why this exists)", () => {
    const params = resolve({
      connectionString: hostedUrl,
      ssl: { ca: TEST_CA_PEM, rejectUnauthorized: true },
    });
    expect(params.ssl.ca).toBeUndefined();
  });

  it("fails closed in hosted environments without a CA or without verify-full", () => {
    expect(() =>
      databaseConnectionConfig({ url: hostedUrl, caCert: undefined, hosted: true }),
    ).toThrow(DatabaseTlsConfigError);
    expect(() =>
      databaseConnectionConfig({ url: hostedUrl, caCert: "garbage", hosted: true }),
    ).toThrow(DatabaseTlsConfigError);
    for (const mode of ["", "?sslmode=require", "?sslmode=verify-ca", "?sslmode=disable"]) {
      expect(() =>
        databaseConnectionConfig({
          url: `postgresql://u:p@pooler.example.test:6543/postgres${mode}`,
          caCert: TEST_CA_PEM,
          hosted: true,
        }),
      ).toThrow(DatabaseTlsConfigError);
    }
  });

  it("errors never include the URL, password or certificate", () => {
    try {
      databaseConnectionConfig({ url: hostedUrl, caCert: undefined, hosted: true });
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).not.toContain("secret");
      expect(message).not.toContain("pooler.example.test");
    }
  });

  it("leaves local connection strings unchanged", () => {
    const local = "postgresql://intake_app_local:x@127.0.0.1:54322/postgres";
    expect(databaseConnectionConfig({ url: local, caCert: undefined, hosted: false })).toEqual({
      connectionString: local,
    });
  });

  it("accepts a PEM pasted with literal \\n sequences", () => {
    const escaped = TEST_CA_PEM.replace(/\n/g, "\\n");
    expect(isCaCertificate(escaped)).toBe(true);
    expect(normaliseCaCertificate(escaped)).toBe(`${TEST_CA_PEM}\n`);
    expect(isCaCertificate("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----")).toBe(
      false,
    );
  });
});
