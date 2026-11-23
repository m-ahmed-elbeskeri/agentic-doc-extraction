export function TraceLinkView({ url }: { url?: string | null }) {
  if (!url) return <span className="muted">-</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      View trace
    </a>
  );
}

/** A figure a run did not record (it predates the metric). */
export const NotRecorded = () => (
  <span className="null" title="Not recorded: this run predates the metric">
    —
  </span>
);

/** Whether a blocking issue is left (advisory ones do not count): yes, no, or not recorded. */
export function NeedsPerson({ yes }: { yes: boolean | null | undefined }) {
  if (yes === undefined || yes === null) return <span className="muted">Needs a person: not recorded</span>;
  return <span className={yes ? "tone-warn" : "muted"}>Needs a person: {yes ? "yes" : "no"}</span>;
}
