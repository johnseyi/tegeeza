import { describe, expect, it } from "vitest";

import { REDACTED, redactText, redactUrl } from "@/lib/security/redact";

const LOC = "loc_9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c";
const TRK = "trk_AbCdEfGhIjKlMnOpQrStUvWxYz012345";

describe("redactUrl", () => {
  it("redacts location capability paths", () => {
    expect(redactUrl(`/r/${LOC}`)).toBe(`/r/${REDACTED}`);
  });

  it("redacts tracking capability paths in absolute URLs and keeps the rest", () => {
    expect(redactUrl(`https://app.example.test/t/${TRK}/view?lang=en`)).toBe(
      `https://app.example.test/t/${REDACTED}/view?lang=en`,
    );
  });

  it("redacts sensitive query parameters regardless of case", () => {
    expect(redactUrl("/callback?Token=abc123&state=ok&access_token=xyz")).toBe(
      `/callback?Token=${REDACTED}&state=ok&access_token=${REDACTED}`,
    );
  });

  it("redacts prefixed tokens inside other query values", () => {
    expect(redactUrl(`/inbox?ref=${TRK}`)).toBe(`/inbox?ref=trk_${REDACTED}`);
  });

  it("redacts fragments entirely", () => {
    expect(redactUrl(`/inbox#${TRK}`)).toBe(`/inbox#${REDACTED}`);
  });

  it("over-redacts any segment under /r/ or /t/ (fail-safe, no allow-list)", () => {
    expect(redactUrl("/t/view")).toBe(`/t/${REDACTED}`);
  });

  it("redacts the lightweight guest page and the submit endpoint (READINESS-001)", () => {
    expect(redactUrl(`/g/${LOC}`)).toBe(`/g/${REDACTED}`);
    expect(redactUrl(`/r/${LOC}/submit`)).toBe(`/r/${REDACTED}/submit`);
  });

  it("hides the tracking-view handle but keeps the route shape", () => {
    const handle = "Zx9_kq3LmN0pQ7rS2tUv5wXy8zA1bC4dE6fG";
    expect(redactUrl(`/t/v/${handle}`)).toBe(`/t/v/${REDACTED}`);
    expect(redactUrl(`/t/v/${handle}/action`)).toBe(`/t/v/${REDACTED}/action`);
    expect(redactUrl(`/t/v/${handle}`)).not.toContain(handle);
  });

  it("leaves unrelated paths unchanged", () => {
    expect(redactUrl("/acme/buildings/123")).toBe("/acme/buildings/123");
  });

  it("does not leak the raw token in any output", () => {
    for (const input of [`/r/${LOC}`, `/x?token=${LOC}`, `/x?q=${TRK}`, `/t/${TRK}#a`]) {
      const output = redactUrl(input);
      expect(output).not.toContain(LOC.slice(4));
      expect(output).not.toContain(TRK.slice(4));
    }
  });
});

describe("redactText", () => {
  it("redacts prefixed tokens in free text", () => {
    expect(redactText(`lookup failed for ${LOC} and ${TRK}`)).toBe(
      `lookup failed for loc_${REDACTED} and trk_${REDACTED}`,
    );
  });

  it("redacts provider keys, bearer credentials and connection strings (READINESS-001)", () => {
    const text =
      "send failed key=re_AbCdEf123456 auth=Bearer abcdefghijklmnop db=postgresql://u:pw@db.example.test:6543/postgres";
    const out = redactText(text);
    expect(out).not.toContain("re_AbCdEf123456");
    expect(out).not.toContain("abcdefghijklmnop");
    expect(out).not.toContain("u:pw@");
    expect(out).toContain("[connection-string]");
  });

  it("ignores short look-alikes", () => {
    expect(redactText("loc_main is a label")).toBe("loc_main is a label");
  });
});
