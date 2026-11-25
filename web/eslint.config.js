// Lint for the web app (src/): TypeScript's recommended type-checked rules (so a floating or misused
// promise is an error), React's hooks rules (the plugin's whole recommended set, including the
// React Compiler checks on purity, refs and state updates), accessibility (jsx-a11y), fast-refresh
// exports, import order and the app's layers. The browser tests (e2e/) get the type-checked rules
// too (an un-awaited Playwright call is a silent bug); the config files and the mock get the plain
// recommended ones. `npm run lint` runs it; `npm run check` runs it with the type-check, the format
// check and the tests.
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import globals from "globals";
import tseslint from "typescript-eslint";

import { layers } from "./eslint/layers.js";

export default defineConfig(
  { ignores: ["dist", "node_modules", "coverage", "test-results", "playwright-report"] },
  {
    // The config files (this one, vite.config.ts, vitest.config.ts) and the mock: run by Node.
    files: ["*.{js,ts}", "eslint/**/*.js", "mock/**/*.ts"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2022, globals: globals.node },
  },
  {
    files: ["e2e/**/*.ts"],
    extends: [js.configs.recommended, ...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommendedTypeChecked,
      jsxA11y.flatConfigs.recommended,
      reactHooks.configs.flat.recommended,
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
      // Type information for the type-aware rules (floating and misused promises, unsafe any...).
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // A missing dependency is a stale-value bug: fail the lint, not just warn.
      "react-hooks/exhaustive-deps": "error",
      // One import per module, but for a separate `import type` (the app's convention).
      "no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
    },
  },
  // Types come in by `import type` on a line of its own (the app's convention): never as a plain
  // import, never inline (`import { type X, y }`). --fix rewrites the first; the second is by hand.
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "@typescript-eslint": tseslint.plugin },
    languageOptions: { parser: tseslint.parser },
    rules: {
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "separate-type-imports" },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportSpecifier[importKind='type']",
          message: "Import types with a separate `import type { ... }` line, not inline.",
        },
      ],
    },
  },
  // A .tsx file exports components only, so Vite's hot reload can swap it in place; pure helpers
  // live in a sibling .ts. Tests and test support are exempt.
  {
    files: ["src/**/*.tsx"],
    ignores: ["src/**/*.test.tsx", "src/**/*.test-utils.tsx", "src/main.tsx"],
    plugins: { "react-refresh": reactRefresh },
    rules: { "react-refresh/only-export-components": ["error", { allowConstantExport: true }] },
  },
  // Layers (eslint/layers.js): each relative import is resolved and checked against what its
  // folder may use, however it is spelled. A view never needs to spell "views/" to reach its own
  // folder, so a specifier that does is refused outright.
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { layers, "simple-import-sort": simpleImportSort },
    rules: {
      "layers/layers": "error",
      "simple-import-sort/imports": "error",
      "simple-import-sort/exports": "error",
    },
  },
  // The API's public face is api/client (and the cache's modules): ApiError and the calls come from there.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/api/**", "src/lib/**", "src/domain/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { paths: [{ name: "@/api/http", message: "Import ApiError and the calls from @/api/client." }] },
      ],
    },
  },
  // lib and domain are plain functions: React may be named there only for its types (an event handler's).
  {
    files: ["src/lib/**/*.{ts,tsx}", "src/domain/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [{ name: "react", allowTypeImports: true, message: "lib and domain hold no React code: types only." }],
        },
      ],
    },
  },
  {
    files: ["src/views/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "(^|/)views/", message: "A view imports its own folder relatively, never through views/." },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.test.{ts,tsx}"],
    rules: {
      // `act(async () => ...)` with no await flushes pending promises, and an async mock returns
      // one: in tests an async function without await is deliberate.
      "@typescript-eslint/require-await": "off",
    },
  },
);
