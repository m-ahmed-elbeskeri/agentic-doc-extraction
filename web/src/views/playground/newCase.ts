/** What saving a result as a labelled case starts from: the case id it suggests and the dataset it
 *  saves to unless another is picked. */
import { slugify } from "@/lib/slugify";

/** A case id suggested from a file name: "Donor Form 2.pdf" -> "donor-form-2". */
export const suggestCaseId = (filename: string): string => slugify(filename.replace(/\.pdf$/i, ""), 64);

/** Where the server puts a case saved with no dataset named (made on its first save, not gated).
 *  The form names it explicitly, as its default, so a draft label never lands in a gated dataset. */
export const APP_CASES = "app-cases.yaml";
