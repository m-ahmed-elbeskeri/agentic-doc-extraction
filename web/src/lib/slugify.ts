/** A name in the server's file-and-id characters (a-z, 0-9 and '-'), at most `max` long and never
 *  ending in '-': "Scanned forms only" -> "scanned-forms-only". Dataset files allow 48 characters,
 *  case ids 64. Only a suggestion: the server judges the name. */
export const slugify = (text: string, max: number): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
