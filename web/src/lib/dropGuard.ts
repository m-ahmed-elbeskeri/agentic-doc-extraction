/** A file dropped anywhere outside a drop zone would make the browser open it in place of the app,
 *  losing whatever is on the page. This stops that: such a drop does nothing. A drop zone handles its
 *  own drops first (they bubble here after). */

const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
const refuse = (e: DragEvent) => {
  if (carriesFiles(e)) e.preventDefault();
};
let installed = false;

/** Called once by main.tsx when it loads. Safe to call again. */
export function installDropGuard(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  // Both are needed: without dragover's, the browser never offers the drop to the page at all.
  window.addEventListener("dragover", refuse);
  window.addEventListener("drop", refuse);
}
