/** An Error's message, else the thrown value as text (objects as JSON, not "[object Object]"). */
export const messageOf = (e: unknown): string => {
  if (e instanceof Error) return e.message || "request failed";
  if (typeof e === "string") return e || "request failed";
  if (typeof e === "number" || typeof e === "boolean" || typeof e === "bigint") return String(e);
  return (e === null || e === undefined ? undefined : JSON.stringify(e)) ?? "request failed";
};
