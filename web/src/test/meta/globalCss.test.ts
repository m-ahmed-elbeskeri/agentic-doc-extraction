// @vitest-environment node
/** The global stylesheets (styles/) against the CSS Modules and the code. The tests build CSS
 *  Modules with their class names as written (vitest.config.ts), so a global rule aimed at a
 *  module's class matches in a test and never in the app, where the class is renamed: these
 *  checks read the files instead. And a class only one page or component uses belongs in its
 *  module (docs/DEVELOPMENT.md, "A style"), unless the code builds it, or beside one it builds,
 *  at run time, or another page or component styles it. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const src = join(process.cwd(), "src");
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );
const rel = (f: string) => relative(src, f).split("\\").join("/");
const all = files(src);
const sheets = all.filter((f) => rel(f).startsWith("styles/") && f.endsWith(".css"));
const modules = all.filter((f) => f.endsWith(".module.css"));

/** Each rule's selector in a stylesheet (not at-rules, nor keyframe steps). */
function selectorsOf(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") {
      const before = text.slice(start, i).trim();
      if (before && !before.startsWith("@") && !/^(from|to|[\d.]+%)(\s*,\s*(from|to|[\d.]+%))*$/.test(before))
        out.push(before);
      start = i + 1;
    } else if (text[i] === "}" || text[i] === ";") start = i + 1;
  }
  return out;
}
const classesOf = (selector: string) => [...selector.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((m) => m[1]!);
const localOf = (selector: string) => classesOf(selector.replace(/:global\([^)]*\)/g, ""));
const globalsOf = (selector: string) => [...selector.matchAll(/:global\(([^)]*)\)/g)].flatMap((m) => classesOf(m[1]!));

const sheetRules = sheets.flatMap((f) => selectorsOf(readFileSync(f, "utf8")).map((s) => ({ file: rel(f), s })));
const moduleRules = modules.flatMap((f) => selectorsOf(readFileSync(f, "utf8")).map((s) => ({ file: rel(f), s })));
const moduleLocal = new Map<string, string>(); // class -> the module that defines it
for (const { file, s } of moduleRules) for (const c of localOf(s)) moduleLocal.set(c, file);
const globalClasses = new Set(sheetRules.flatMap(({ s }) => classesOf(s)));

describe("global stylesheets", () => {
  it("name no class a CSS Module defines, which the app renames so the rule never matches", () => {
    const dead = sheetRules.flatMap(({ file, s }) =>
      classesOf(s)
        .filter((c) => moduleLocal.has(c))
        .map(
          (c) =>
            `${file}: "${s}" names .${c}, which ${moduleLocal.get(c)} renames, so it never matches: move the rule into that module`,
        ),
    );
    expect(dead).toEqual([]);
  });

  it("are not reached into through :global() for another module's own class", () => {
    // A class no sheet defines and no code names as written is only ever some module's own.
    const dead = moduleRules.flatMap(({ file, s }) =>
      globalsOf(s)
        .filter((c) => moduleLocal.has(c) && !globalClasses.has(c) && !users.has(c))
        .map(
          (c) =>
            `${file}: "${s}" reaches into ${moduleLocal.get(c)} for .${c}, which it renames: style it in that module (under a global hook class if it depends on this one)`,
        ),
    );
    expect(dead).toEqual([]);
  });
});

// ---- who uses each global class: the class names in className-like props, cx() and classList.

/** Whose a file is: its page (views/<page>) or its component; the app's frame (App, Sidebar,
 *  index.html) and lib, hooks and jobs, which hand class names on, keep theirs global. */
function ownerOf(file: string): string | null {
  if (["App.tsx", "main.tsx", "components/shell/Sidebar.tsx"].includes(file)) return null;
  const parts = file.split("/");
  if (parts[0] === "views") return `views/${parts[1]}`;
  // A component is its own owner, whichever group (ui, domain, shell) it sits in.
  if (parts[0] === "components") return `components/${parts.at(-1)!.replace(/\.tsx?$/, "")}`;
  return null;
}

const users = new Map<string, Set<string>>(); // class -> files naming it
const builtPrefixes = new Set<string>(); // "status-" of `status-${s}`
const besideBuilt = new Set<string>(); // static classes in one expression with a worked-out one
for (const f of all.filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !rel(f).startsWith("test/"))) {
  const file = rel(f);
  const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const name = (n: ts.Node) => n.getText(sf);
  // Whether a class expression is worked out by the code (a variable, a call, a template).
  const computed = (e: ts.Node | undefined): boolean => {
    if (!e) return false;
    if (ts.isJsxExpression(e) || ts.isParenthesizedExpression(e)) return computed(e.expression);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return false;
    if (ts.isElementAccessExpression(e) && name(e.expression) === "styles") return false;
    if (ts.isBinaryExpression(e) && /^(&&|\|\|)$/.test(name(e.operatorToken))) return computed(e.right);
    if (ts.isConditionalExpression(e)) return computed(e.whenTrue) || computed(e.whenFalse);
    if (ts.isCallExpression(e) && name(e.expression) === "cx") return e.arguments.some(computed);
    if (e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.NullKeyword) return false;
    return !(ts.isIdentifier(e) && e.text === "undefined");
  };
  const classes = (expr: ts.Node) => {
    const found: string[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isElementAccessExpression(n)) return; // styles["x"]
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
        if (ts.isBinaryExpression(n.parent) && /==/.test(name(n.parent.operatorToken))) return;
        found.push(...n.text.split(/\s+/).filter(Boolean));
        return;
      }
      if (ts.isTemplateExpression(n)) {
        const parts = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)];
        parts.forEach((p, i) => {
          const words = p.split(/\s+/);
          const last = i < parts.length - 1 ? words.pop() : undefined;
          if (last?.endsWith("-")) builtPrefixes.add(last);
          found.push(...words.filter(Boolean));
        });
      }
      ts.forEachChild(n, visit);
    };
    visit(expr);
    for (const c of found) users.set(c, (users.get(c) ?? new Set()).add(file));
    if (computed(expr)) for (const c of found) besideBuilt.add(c);
  };
  const find = (n: ts.Node): void => {
    if (ts.isJsxAttribute(n) && /^(className|itemClass|miss)$/.test(name(n.name)) && n.initializer)
      return classes(n.initializer);
    if (ts.isCallExpression(n) && name(n.expression) === "cx") return classes(n);
    if (ts.isCallExpression(n) && /classList\.(add|remove|toggle)$/.test(name(n.expression)))
      return n.arguments.forEach(classes);
    ts.forEachChild(n, find);
  };
  find(sf);
}

describe("a global class", () => {
  it("is used by more than one page or component, or is one the code builds or another styles", () => {
    // Classes another module styles through :global(), each with that module.
    const styledFrom = new Map<string, Set<string>>();
    for (const { file, s } of moduleRules)
      for (const c of globalsOf(s)) styledFrom.set(c, (styledFrom.get(c) ?? new Set()).add(file));
    const ownersOf = (c: string) => new Set([...(users.get(c) ?? [])].map(ownerOf));
    const single = (c: string) => {
      const o = ownersOf(c);
      return o.size === 1 && !o.has(null) ? [...o][0]! : null;
    };
    const lonely = [...globalClasses]
      .filter((c) => {
        const owner = single(c);
        if (!owner) return false;
        if ([...builtPrefixes].some((p) => c.startsWith(p)) || besideBuilt.has(c)) return false;
        const moduleOfOwner = owner.startsWith("views/")
          ? `${owner}/${owner.slice(6)}.module.css`
          : `${owner}.module.css`;
        if ([...(styledFrom.get(c) ?? [])].some((m) => m !== moduleOfOwner)) return false;
        // in a global rule with a class of another page or component: it stays with that rule
        return !sheetRules.some(({ s }) => {
          const cs = classesOf(s);
          return cs.includes(c) && cs.some((d) => d !== c && single(d) !== null && single(d) !== owner);
        });
      })
      .map(
        (c) =>
          `.${c}: only ${single(c)} uses it: move its rules from styles/ to its own CSS Module, and take it as styles["${c}"]`,
      )
      .sort();
    expect(lonely).toEqual([]);
  });
});
