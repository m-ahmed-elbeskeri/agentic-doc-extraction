// @vitest-environment node
/** Comments that name a file of the web app ("see src/lib/format.ts", "@/api/cache", "views/runs/case/
 *  repeats.ts") must name one that exists, so a move or a rename cannot leave them pointing nowhere.
 *  It reads the comments only, and only paths with a file extension or the "@/" alias: words such as
 *  "and/or" are not paths. Python files (".py") are the server's and are not checked. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const web = process.cwd();
const src = join(web, "src");
const repo = join(web, "..");

/** The web app's own source and config files. */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === "contract" || name.startsWith(".")) return [];
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx|js|css)$/.test(name) ? [path] : [];
  });
}
const sources = [
  ...files(src),
  ...files(join(web, "e2e")),
  ...files(join(web, "mock")),
  ...files(join(web, "eslint")),
  ...readdirSync(web)
    .filter((n) => /\.(ts|js)$/.test(n))
    .map((n) => join(web, n)),
];

/** The comments in a file: // lines and /* blocks. */
const commentsOf = (text: string): string[] => [
  ...[...text.matchAll(/\/\*[\s\S]*?\*\//g)].map((m) => m[0]),
  ...[...text.matchAll(/(?:^|[^:"'`\\])\/\/(.*)$/gm)].map((m) => m[1]!),
];

/** A path a comment names: one with a file extension, or one through the "@/" alias. */
// The alias form wants a real name: "@/x" in a comment is an example, not a file.
const PATH = /(?:@\/[\w-]{2,}(?:\/[\w.-]+)*|(?:[\w.-]+\/)+[\w.-]+\.(?:json|tsx?|jsx?|css|md|mts)\b)/g;

/** Where the path could be: the alias, the web app, its src, the repo, or beside the file. */
function exists(path: string, from: string): boolean {
  const bare = path.replace(/[.,:;)]+$/, "");
  if (bare.startsWith("@/")) {
    const at = join(src, bare.slice(2));
    return ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].some((ext) => existsSync(at + ext));
  }
  const tail = bare.replace(/^web\//, "");
  return [web, src, repo, join(from, "..")].some((base) => existsSync(join(base, tail)));
}

describe("file paths in comments", () => {
  it("name files that exist", () => {
    const missing = sources.flatMap((file) =>
      commentsOf(readFileSync(file, "utf8")).flatMap((comment) =>
        [...comment.matchAll(PATH)]
          .map((m) => m[0])
          .filter((p) => !p.endsWith(".py") && !p.includes("..."))
          .filter((p) => !exists(p, file))
          .map((p) => `${relative(web, file)}: ${p}`),
      ),
    );
    expect(missing, "a comment names a file that is not there: fix the path or the comment").toEqual([]);
  });
});
