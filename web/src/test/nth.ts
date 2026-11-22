/** Throws naming the index when missing, rather than an `undefined` that fails somewhere later. */
export function nth<T>(items: ArrayLike<T>, i: number): T {
  const item = items[i];
  if (item === undefined) throw new Error(`no item at ${i} of ${items.length}`);
  return item;
}
