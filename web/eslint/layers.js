// The app's layers: each app import, however spelled ("../x", "@/x" = src/x), is resolved to its folder and checked
// against what the importer may use. A bare non-package path ("lib/format") is refused as uncheckable. Bottom up:
//   lib        generic helpers, of no use to this app alone (formats, storage, the URL): lib only
//              (plus api and React types; no React code)
//   domain     what the app's own things mean (fields, labels, verdicts, gates, run figures): lib
//              (plus api types; no React code)
//   api        the server's API: lib
//   hooks      React hooks and contexts: lib, domain, api
//   session    App's whole-visit state (long-running jobs, kept Playground state): lib, domain, api
//   components shared UI: lib, domain, api, hooks, session
//   views/X    one page: its own folder and everything shared, never another page's folder
// Root files (App, pages, main) may use anything; tests may also use test/ and contract/.
import { existsSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";

const ORDER = ["lib", "domain", "api", "hooks", "session", "components"];
const ALLOWED = {
  lib: ["lib"],
  domain: ["domain", "lib"],
  api: ["api", "lib"],
  hooks: ["hooks", "lib", "domain", "api"],
  session: ["session", "lib", "domain", "api"],
  components: ["components", "lib", "domain", "api", "hooks", "session"],
  test: ["test", "lib", "domain", "api", "contract"],
  contract: ["contract", "api", "lib", "domain", "test"],
};

/** Where a file sits: a shared layer, `views/<page>`, `root`, or null outside src/. */
function layerOf(file, src) {
  const rel = path.relative(src, file).split(path.sep);
  if (rel[0] === ".." || path.isAbsolute(rel[0] ?? "")) return null;
  if (rel.length === 1) return "root";
  if (rel[0] === "views") return rel.length >= 2 ? `views/${rel[1]}` : "views";
  return rel[0];
}

function allowed(from, to, isTest, typeOnly) {
  if (from === "root" || from === null || to === null) return true;
  if (from === to) return true;
  if (isTest && (to === "test" || to === "contract")) return true;
  if (from.startsWith("views/")) return !to.startsWith("views") && to !== "root";
  if (to.startsWith("views") || to === "root") return false;
  // Types are no runtime dependency, so lib may describe the API's shapes.
  if (typeOnly && to === "api") return true;
  return (ALLOWED[from] ?? [...ORDER]).includes(to);
}

function isPackage(spec, cwd) {
  if (spec.startsWith("node:") || builtinModules.includes(spec.split("/")[0])) return true;
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  return existsSync(path.join(cwd, "node_modules", name));
}

export const layersRule = {
  meta: {
    type: "problem",
    docs: { description: "Keep the app's layers apart (see eslint/layers.js)" },
    schema: [],
    messages: {
      layer: "{{from}} may not import from {{to}} ({{spec}}): see the layers in eslint/layers.js.",
      unknown: '{{spec}} is not a package: import the app\'s own code as "@/..." or a relative path.',
    },
  },
  create(context) {
    const file = context.filename;
    const src = path.join(context.cwd, "src");
    const from = layerOf(file, src);
    const isTest = /\.test\.tsx?$/.test(file);
    const check = (node, spec, typeOnly) => {
      if (typeof spec !== "string") return;
      let target;
      if (spec.startsWith(".")) target = path.resolve(path.dirname(file), spec);
      else if (spec.startsWith("@/")) target = path.join(src, spec.slice(2));
      else {
        if (!isPackage(spec, context.cwd)) context.report({ node, messageId: "unknown", data: { spec } });
        return;
      }
      const to = layerOf(target, src);
      if (!allowed(from, to, isTest, typeOnly))
        context.report({ node, messageId: "layer", data: { from, to: to ?? "outside src", spec } });
    };
    return {
      ImportDeclaration: (node) => check(node, node.source.value, node.importKind === "type"),
      ExportNamedDeclaration: (node) => node.source && check(node, node.source.value, node.exportKind === "type"),
      ExportAllDeclaration: (node) => check(node, node.source.value, node.exportKind === "type"),
      ImportExpression: (node) => node.source.type === "Literal" && check(node, node.source.value, false),
    };
  },
};

export const layers = { rules: { layers: layersRule } };
