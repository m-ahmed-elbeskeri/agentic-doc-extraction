import { defineConfig } from "vitest/config";

// Unit and component tests for the web app: `npm test`. jsdom supplies the browser APIs for
// component and hook tests; pure tests say `// @vitest-environment node` on their first line,
// so no browser is built for them. testSetup.ts resets module state and the tab's storage after each test.
// vmThreads: each file still runs in its own context, but a worker builds jsdom once rather than
// once per file, where most of a run's time would go.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/testSetup.ts"],
    restoreMocks: true,
    // CSS Modules keep their class names in tests, so a test can find an element by its class. A
    // global rule aimed at a module's class would match here and never in the app:
    // src/test/globalCss.test.ts reads the stylesheets to catch one.
    css: { include: [/\.module\.css$/], modules: { classNameStrategy: "non-scoped" } },
    unstubGlobals: true,
    pool: "vmThreads",
    // `npm run coverage`: a report to read (coverage/index.html), not a gate.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      // *.test-utils.tsx files are a page's test support, kept beside it (src/test/ may not import pages).
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.test-utils.tsx", "src/test/**", "src/contract/**", "src/main.tsx"],
      reporter: ["text-summary", "html"],
    },
  },
});
