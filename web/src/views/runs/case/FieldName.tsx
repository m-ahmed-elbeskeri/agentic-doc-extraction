/** A field's name in the run tables (a result with its value is components/FieldValue). */
import { useLabels } from "../../../hooks/useLabels";

export function FieldName({ path, critical, short }: { path: string; critical?: boolean; short?: boolean }) {
  const { fieldTitle } = useLabels();
  return (
    <>
      <div title={short ? path : undefined}>
        {fieldTitle(path)}
        {critical && <span className="crit">critical</span>}
      </div>
      {!short && <div className="mono small muted">{path}</div>}
    </>
  );
}
