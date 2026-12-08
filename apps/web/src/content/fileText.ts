// Turns a file picked on the check page into plain text. PDF and Excel files are read in the
// browser itself, so nothing leaves the device until the person presses Check, and the text is
// shown in the box first so it can be read and trimmed.

import type { CellValue } from "read-excel-file/browser";

/** Pages of a PDF read at most: the check takes at most 16,000 bytes of text anyway. */
const MAX_PAGES = 30;

/** The plain text of a text, CSV, PDF or Excel (.xlsx) file. */
export async function fileText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf") || file.type === "application/pdf") return pdfText(file);
  if (name.endsWith(".xlsx")) return xlsxText(file);
  return file.text();
}

async function pdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    let text = "";
    for (const item of content.items) {
      if (!("str" in item)) continue;
      text += item.str + (item.hasEOL ? "\n" : "");
    }
    pages.push(text.replace(/[ \t]+\n/g, "\n").trim());
  }
  await task.destroy();
  return pages.filter((p) => p !== "").join("\n\n");
}

/** One cell as a person reads it: numbers in plain form, dates as YYYY-MM-DD. */
export function cellText(v: CellValue | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

async function xlsxText(file: File): Promise<string> {
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const sheets = await readXlsxFile(file);
  return sheets
    .map((s) => {
      const rows = s.data
        .map((row) => row.map(cellText).join("\t").trimEnd())
        .filter((r) => r !== "");
      return sheets.length > 1 ? [`# ${s.sheet}`, ...rows].join("\n") : rows.join("\n");
    })
    .join("\n\n");
}
