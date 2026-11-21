/** Why a run (an extraction or an evaluation) failed. A job the app lost track of may still be
 *  running on the server, so it can still be cancelled from here. */
import { Alert } from "./Alert";

export function JobProblem({
  error,
  lost,
  onCancelLost,
}: {
  error: string | null;
  lost: string | null; // the job lost track of
  onCancelLost: () => void;
}) {
  if (!error) return null;
  return (
    <Alert>
      {error}
      {lost && (
        <>
          {" "}
          <button type="button" className="link" onClick={onCancelLost}>
            Cancel that job
          </button>
        </>
      )}
    </Alert>
  );
}
