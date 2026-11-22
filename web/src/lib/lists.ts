/** Add or remove `item`; always a new array. */
export const toggle = <T>(list: readonly T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

/** Content-based React keys (repeats numbered "#1"), so rows keep their keys when the list grows or reorders. */
export function keyed<T>(items: readonly T[], keyOf: (item: T) => string): [string, T][] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const key = keyOf(item);
    const repeat = seen.get(key) ?? 0;
    seen.set(key, repeat + 1);
    return [repeat ? `${key}#${repeat}` : key, item];
  });
}
