/** Why the server refused a label: its 422 schema errors, path by path, under `lead`, or else its message. */
import { schemaErrorsOf } from "@/api/schemaErrors";
import { messageOf } from "@/lib/errors";

export function SchemaErrors({ failure, lead }: { failure: unknown; lead: string }) {
  const errors = schemaErrorsOf(failure);
  if (!errors) return <>{messageOf(failure)}</>;
  return (
    <>
      {lead}
      <ul>
        {errors.map((e, i) => (
          <li key={i}>
            <span className="mono">{e.path}</span>: {e.message}
          </li>
        ))}
      </ul>
    </>
  );
}
