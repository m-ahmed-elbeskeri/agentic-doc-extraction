/** A note's page, written as a number or as text ("2"); anything else ("2-3", none) is on no one page. */
export const notePage = (page: number | string | undefined): number | null => {
  if (typeof page === "number") return Number.isInteger(page) ? page : null;
  return typeof page === "string" && /^\s*\d+\s*$/.test(page) ? Number(page) : null;
};
