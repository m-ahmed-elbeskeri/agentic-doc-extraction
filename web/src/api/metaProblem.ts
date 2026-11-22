import { ApiError, isUnreachable } from "./http";

/** Why /api/meta failed, in words the user can act on. */
export function metaProblem(failure: unknown, error: string): string {
  if (failure instanceof ApiError && failure.status === 401)
    return "This server needs its API token, and none was given. Try again to enter it.";
  if (failure instanceof ApiError && !isUnreachable(failure))
    return `The API failed to answer (${failure.status}): ${error}. See the agx serve log.`;
  return `Cannot reach the API: ${error}. Start it with agx serve.`;
}
