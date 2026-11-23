import { defineConfig } from "vitest/config";

import { alias } from "./vite.config.ts";

// Unit and component tests for the web app: `npm test`. jsdom supplies the browser APIs for
// component and hook tests; pure tests say `// @vitest-environment node` on their first line,
// so no browser is built for them. testSetup.ts resets module state and the tab's storage after each test.
// vmThreads: each file still runs in its own context, but a worker builds jsdom once rather than
// once per file, where most of a run's time would go.
export default defineConfig({
  resolve: { alias },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/testSetup.ts"],
    restoreMocks: true,
    // A whole-App test (axe, focus) takes seconds, several times that under coverage's instrumentation.
    testTimeout: 20_000,
    // CSS Modules keep their class names in tests, so a test can find an element by its class. A
    // global rule aimed at a module's class would match here and never in the app:
    // src/test/meta/globalCss.test.ts reads the stylesheets to catch one.
    css: { include: [/\.module\.css$/], modules: { classNameStrategy: "non-scoped" } },
    unstubGlobals: true,
    pool: "vmThreads",
    // `npm run coverage` (which `npm run check` runs): the report (coverage/index.html), and a floor
    // about two points under the current figures: a change that leaves code untested fails, ordinary churn does not.
    coverage: {
      thresholds: { statements: 95, branches: 90, functions: 94, lines: 96 },
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      // *.test-utils.tsx files are a page's test support, kept beside it (src/test/ may not import pages).
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.test-utils.tsx", "src/test/**", "src/contract/**", "src/main.tsx"],
      reporter: ["text-summary", "html"],
    },
  },
});
