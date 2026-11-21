/** Why /api/meta could not be loaded, in words the user can act on (in api/, as it reads ApiErrors). */
import { ApiError, isUnreachable } from "./http";

/** A refused token asks for the token; an answer from the API itself (it runs, but failed) points
 *  at its log; no answer, or a proxy's 502-504, means it is not running. */
export function metaProblem(failure: unknown, error: string): string {
  if (failure instanceof ApiError && failure.status === 401)
    return "This server needs its API token, and none was given. Try again to enter it.";
  if (failure instanceof ApiError && !isUnreachable(failure))
    return `The API failed to answer (${failure.status}): ${error}. See the agx serve log.`;
  return `Cannot reach the API: ${error}. Start it with agx serve.`;
}
