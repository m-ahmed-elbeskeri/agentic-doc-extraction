/** The item at `i`, where the caller knows there is one (a fixture, an element rendered): an error naming
 *  the index if there is not, rather than an `undefined` that fails somewhere later. */
export function nth<T>(items: ArrayLike<T>, i: number): T {
  const item = items[i];
  if (item === undefined) throw new Error(`no item at ${i} of ${items.length}`);
  return item;
}
