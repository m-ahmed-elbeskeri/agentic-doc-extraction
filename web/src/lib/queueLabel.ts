import type { JobStatus } from "@/api/types";

/** "Queued, 2 ahead" while waiting, else `doing`. The time goes beside the button so its label stays stable. */
export function queueLabel(job: JobStatus | null, doing: string): string {
  if (job?.status === "queued") return `Queued${job.position ? `, ${job.position} ahead` : ""}`;
  return doing;
}
