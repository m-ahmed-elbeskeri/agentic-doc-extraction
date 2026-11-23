/** Why a run failed. A job the app lost track of may still run on the server, so it can be cancelled. */
import { Alert } from "@/components/ui/Alert";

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
