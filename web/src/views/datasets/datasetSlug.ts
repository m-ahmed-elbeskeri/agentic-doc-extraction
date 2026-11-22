import { slugify } from "@/lib/slugify";

/** File-name stem: the server keeps a name only if ≤48 letters, digits and inner "-" (routes/datasets.py). */
export const slug = (name: string) => slugify(name, 48);
