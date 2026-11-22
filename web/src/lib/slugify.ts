/** "Scanned forms only" -> "scanned-forms-only": a-z, 0-9, '-', at most `max`, no trailing '-', accents dropped
 *  ("Ünïcode" -> "unicode"). Datasets allow 48, case ids 64. Only a suggestion: the server judges the name. */
export const slugify = (text: string, max: number): string =>
  text
    .normalize("NFKD") // "ü" -> "u" + a combining mark, which the next step drops
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
