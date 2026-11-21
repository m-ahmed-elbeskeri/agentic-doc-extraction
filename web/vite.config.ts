import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { mockApi } from "./mock/mockApi.ts";

// `npm run dev` proxies the API to `agx serve` on :8000; `npm run dev:mock` (mode "mock") answers
// it from the recorded responses instead (mock/mockApi.ts), with no server.
// `npm run build` writes into the Python package so `agx serve` ships the app.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "mock" ? [mockApi()] : [])],
  server: { port: 5173, proxy: mode === "mock" ? undefined : { "/api": "http://127.0.0.1:8000" } },
  build: { outDir: "../src/agentic_extractor/server/static", emptyOutDir: true },
}));
