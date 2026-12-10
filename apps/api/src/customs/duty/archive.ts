/**
 * The raw archive and the locator verifier (docs/duty-matrix-design.md §3.1).
 *
 * Every fetched source response is stored unmodified under `raw/<sha256>` (R2 in production, a
 * directory or memory in tools and tests). A value's evidence is the archived artifact, a locator
 * into it and the verbatim text at the locator. Capturing reads that text from the archived bytes
 * (never from a live page); verifying re-reads it, checks the bytes still hash to the address, and
 * checks the text is unchanged and contains the claimed value.
 *
 * Runs in a Worker and in Bun: hashing uses WebCrypto, decoding uses TextDecoder.
 */
import type { Locator, Provenance, RawArtifact } from "./model.js";
import { rowText, type XlsxRow, xlsxRows, zipEntry } from "./xlsx.js";

export interface ArchiveStore {
  get(sha256: string): Promise<Uint8Array | null>;
  /** Stores bytes at their address; a no-op when already stored (content addressing). */
  put(sha256: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

export const archiveKey = (sha256: string) => `raw/${sha256}`;

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Minimal shape of the R2 binding this store uses. */
export interface R2Like {
  head(key: string): Promise<unknown | null>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(
    key: string,
    value: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

export function r2ArchiveStore(bucket: R2Like): ArchiveStore {
  return {
    async get(sha256) {
      const obj = await bucket.get(archiveKey(sha256));
      return obj ? new Uint8Array(await obj.arrayBuffer()) : null;
    },
    async put(sha256, bytes, contentType) {
      if (await bucket.head(archiveKey(sha256))) return;
      await bucket.put(archiveKey(sha256), bytes, { httpMetadata: { contentType } });
    },
  };
}

export function memoryArchiveStore(): ArchiveStore & { size(): number } {
  const objects = new Map<string, Uint8Array>();
  return {
    async get(sha256) {
      return objects.get(sha256) ?? null;
    },
    async put(sha256, bytes) {
      if (!objects.has(sha256)) objects.set(sha256, bytes);
    },
    size: () => objects.size,
  };
}

/** Archives one fetched response and returns its manifest row. Idempotent. */
export async function archiveResponse(
  store: ArchiveStore,
  fetched: Omit<RawArtifact, "sha256" | "bytes"> & { body: Uint8Array },
): Promise<RawArtifact> {
  const sha256 = await sha256Hex(fetched.body);
  await store.put(sha256, fetched.body, fetched.contentType);
  const { body, ...meta } = fetched;
  return { ...meta, sha256, bytes: body.byteLength };
}

// ---------- extraction at a locator ----------

const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

function jsonPointer(doc: unknown, pointer: string): unknown {
  if (pointer === "") return doc;
  if (!pointer.startsWith("/")) return undefined;
  let node: unknown = doc;
  for (const raw of pointer.slice(1).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(node)) {
      if (!/^(0|[1-9]\d*)$/.test(key)) return undefined;
      node = node[Number(key)];
    } else if (node !== null && typeof node === "object" && Object.hasOwn(node, key)) {
      node = (node as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  return node;
}

/** Splits delimited text into rows of fields; double quotes escape delimiters and newlines. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** The XLSX workbook a locator reads: the artifact itself, or an entry of a ZIP artifact. */
function workbookOf(bytes: Uint8Array, entry: string | undefined): Uint8Array | null {
  if (entry === undefined) return bytes;
  try {
    return zipEntry(bytes, entry);
  } catch {
    return null;
  }
}

/**
 * The texts at many XLSX row locators of one artifact, read in one pass per workbook and sheet.
 * Returns one entry per locator, in order; null where it does not resolve.
 */
export function extractXlsxRows(
  bytes: Uint8Array,
  locators: Extract<Locator, { kind: "xlsx" }>[],
): (string | null)[] {
  const groups = new Map<string, Extract<Locator, { kind: "xlsx" }>[]>();
  for (const l of locators) {
    const key = JSON.stringify([l.entry ?? null, l.sheet]);
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const texts = new Map<Extract<Locator, { kind: "xlsx" }>, string | null>();
  for (const group of groups.values()) {
    const first = group[0];
    if (!first) continue;
    const book = workbookOf(bytes, first.entry);
    let rows: Map<number, XlsxRow> | null = null;
    if (book) {
      try {
        rows = xlsxRows(
          book,
          group.map((l) => l.row),
          first.sheet,
        );
      } catch {
        rows = null;
      }
    }
    for (const l of group) {
      const row = rows?.get(l.row);
      texts.set(l, row ? rowText(row, l.cols) : null);
    }
  }
  return locators.map((l) => texts.get(l) ?? null);
}

/**
 * The texts at many locators of one artifact, reading the artifact once per kind: one JSON parse
 * for all JSON pointers, one pass per workbook for XLSX rows. Null where a locator does not resolve.
 */
export function extractMany(bytes: Uint8Array, locators: Locator[]): (string | null)[] {
  const out: (string | null)[] = locators.map(() => null);
  const xlsx: { i: number; l: Extract<Locator, { kind: "xlsx" }> }[] = [];
  const pointers: { i: number; l: Extract<Locator, { kind: "jsonPointer" }> }[] = [];
  locators.forEach((l, i) => {
    if (l.kind === "xlsx") xlsx.push({ i, l });
    else if (l.kind === "jsonPointer") pointers.push({ i, l });
    else out[i] = extractAt(bytes, l);
  });
  if (xlsx.length > 0) {
    const texts = extractXlsxRows(
      bytes,
      xlsx.map((x) => x.l),
    );
    xlsx.forEach((x, k) => {
      out[x.i] = texts[k] ?? null;
    });
  }
  if (pointers.length > 0) {
    let doc: unknown;
    try {
      doc = JSON.parse(decode(bytes));
    } catch {
      return out;
    }
    for (const p of pointers) {
      const value = jsonPointer(doc, p.l.pointer);
      out[p.i] =
        value === undefined ? null : typeof value === "string" ? value : JSON.stringify(value);
    }
  }
  return out;
}

/** The text at `locator` in `bytes`, or null when the locator does not resolve. */
export function extractAt(bytes: Uint8Array, locator: Locator): string | null {
  if (locator.kind === "xlsx") return extractXlsxRows(bytes, [locator])[0] ?? null;
  let text: string;
  try {
    text = decode(bytes);
  } catch {
    return null;
  }
  switch (locator.kind) {
    case "jsonPointer": {
      let doc: unknown;
      try {
        doc = JSON.parse(text);
      } catch {
        return null;
      }
      const value = jsonPointer(doc, locator.pointer);
      if (value === undefined) return null;
      return typeof value === "string" ? value : JSON.stringify(value);
    }
    case "textLines": {
      const lines = text.split(/\r?\n/);
      if (locator.from > locator.to || locator.to > lines.length) return null;
      return lines.slice(locator.from - 1, locator.to).join("\n");
    }
    case "csvCell": {
      const rows = parseDelimited(text, locator.delimiter);
      const value = rows[locator.row - 1]?.[locator.col];
      return value === undefined ? null : value;
    }
  }
}

/**
 * Capture from an archived file: reads the quote at `locator` from the artifact stored at
 * `sha256`. The bytes are re-hashed first, so a corrupted object never yields a quote.
 */
export async function captureFromArchive(
  store: ArchiveStore,
  sha256: string,
  locator: Locator,
): Promise<{ ok: true; extractedText: string } | { ok: false; problem: string }> {
  const bytes = await store.get(sha256);
  if (!bytes) return { ok: false, problem: `artifact ${sha256} is not in the archive` };
  const actual = await sha256Hex(bytes);
  if (actual !== sha256) return { ok: false, problem: `artifact ${sha256} hashes to ${actual}` };
  const extractedText = extractAt(bytes, locator);
  if (extractedText === null) {
    return {
      ok: false,
      problem: `locator ${JSON.stringify(locator)} does not resolve in ${sha256}`,
    };
  }
  return { ok: true, extractedText };
}

/**
 * The forms a decimal can take in source text: "2.9", "2,9" (decimal comma). A quote proves the
 * value when it contains one of them.
 */
export function decimalForms(value: string): string[] {
  return [...new Set([value, value.replace(".", ",")])];
}

/**
 * Verifies one provenance entry against the archive: the artifact is stored and intact, the
 * locator resolves, the text there equals `extractedText` byte for byte, and (when given) the
 * quote contains one of `mustContain`.
 */
export async function verifyProvenance(
  store: ArchiveStore,
  provenance: Pick<Provenance, "artifact" | "locator" | "extractedText">,
  mustContain?: string[],
): Promise<string[]> {
  const captured = await captureFromArchive(store, provenance.artifact, provenance.locator);
  if (!captured.ok) return [captured.problem];
  const problems: string[] = [];
  if (captured.extractedText !== provenance.extractedText) {
    problems.push(
      `text at the locator is ${JSON.stringify(captured.extractedText)}, not ${JSON.stringify(provenance.extractedText)}`,
    );
  }
  if (mustContain && !mustContain.some((v) => provenance.extractedText.includes(v))) {
    problems.push(
      `quote ${JSON.stringify(provenance.extractedText)} contains none of ${mustContain.join(", ")}`,
    );
  }
  return problems;
}
