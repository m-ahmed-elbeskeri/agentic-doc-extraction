import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run dev` proxies the API to `agx serve` on :8000.
// `npm run build` writes into the Python package so `agx serve` ships the app.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8000" } },
  build: { outDir: "../src/agentic_extractor/server/static", emptyOutDir: true },
});
