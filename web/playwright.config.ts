// The browser smoke test (e2e/): `npm run e2e` against a server already running, never one it
// starts itself. AGX_URL names it (default the local `agx serve`); the offline profile keeps it
// free and needs no API key. It saves an "e2e smoke" run in the server's reports folder, which the
// API cannot delete: e2e/reports-warning.ts says so at the start (CI gives the server a throwaway one).
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  testIgnore: "**/*.mock.spec.ts", // those need the mock API (playwright.mock.config.ts)
  globalSetup: "./e2e/reports-warning.ts",
  timeout: 5 * 60_000, // an offline evaluation of the smoke dataset, on a cold cache
  expect: { timeout: 30_000 },
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.AGX_URL ?? "http://127.0.0.1:8000",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
