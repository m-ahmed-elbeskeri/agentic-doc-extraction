// The app's layers, as an ESLint rule: each relative import is resolved to the folder it lands
// in, however it is spelled ("../x", "../../views/x", "../a/../../x"), and checked against what
// the importing folder may use. From the bottom up:
//   lib        pure helpers: only lib (and types from api, and React's types: no React code)
//   api        the server's API: lib
//   hooks      React hooks and contexts: lib, api
//   session    what App holds for the whole visit, across pages: the long-running jobs and the
//              Playground's kept state: lib, api
//   components shared UI: lib, api, hooks, session
//   views/X    one page: its own folder, and everything shared (never another page's folder)
// The app's root files (App, pages, main) may use anything; tests may also use test/ and contract/.
import path from "node:path";

const ORDER = ["lib", "api", "hooks", "session", "components"];
const ALLOWED = {
  lib: ["lib"],
  api: ["api", "lib"],
  hooks: ["hooks", "lib", "api"],
  session: ["session", "lib", "api"],
  components: ["components", "lib", "api", "hooks", "session"],
  test: ["test", "lib", "api", "contract"],
  contract: ["contract", "api", "lib", "test"],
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
  // A type is no dependency at run time: lib may describe the API's shapes.
  if (typeOnly && to === "api") return true;
  return (ALLOWED[from] ?? [...ORDER]).includes(to);
}

export const layersRule = {
  meta: {
    type: "problem",
    docs: { description: "Keep the app's layers apart (see eslint/layers.js)" },
    schema: [],
    messages: {
      layer: "{{from}} may not import from {{to}} ({{spec}}): see the layers in eslint/layers.js.",
    },
  },
  create(context) {
    const file = context.filename;
    const src = path.join(context.cwd, "src");
    const from = layerOf(file, src);
    const isTest = /\.test\.tsx?$/.test(file);
    const check = (node, spec, typeOnly) => {
      if (typeof spec !== "string" || !spec.startsWith(".")) return;
      const to = layerOf(path.resolve(path.dirname(file), spec), src);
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
