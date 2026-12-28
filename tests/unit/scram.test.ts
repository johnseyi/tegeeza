import { describe, expect, it } from "vitest";

import { scramVerifier } from "../../scripts/lib/intake-credential.ts";

describe("SCRAM-SHA-256 verifier for local logins", () => {
  it("matches PostgreSQL's format and never contains the password", () => {
    const password = "local-test-password-123";
    const verifier = scramVerifier(password, Buffer.alloc(16, 7), 4096);
    expect(verifier).toMatch(
      /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/,
    );
    expect(verifier).not.toContain(password);
    // Deterministic for a fixed salt (the computation itself is stable).
    expect(scramVerifier(password, Buffer.alloc(16, 7), 4096)).toBe(verifier);
  });
});
