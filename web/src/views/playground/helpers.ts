/** Pure helpers for the Playground's components (kept out of .tsx files for fast refresh). */
import { slugify } from "@/lib/slugify";

export const isPdf = (f: File): boolean => f.type === "application/pdf" || (!f.type && /\.pdf$/i.test(f.name));

/** A case id suggested from a file name: "Donor Form 2.pdf" -> "donor-form-2". */
export const suggestCaseId = (filename: string): string => slugify(filename.replace(/\.pdf$/i, ""), 64);

/** Where the server puts a case saved with no dataset named (made on its first save, not gated).
 *  The form names it explicitly, as its default, so a draft label never lands in a gated dataset. */
export const APP_CASES = "app-cases.yaml";
