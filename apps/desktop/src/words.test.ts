// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

/** One word per thing. What Harness says to the user instead of each of these. */
const REJECTED: [RegExp, string][] = [
  [/\b(checkouts?|worktrees?|working trees?)\b/i, "working copy, or project folder"],
  [/\bisolated\b/i, "its own working copy"],
  [/\bquota\b/i, "usage, or usage limit"],
  [/\bartifacts?\b/i, "evidence, or files"],
  [/\bwebview\b/i, "window"],
  [/\b(rerun|re-run)\b/i, "run again"],
  [/\bdecision inbox\b/i, "questions for you"],
  [/\btool servers?\b/i, "MCP server"],
  [/\bdeny\b/i, "refuse"],
];

const root = join(import.meta.dirname);
/** Contracts and sample data are not what Harness says. */
const files = readdirSync(root, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$|^(contracts|fixtures)\/|^(preview|sample-matrix)\.ts$/.test(file));

/** Texts in the code that read as sentences or labels: JSX text, and strings with a capital or a space. */
function texts(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || (ts.isJsxAttribute(node) && node.name.getText() === "className")) return;
    if (ts.isJsxText(node)) found.push(node.text.replace(/\s+/g, " ").trim());
    else if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (/^[A-Z]| /.test(node.text)) found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

it("uses one word for each thing", () => {
  expect(files.length).toBeGreaterThan(100);
  const wrong = files.flatMap((file) => texts(file).flatMap((text) => REJECTED
    .filter(([word]) => word.test(text.replace("post-checkout hooks", "")))
    .map(([, use]) => `${file}: “${text}” should say ${use}`)));
  expect(wrong).toEqual([]);
});
