/** A label the server refused against the form's schema: a 422 whose detail is the validation report
 *  ({ valid: false, errors }), as POST and PUT /api/dataset send it. Shared by the pages that save labels. */
import { ApiError } from "@/api/client";
import type { ValidationError } from "@/api/types";

/** The report's errors, one per path, or null when the failure is anything else (shown in its own words). */
export function schemaErrorsOf(failure: unknown): ValidationError[] | null {
  if (!(failure instanceof ApiError) || failure.status !== 422) return null;
  const errors = (failure.detail as { errors?: unknown } | null)?.errors;
  return Array.isArray(errors) ? (errors as ValidationError[]) : null;
}
