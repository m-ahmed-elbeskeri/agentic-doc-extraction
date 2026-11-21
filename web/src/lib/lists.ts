/** Add `item` to `list`, or take it out if it is there (a ticked checkbox). A new array either way. */
export const toggle = <T>(list: readonly T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

/** Items with React keys made from their content (`keyOf`), a repeat numbered ("#1"), so each
 *  row keeps its key when the list grows or reorders, which an index key would not. */
export function keyed<T>(items: readonly T[], keyOf: (item: T) => string): [string, T][] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const key = keyOf(item);
    const repeat = seen.get(key) ?? 0;
    seen.set(key, repeat + 1);
    return [repeat ? `${key}#${repeat}` : key, item];
  });
}
