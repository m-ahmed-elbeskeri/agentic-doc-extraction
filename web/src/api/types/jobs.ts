/** Queued jobs (GET /api/jobs/{id}): their status and, once done, their result. */
/** The last three are final. */
export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

/** A queued extraction or evaluation (server/jobs.py): POST /api/jobs and /api/eval answer it (202);
 *  GET /api/jobs/{id} polls it, with `result` once done. */
export interface JobStatus<R = unknown> {
  id: string;
  status: JobState;
  position: number | null; // jobs ahead of this one while queued
  created: number; // seconds since the epoch, as the server's clock has it
  waited_s: number;
  elapsed_s: number | null;
  error: string | null; // why it failed, or how it was cancelled ("cancelled while it ran")
  progress: string | null; // what the work last reported ("case 1 of 2: small-digital-form")
  stopping: boolean; // asked to stop while running: it stops before its next agent or case
  kind: "extract" | "eval";
  filename: string; // the PDF, or the dataset file of an evaluation
  profile: string | null;
  name?: string; // an evaluation's run name
  status_url?: string; // in the answer that queued it
  result?: R;
}
