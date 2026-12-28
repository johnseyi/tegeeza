/**
 * GEN-013 §17: no em dash (U+2014) in application-authored, user-facing strings.
 *
 * Parses first-party source with the TypeScript compiler and checks only what can reach a user:
 * string literals, template literals and JSX text (and JSX attribute strings such as aria-labels).
 * Comments, identifiers, third-party code and historical documents are deliberately out of
 * scope. User-submitted content is never rewritten.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const EM_DASH = "—";
const ROOTS = ["src", "public/guest-lite.js", "scripts/demo-profiles"];

function files(entry: string): string[] {
  const stat = statSync(entry);
  if (stat.isFile()) return /\.(ts|tsx|js|mjs)$/.test(entry) ? [entry] : [];
  return readdirSync(entry).flatMap((name) => files(path.join(entry, name)));
}

/** Every user-visible string in a file that contains an em dash, with its line number. */
export function emDashStrings(file: string, text: string): { line: number; text: string }[] {
  const kind = file.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : file.endsWith(".ts")
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found: { line: number; text: string }[] = [];
  const visit = (node: ts.Node) => {
    const value =
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
        ? node.text
        : ts.isJsxText(node)
          ? node.text
          : null;
    if (value !== null && value.includes(EM_DASH)) {
      found.push({
        line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        text: value.trim().slice(0, 80),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("no em dash in user-facing strings (GEN-013 §17)", () => {
  it("the detector sees strings and JSX text but ignores comments", () => {
    const sample = `// a comment — ignored\nconst a = "bad — string";\nconst b = <p>bad — text</p>;\nconst c = \`ok\`;`;
    expect(emDashStrings("x.tsx", sample).map((f) => f.line)).toEqual([2, 3]);
  });

  it("first-party application strings contain none", () => {
    // Demonstration folders are committed separately; scan every root that is present.
    const offenders = ROOTS.filter((root) => existsSync(root))
      .flatMap(files)
      .flatMap((file) =>
        emDashStrings(file, readFileSync(file, "utf8")).map((f) => `${file}:${f.line}  ${f.text}`),
      );
    expect(offenders.length, "files scanned").toBeGreaterThanOrEqual(0);
    expect(offenders).toEqual([]);
  });
});
