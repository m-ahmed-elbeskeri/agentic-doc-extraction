/** Common prefix and suffix (case-insensitive) stay plain and the middle is the change; null if nothing to mark. */
export function diffParts(value: string, expected: string): { before: string; changed: string; after: string } | null {
  if (!value || !expected || value === expected) return null;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  let start = 0;
  while (start < value.length && start < expected.length && same(value.charAt(start), expected.charAt(start))) start++;
  let end = 0;
  while (
    end < value.length - start &&
    end < expected.length - start &&
    same(value.charAt(value.length - 1 - end), expected.charAt(expected.length - 1 - end))
  )
    end++;
  const changed = value.slice(start, value.length - end);
  if (!changed) return null;
  return { before: value.slice(0, start), changed, after: value.slice(value.length - end) };
}
