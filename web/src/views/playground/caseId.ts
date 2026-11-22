import { slugify } from "@/lib/slugify";

/** A case id suggested from a file name: "Donor Form 2.pdf" -> "donor-form-2". */
export const suggestCaseId = (filename: string): string => slugify(filename.replace(/\.pdf$/i, ""), 64);
