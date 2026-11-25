/** Where a run came from: when it was made, from which commit and version, and hashes of what it ran
 *  with. Every part may be missing (runs saved before they were recorded), and then is left out. */
import type { EvalResult } from "@/api/types";
import { fmtLocalTime } from "@/lib/format";

/** A hash short enough to read; the whole of it goes in the title, and is copied. */
export const shortHash = (hash: string, length = 12): string => (hash.length > length ? hash.slice(0, length) : hash);

/** "abc1234" of a full commit sha, keeping a "+dirty" mark as words. */
export const shortCommit = (sha: string): string => {
  const dirty = sha.endsWith("+dirty");
  const bare = dirty ? sha.slice(0, -"+dirty".length) : sha;
  return `${bare.slice(0, 7)}${dirty ? " (with uncommitted changes)" : ""}`;
};

/** "Made 25 Nov 2026, 10:30 from commit abc1234, version 1.4.0", or null when none of it is known. */
export function provenanceLine(run: Pick<EvalResult, "created_at" | "git_sha" | "package_version">): string | null {
  const made = run.created_at ? `Made ${fmtLocalTime(run.created_at)}` : null;
  const commit = run.git_sha ? `from commit ${shortCommit(run.git_sha)}` : null;
  const version = run.package_version ? `version ${run.package_version}` : null;
  const line = [[made, commit].filter(Boolean).join(" "), version].filter(Boolean).join(", ");
  return line ? line[0]!.toUpperCase() + line.slice(1) : null;
}
