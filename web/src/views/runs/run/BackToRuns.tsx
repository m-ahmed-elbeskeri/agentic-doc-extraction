import { href } from "@/lib/routes";

/** The run page's way back, the same while it loads and once it has. */
export function BackToRuns() {
  return (
    <a href={href.runs()} className="crumb">
      ← All runs
    </a>
  );
}
