// What the import page accepts (the server checks again: checkUpload in
// supabase/functions/import-tvtime/lib/parser.ts). Pure, so node's test runner can load it.

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // all files together
export const MAX_IMPORT_FILES = 50;

type Named = { name: string; size: number };
const isZip = (f: Named) => /\.zip$/i.test(f.name);
const isCsv = (f: Named) => /\.(csv|tsv)$/i.test(f.name);

/** Why these files can't be imported, in words for the user; null when they can. */
export function importFilesProblem(files: Named[]): string | null {
  if (files.length === 0) return "Choose your export's .zip, or the CSV files from it";
  const wrong = files.find((f) => !isZip(f) && !isCsv(f));
  if (wrong) return `"${wrong.name}" isn't a .zip or .csv file`;
  if (files.some(isZip) && files.length > 1) return "Choose either one .zip or the CSV files, not both";
  if (files.length > MAX_IMPORT_FILES) return `Choose at most ${MAX_IMPORT_FILES} files`;
  const empty = files.find((f) => f.size === 0);
  if (empty) return `"${empty.name}" is empty`;
  if (files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES) return "That's more than the 50 MB limit";
  return null;
}
