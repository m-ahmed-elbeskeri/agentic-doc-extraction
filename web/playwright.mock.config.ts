// The same smoke test against `npm run dev:mock` (the recorded responses, mock/mockApi.ts),
// which it starts itself: a quick check of the UI with no Python. CI runs the real-server one.
import { defineConfig } from "@playwright/test";

import base from "./playwright.config";

const PORT = 5174;

export default defineConfig({
  ...base,
  testIgnore: undefined, // the mock-only specs too
  globalSetup: undefined, // the mock keeps no runs
  workers: 1, // the specs share the mock server's state (its token)
  use: { ...base.use, baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: `npx vite --mode mock --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
