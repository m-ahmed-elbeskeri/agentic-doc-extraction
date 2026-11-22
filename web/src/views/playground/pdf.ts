export const isPdf = (f: File): boolean => f.type === "application/pdf" || (!f.type && /\.pdf$/i.test(f.name));
