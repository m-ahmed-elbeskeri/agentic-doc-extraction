/** State some modules keep for the whole page (the API cache, the API token, the leave guards, a page
 *  image's session renewal). Each such module registers how to clear it here, so the tests can start
 *  every test from nothing with one call (testSetup.ts) and no list to keep up to date. The app itself
 *  never clears it: a page load starts afresh. */

const resets = new Set<() => void>();

/** Called by a module when it loads, with how to clear what it keeps. */
export function onResetModuleState(reset: () => void): void {
  resets.add(reset);
}

/** Clears what every loaded module keeps. */
export function resetModuleState(): void {
  for (const reset of resets) reset();
}
