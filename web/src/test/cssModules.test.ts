// @vitest-environment node
/** Every class a component takes from a CSS Module (`styles["x"]`, `pageStyles["x"]`) is one the
 *  module defines, so a typo or a rule moved away fails the check rather than leaving an element
 *  quietly unstyled; no module keeps a class nothing takes; and a page folder's module holds only
 *  what the page's entry or several of its components use (one component's are in its own).
 *  Read from the files, the same way for every module. */
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { describe, expect, it } from "vitest";

const src = join(process.cwd(), "src");
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
const all = files(src);

/** The classes a module defines, :global() ones aside. */
function defined(css: string): Set<string> {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/:global\([^)]*\)/g, "");
  return new Set([...text.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((m) => m[1]!));
}

/** Each rule's selector in a module (not at-rules). */
const selectorsOf = (css: string): string[] =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{/g)]
    .map((m) => m[1]!.trim())
    .filter((s) => !s.startsWith("@"));

/** Each module a file imports (its own as `styles`, its page's as `pageStyles`), and the classes it
 *  takes from it. */
const uses = all
  .filter((f) => /\.tsx?$/.test(f))
  .flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return [...text.matchAll(/import (\w+) from "([^"]+\.module\.css)";/g)].map(([, alias, spec]) => {
      const taken = new RegExp(String.raw`\b${alias}(?:\["([^"]+)"\]|\.([a-zA-Z_]\w*))`, "g");
      return {
        file: relative(src, file),
        module: spec!.startsWith("@/") ? join(src, spec!.slice(2)) : resolve(dirname(file), spec!),
        names: [...text.matchAll(taken)].map((m) => m[1] ?? m[2]!),
      };
    });
  });

/** A folder's module under views/, named after its folder: views/<page>/<page>.module.css, or
 *  one of a page's own folders (views/runs/case/case.module.css). */
const isFolderModule = (m: string) => {
  const parts = relative(src, m).split(sep);
  return parts.length >= 3 && parts[0] === "views" && parts.at(-1) === `${parts.at(-2)}.module.css`;
};

describe("CSS Modules", () => {
  it("are used by some component", () => {
    expect(uses.length).toBeGreaterThan(5);
  });

  it("define every class taken from them", () => {
    const missing = uses.flatMap(({ file, module, names }) => {
      const classes = defined(readFileSync(module, "utf8"));
      return names
        .filter((n) => !classes.has(n))
        .map(
          (n) =>
            `${file} takes .${n}, which ${relative(src, module)} does not define: add the rule there, or fix the name`,
        );
    });
    expect(missing).toEqual([]);
  });

  it("have no class no component takes, so none is left behind", () => {
    const byModule = new Map<string, Set<string>>();
    for (const u of uses) for (const n of u.names) byModule.set(u.module, (byModule.get(u.module) ?? new Set()).add(n));
    const unused = all
      .filter((f) => f.endsWith(".module.css"))
      .flatMap((m) =>
        [...defined(readFileSync(m, "utf8"))]
          .filter((c) => !byModule.get(m)?.has(c))
          .map((c) => `${relative(src, m)}: nothing takes .${c}: delete its rules, or take it where it was meant for`),
      );
    expect(unused).toEqual([]);
  });

  it("of a page's folder hold what its entry or several of its components use", () => {
    const lonely = all.filter(isFolderModule).flatMap((m) => {
      const users = new Map<string, Set<string>>();
      for (const u of uses.filter((x) => x.module === m))
        for (const n of u.names) users.set(n, (users.get(n) ?? new Set()).add(u.file));
      // The one component that uses a class, unless that is the page's entry (index.tsx).
      const one = (c: string) => {
        const u = [...(users.get(c) ?? [])];
        return u.length === 1 && basename(u[0]!) !== "index.tsx" ? u[0]! : null;
      };
      const css = readFileSync(m, "utf8");
      const rules = selectorsOf(css).map((s) => [...defined(`${s}{}`)]);
      // A class stays with the page's when a rule ties it to one of the page's (or of another
      // component), however many rules away: a module cannot name another module's class.
      const classes = [...defined(css)];
      const tied = new Set(classes.filter((c) => !one(c)));
      for (let changed = true; changed;) {
        changed = false;
        for (const cs of rules)
          if (new Set(cs.map((c) => (tied.has(c) ? "page" : one(c)))).size > 1)
            for (const c of cs.filter((c) => !tied.has(c))) changed = Boolean(tied.add(c));
      }
      return classes
        .filter((c) => !tied.has(c))
        .map(
          (c) =>
            `${relative(src, m)}: only ${one(c)} takes .${c}: move its rules to ${one(c)!.replace(/\.tsx?$/, ".module.css")} and take it there as styles["${c}"]`,
        );
    });
    expect(lonely).toEqual([]);
  });
});
