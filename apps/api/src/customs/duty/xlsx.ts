/**
 * A minimal streaming XLSX reader for archived source files (TARIC extracts). It reads one
 * worksheet row by row without inflating the whole sheet: the TARIC "Duties Import 01-99.xlsx"
 * sheet is ~115 MB of XML, more than a Worker should hold at once.
 *
 * Supports what the sources use: inline strings, shared strings, plain values. Cell text is
 * returned exactly as stored (entities decoded), so it can serve as a verbatim quote. Sync: the
 * inflater runs in the caller's thread.
 */
import { Unzip, UnzipInflate, unzipSync } from "fflate";

export const DEFAULT_SHEET = "xl/worksheets/sheet1.xml";

/** One worksheet row: its 1-based number and its cells by column letter. */
export interface XlsxRow {
  row: number;
  cells: Map<string, string>;
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
    e.startsWith("#x")
      ? String.fromCodePoint(Number.parseInt(e.slice(2), 16))
      : e.startsWith("#")
        ? String.fromCodePoint(Number(e.slice(1)))
        : (ENTITY[e] ?? ""),
  );
}

/** The text of all <t> elements in an XML fragment, concatenated (rich text runs). */
function textOf(fragment: string): string {
  let out = "";
  for (const m of fragment.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
  return decodeXml(out);
}

/** Reads one entry of a ZIP archive whole (for small entries). Null when absent. */
export function zipEntry(zip: Uint8Array, name: string): Uint8Array | null {
  const files = unzipSync(zip, { filter: (f) => f.name === name });
  return files[name] ?? null;
}

/** The names of the entries of a ZIP archive. */
export function zipEntryNames(zip: Uint8Array): string[] {
  const names: string[] = [];
  unzipSync(zip, {
    filter: (f) => {
      names.push(f.name);
      return false;
    },
  });
  return names;
}

function sharedStrings(xlsx: Uint8Array): string[] {
  const bytes = zipEntry(xlsx, "xl/sharedStrings.xml");
  if (!bytes) return [];
  const xml = new TextDecoder().decode(bytes);
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1] ?? ""));
}

const CELL = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
const ATTR = (attrs: string, name: string) =>
  new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];

function parseRow(xml: string, shared: string[]): XlsxRow | null {
  const open = /<row\s([^>]*)>/.exec(xml);
  if (!open) return null;
  const rowNumber = Number(ATTR(open[1] ?? "", "r"));
  const cells = new Map<string, string>();
  for (const m of xml.slice(open.index).matchAll(CELL)) {
    const attrs = m[1] ?? "";
    const ref = ATTR(attrs, "r");
    const col = ref ? /^[A-Z]+/.exec(ref)?.[0] : undefined;
    if (!col) continue;
    const body = m[2] ?? "";
    const type = ATTR(attrs, "t");
    let text: string;
    if (type === "inlineStr") text = textOf(body);
    else {
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      if (v === undefined) text = "";
      else if (type === "s") text = shared[Number(v)] ?? "";
      else text = decodeXml(v);
    }
    cells.set(col, text);
  }
  return { row: rowNumber, cells };
}

/**
 * Calls `onRow` for every row of `sheet` in `xlsx`, in order. Return `false` from `onRow` to stop
 * early (the rest of the archive is then not inflated).
 */
export function forEachXlsxRow(
  xlsx: Uint8Array,
  onRow: (row: XlsxRow) => boolean | undefined,
  sheet: string = DEFAULT_SHEET,
): void {
  const shared = sharedStrings(xlsx);
  const decoder = new TextDecoder();
  let buffer = "";
  let stopped = false;
  let found = false;
  const STOP = new Error("stop");
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.onfile = (file) => {
    if (file.name !== sheet) return;
    found = true;
    file.ondata = (err, chunk, final) => {
      if (err) throw err;
      if (stopped) return;
      buffer += decoder.decode(chunk, { stream: !final });
      const last = buffer.lastIndexOf("</row>");
      if (last < 0) return;
      const complete = buffer.slice(0, last);
      buffer = buffer.slice(last + 6);
      for (const xml of complete.split("</row>")) {
        const row = parseRow(xml, shared);
        if (row && onRow(row) === false) {
          stopped = true;
          throw STOP;
        }
      }
    };
    file.start();
  };
  try {
    // Push in small slices: the inflater emits one output buffer per push, so a single push of
    // the whole archive would materialise the whole sheet.
    const SLICE = 1 << 16;
    for (let i = 0; i < xlsx.length && !stopped; i += SLICE) {
      unzip.push(xlsx.subarray(i, i + SLICE), i + SLICE >= xlsx.length);
    }
  } catch (e) {
    if (e !== STOP) throw e;
  }
  if (!found) throw new Error(`${sheet} is not in the workbook`);
}

/** The text of a whole row as a quote: the given columns' cells, joined by " | ". */
export const rowText = (row: XlsxRow, cols: string[]) =>
  cols.map((c) => row.cells.get(c) ?? "").join(" | ");

/** Reads the wanted rows (by 1-based number) in one pass; absent rows are not in the result. */
export function xlsxRows(
  xlsx: Uint8Array,
  wanted: Iterable<number>,
  sheet: string = DEFAULT_SHEET,
): Map<number, XlsxRow> {
  const rows = new Set(wanted);
  const last = Math.max(0, ...rows);
  const out = new Map<number, XlsxRow>();
  forEachXlsxRow(
    xlsx,
    (r) => {
      if (rows.has(r.row)) out.set(r.row, r);
      return r.row < last;
    },
    sheet,
  );
  return out;
}
