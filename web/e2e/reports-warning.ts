// playwright.config.ts's globalSetup (the real server only; playwright.mock.config.ts drops it): one line on where
// the smoke test's "e2e smoke" run stays. The API has no way to delete a run, so it is saved in the server's reports
// folder (AGX_REPORTS_DIR, default evals/reports) like any other; CI starts `agx serve` with a throwaway one.
import type { FullConfig } from "@playwright/test";

export default async function warnAboutReports(config: FullConfig): Promise<void> {
  const base = config.projects[0]?.use.baseURL;
  const folder = base ? await reportsFolder(base) : undefined;
  console.warn(
    `e2e: the smoke test saves an "e2e smoke" eval run in the server's reports folder (${folder ?? "AGX_REPORTS_DIR, default evals/reports"}) and the API cannot delete it; to keep it out of your runs, start \`agx serve\` with AGX_REPORTS_DIR set to a temporary folder.`,
  );
}

/** The reports folder the server uses, as GET /api/env reports it; nothing if it cannot say. */
async function reportsFolder(base: string): Promise<string | undefined> {
  const token = process.env.AGX_API_TOKEN;
  try {
    const res = await fetch(new URL("/api/env", base), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) return undefined;
    const env = (await res.json()) as { vars?: { name: string; effective?: string }[] };
    return env.vars?.find((v) => v.name === "AGX_REPORTS_DIR")?.effective;
  } catch {
    return undefined; // not up yet, or not this API: the tests will say so
  }
}
