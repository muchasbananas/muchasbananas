/**
 * The text layer of an archived PDF, as the evidence checks read it: pdf.js text items joined by
 * a space, each page prefixed with `[[PAGE N]]` so pinpoint checks can enforce the cited page,
 * whitespace-normalised. Also locates the viewport bounding boxes of a quote on its cited page so
 * the capture tool renders and highlights the actual archived PDF page rather than reconstructed
 * HTML.
 */
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { normalizeText, pinpointSpans } from "../../apps/web/src/reference/evidence.js";

interface PositionedItem {
  x: number;
  y: number;
  width: number;
  height: number;
  str: string;
  fontName: string;
}

function groupLines(items: readonly unknown[]): { y: number; items: PositionedItem[] }[] {
  const lines: { y: number; items: PositionedItem[] }[] = [];
  for (const raw of items) {
    const item = raw as {
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
      fontName?: string;
    };
    if (typeof item.str !== "string" || !item.str.trim()) continue;
    const t = item.transform ?? [1, 0, 0, 1, 0, 0];
    const x = t[4] ?? 0;
    const y = t[5] ?? 0;
    const width = item.width ?? 0;
    const height = Math.max(item.height ?? 0, Math.hypot(t[2] ?? 0, t[3] ?? 0), 10);
    const entry: PositionedItem = {
      x,
      y,
      width,
      height,
      str: item.str,
      fontName: item.fontName ?? "",
    };
    const line = lines.find((l) => Math.abs(l.y - y) <= 4);
    if (line) line.items.push(entry);
    else lines.push({ y, items: [entry] });
  }
  lines.sort((a, b) => b.y - a.y);
  for (const line of lines) {
    const joined = line.items.map((i) => i.str).join(" ");
    const isRtl = /[\u0590-\u05ff]/.test(joined);
    line.items.sort((a, b) => (isRtl ? b.x - a.x : a.x - b.x));
  }
  return lines;
}

interface GlyphSpan {
  unicode: string;
  start: number;
  end: number;
}

interface ShowTextRun {
  fontName: string;
  text: string;
  spans: GlyphSpan[];
  total: number;
  x: number;
  y: number;
  renderedWidth: number;
}

type Matrix = [number, number, number, number, number, number];

function mulMatrix(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/**
 * Extracts exact glyph positions (including numeric `TJ` spacing adjustments and page-space
 * coordinates) and per-font glyph widths from the page operator list so highlight slices match
 * the exact rendered occurrence and glyph boundaries on the page.
 */
async function extractGlyphGeometry(
  page: Awaited<ReturnType<Awaited<ReturnType<typeof getDocument>["promise"]>["getPage"]>>,
): Promise<{
  runs: ShowTextRun[];
  byFont: Map<string, Map<string, number>>;
}> {
  const opList = await page.getOperatorList();
  const byFont = new Map<string, Map<string, number>>();
  const runs: ShowTextRun[] = [];
  interface GraphicsState {
    ctm: Matrix;
    fontName: string;
    fontSize: number;
    hScale: number;
    leading: number;
  }
  let state: GraphicsState = {
    ctm: [1, 0, 0, 1, 0, 0],
    fontName: "",
    fontSize: 1,
    hScale: 1,
    leading: 0,
  };
  const stack: GraphicsState[] = [];
  let tm: Matrix = [1, 0, 0, 1, 0, 0];
  let tlm: Matrix = [1, 0, 0, 1, 0, 0];

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i];
    if (fn === OPS.save) {
      stack.push({ ...state, ctm: [...state.ctm] });
    } else if (fn === OPS.restore) {
      state = stack.pop() ?? {
        ctm: [1, 0, 0, 1, 0, 0],
        fontName: "",
        fontSize: 1,
        hScale: 1,
        leading: 0,
      };
    } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
      state.ctm = mulMatrix(state.ctm, args.slice(0, 6) as Matrix);
    } else if (fn === OPS.beginText) {
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
    } else if (fn === OPS.setTextMatrix && Array.isArray(args) && args.length >= 6) {
      tm = args.slice(0, 6) as Matrix;
      tlm = [...tm];
    } else if (fn === OPS.moveText && Array.isArray(args) && args.length >= 2) {
      tlm = mulMatrix(tlm, [1, 0, 0, 1, Number(args[0] ?? 0), Number(args[1] ?? 0)]);
      tm = [...tlm];
    } else if (fn === OPS.setLeadingMoveText && Array.isArray(args) && args.length >= 2) {
      state.leading = -Number(args[1] ?? 0);
      tlm = mulMatrix(tlm, [1, 0, 0, 1, Number(args[0] ?? 0), Number(args[1] ?? 0)]);
      tm = [...tlm];
    } else if (fn === OPS.setLeading && Array.isArray(args)) {
      state.leading = Number(args[0] ?? 0);
    } else if (fn === OPS.nextLine) {
      tlm = mulMatrix(tlm, [1, 0, 0, 1, 0, -state.leading]);
      tm = [...tlm];
    } else if (fn === OPS.setHScale && Array.isArray(args)) {
      state.hScale = Number(args[0] ?? 100) / 100;
    } else if (fn === OPS.setFont && typeof args?.[0] === "string") {
      state.fontName = args[0];
      state.fontSize = Number(args[1] ?? 1);
    } else if (fn === OPS.showText && Array.isArray(args?.[0])) {
      let map = byFont.get(state.fontName);
      if (!map) {
        map = new Map();
        byFont.set(state.fontName, map);
      }
      const spans: GlyphSpan[] = [];
      let cursor = 0;
      let text = "";
      for (const g of args[0]) {
        if (typeof g === "number") {
          // In PDF TJ arrays, a negative number shifts forward along the text baseline.
          cursor += -g;
        } else if (
          typeof g === "object" &&
          g !== null &&
          typeof g.unicode === "string" &&
          typeof g.width === "number"
        ) {
          map.set(g.unicode, g.width);
          const start = cursor;
          cursor += g.width;
          const chars = [...g.unicode];
          const step = chars.length > 0 ? g.width / chars.length : 0;
          for (let k = 0; k < chars.length; k++) {
            const ch = chars[k] ?? "";
            spans.push({ unicode: ch, start: start + step * k, end: start + step * (k + 1) });
            text += ch;
          }
        }
      }
      const m = mulMatrix(state.ctm, tm);
      const advance = (cursor * state.fontSize * state.hScale) / 1000;
      const scaleX = Math.hypot(m[0], m[1]);
      if (spans.length > 0 && cursor > 0) {
        runs.push({
          fontName: state.fontName,
          text,
          spans,
          total: cursor,
          x: m[4],
          y: m[5],
          renderedWidth: Math.abs(advance) * scaleX,
        });
      }
      tm = mulMatrix(tm, [1, 0, 0, 1, advance, 0]);
    }
  }
  return { runs, byFont };
}

/**
 * Maps each character index in `normalizeText(item.str)` to its exact fractional [start, end]
 * horizontal advance range along `item.str`, matching the positioned `OPS.showText` run at
 * `(item.x, item.y)` (preserving numeric `TJ` kerning adjustments) and falling back to per-font
 * glyph widths.
 */
function normalizedCharFractions(
  item: PositionedItem,
  runs: readonly ShowTextRun[],
  widths: Map<string, number> | undefined,
): { startFrac: number[]; endFrac: number[]; visualOrder: boolean } {
  const raw = item.str;
  const reversedRaw = [...raw].reverse().join("");
  let matchedRun: ShowTextRun | undefined;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const r of runs) {
    if (r.fontName !== item.fontName || (r.text !== raw && r.text !== reversedRaw)) continue;
    const dist = Math.hypot(r.x - item.x, r.y - item.y) + Math.abs(r.renderedWidth - item.width);
    if (dist < bestDist) {
      bestDist = dist;
      matchedRun = r;
    }
  }
  const rawChars = [...raw];
  let charStarts: number[];
  let charEnds: number[];
  let denom: number;
  let visualOrder = false;

  if (matchedRun && matchedRun.spans.length === rawChars.length) {
    denom = matchedRun.total > 0 ? matchedRun.total : 1;
    if (matchedRun.text === raw) {
      charStarts = matchedRun.spans.map((s) => s.start);
      charEnds = matchedRun.spans.map((s) => s.end);
    } else {
      visualOrder = true;
      charStarts = rawChars.map(
        (_, idx) => matchedRun.spans[rawChars.length - 1 - idx]?.start ?? 0,
      );
      charEnds = rawChars.map(
        (_, idx) => matchedRun.spans[rawChars.length - 1 - idx]?.end ?? denom,
      );
    }
  } else {
    charStarts = [];
    charEnds = [];
    let cursor = 0;
    for (const ch of rawChars) {
      const w = widths?.get(ch) ?? (/\s/.test(ch) ? 250 : 500);
      charStarts.push(cursor);
      cursor += w;
      charEnds.push(cursor);
    }
    denom = cursor > 0 ? cursor : 1;
  }

  // Mirror normalizeText(raw): collapse whitespace runs and trim leading/trailing whitespace.
  const startFrac: number[] = [];
  const endFrac: number[] = [];
  let i = 0;
  while (i < rawChars.length && /\s/.test(rawChars[i] ?? "")) i++;
  let end = rawChars.length;
  while (end > i && /\s/.test(rawChars[end - 1] ?? "")) end--;
  while (i < end) {
    if (/\s/.test(rawChars[i] ?? "")) {
      const wsStart = i;
      while (i < end && /\s/.test(rawChars[i] ?? "")) i++;
      const s0 = Math.min(charStarts[wsStart] ?? 0, charStarts[i - 1] ?? 0);
      const e1 = Math.max(charEnds[wsStart] ?? 0, charEnds[i - 1] ?? denom);
      startFrac.push(s0 / denom);
      endFrac.push(e1 / denom);
    } else {
      startFrac.push((charStarts[i] ?? 0) / denom);
      endFrac.push((charEnds[i] ?? denom) / denom);
      i++;
    }
  }
  return { startFrac, endFrac, visualOrder };
}

export async function pdfText(bytes: Uint8Array): Promise<string> {
  const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    const lines = groupLines(content.items);
    const pageText = normalizeText(
      lines.map((line) => line.items.map((i) => i.str).join(" ")).join(" "),
    );
    pages.push(`[[PAGE ${p}]]${pageText ? ` ${pageText}` : ""}`);
  }
  await doc.destroy();
  return normalizeText(pages.join(" "));
}

export interface PdfHighlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
  emphasis: boolean;
}

/**
 * Returns the 1-based PDF page number on which `quote` occurs within `pinpoint` in `text` (the
 * output of `pdfText`). When `pinpoint` names a page explicitly (`(p N)`), returns `N`; otherwise
 * finds the `[[PAGE N]]` marker preceding the matched quote inside `pinpointSpans(text, pinpoint)`.
 */
export function pdfQuotePage(
  text: string,
  pinpoint: string,
  quote: string,
  jurisdiction?: string,
): number | null {
  const explicit = /\(\s*p\s+(\d+)\s*\)/.exec(pinpoint);
  if (explicit?.[1]) return Number(explicit[1]);
  const spans = pinpointSpans(text, pinpoint, undefined, jurisdiction);
  if (!spans || spans.length === 0) return null;
  const qNorm = normalizeText(quote);
  if (!qNorm) return null;
  for (const [s, e] of spans) {
    const at = text.slice(s, e).indexOf(qNorm);
    if (at < 0) continue;
    const pos = s + at;
    let lastPage: number | null = null;
    for (const m of text.slice(0, pos).matchAll(/\[\[PAGE (\d+)\]\]/g)) {
      lastPage = Number(m[1]);
    }
    return lastPage;
  }
  return null;
}

/**
 * Finds the viewport pixel rectangles on `pageNum` of the archived PDF whose text layer matches
 * `quote` within `pinpoint` (when provided, using the exact same `pinpointSpans` bounds as
 * validation so repeated text outside the cited section is never highlighted), and flags
 * rectangles overlapping any `emphasis` phrase.
 */
export async function pdfQuoteRects(
  bytes: Uint8Array,
  pageNum: number,
  quote: string,
  emphasis: readonly string[],
  scale = 2,
  pinpoint?: string,
  taggedText?: string,
  /** The source's jurisdiction, so national pinpoint forms resolve as in the evidence check. */
  jurisdiction?: string,
): Promise<{ pageWidth: number; pageHeight: number; rects: PdfHighlightRect[] } | null> {
  const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  try {
    if (pageNum < 1 || pageNum > doc.numPages) return null;
    const page = await doc.getPage(pageNum);
    const viewport = page.getViewport({ scale });
    const [content, glyphGeom] = await Promise.all([
      page.getTextContent(),
      extractGlyphGeometry(page),
    ]);
    const lines = groupLines(content.items);
    const ordered = lines.flatMap((l) => l.items);

    const spans: { start: number; end: number; item: PositionedItem; tok: string }[] = [];
    let pageNorm = "";
    for (const item of ordered) {
      const tok = normalizeText(item.str);
      if (!tok) continue;
      if (pageNorm.length > 0) pageNorm += " ";
      const start = pageNorm.length;
      pageNorm += tok;
      spans.push({ start, end: pageNorm.length, item, tok });
    }

    const qNorm = normalizeText(quote);
    let qStart = -1;
    if (pinpoint) {
      let tagged = "";
      let pagePrefixLen = -1;
      const pageMarker = `[[PAGE ${pageNum}]] `;
      if (taggedText) {
        const at = taggedText.indexOf(pageMarker);
        if (
          at >= 0 &&
          taggedText.slice(at + pageMarker.length, at + pageMarker.length + pageNorm.length) ===
            pageNorm
        ) {
          tagged = taggedText;
          pagePrefixLen = at + pageMarker.length;
        }
      }
      if (pagePrefixLen < 0) {
        const pageParts: string[] = [];
        for (let p = 1; p <= doc.numPages; p++) {
          const pNorm =
            p === pageNum
              ? pageNorm
              : normalizeText(
                  groupLines((await (await doc.getPage(p)).getTextContent()).items)
                    .flatMap((l) => l.items)
                    .map((it) => it.str)
                    .join(" "),
                );
          const marker = `[[PAGE ${p}]] `;
          if (p === pageNum) {
            pagePrefixLen =
              (pageParts.length > 0 ? pageParts.join(" ").length + 1 : 0) + marker.length;
          }
          pageParts.push(`${marker}${pNorm}`);
        }
        tagged = pageParts.join(" ");
      }
      const allowedSpans = pinpointSpans(tagged, pinpoint, undefined, jurisdiction);
      if (!allowedSpans || allowedSpans.length === 0) return null;
      const pageEndOffset = pagePrefixLen + pageNorm.length;
      for (const [s, e] of allowedSpans) {
        const cs = Math.max(s, pagePrefixLen);
        const ce = Math.min(e, pageEndOffset);
        if (cs >= ce) continue;
        const at = tagged.slice(cs, ce).indexOf(qNorm);
        if (at >= 0) {
          qStart = cs + at - pagePrefixLen;
          break;
        }
      }
    } else {
      qStart = pageNorm.indexOf(qNorm);
    }
    if (qStart < 0) return null;
    const qEnd = qStart + qNorm.length;

    const emRanges: [number, number][] = [];
    for (const em of emphasis) {
      const eNorm = normalizeText(em);
      if (!eNorm) continue;
      const at = pageNorm.indexOf(eNorm, qStart);
      if (at >= qStart && at + eNorm.length <= qEnd) {
        emRanges.push([at, at + eNorm.length]);
      }
    }

    const rects: PdfHighlightRect[] = [];
    for (const { start, end, item, tok } of spans) {
      const qLo = Math.max(start, qStart);
      const qHi = Math.min(end, qEnd);
      if (qHi <= qLo) continue;

      const isRtlItem = /[\u0590-\u05ff]/.test(item.str);
      const { startFrac, endFrac, visualOrder } = normalizedCharFractions(
        item,
        glyphGeom.runs,
        glyphGeom.byFont.get(item.fontName),
      );
      // Partition [qLo, qHi] into contiguous emphasis and non-emphasis character sub-ranges so
      // emphasis aligns with exact PDF glyph positions and never spills onto adjacent words.
      const cuts = new Set<number>([qLo, qHi]);
      for (const [es, ee] of emRanges) {
        if (ee > qLo && es < qHi) {
          cuts.add(Math.max(qLo, es));
          cuts.add(Math.min(qHi, ee));
        }
      }
      const sorted = [...cuts].sort((a, b) => a - b);
      for (let i = 0; i < sorted.length - 1; i++) {
        const segLo = sorted[i] ?? qLo;
        const segHi = sorted[i + 1] ?? qHi;
        if (segHi <= segLo) continue;
        const isEm = emRanges.some(([es, ee]) => segLo >= es && segHi <= ee);
        const idx0 = segLo - start;
        const idx1 = segHi - start - 1;
        const w = item.width > 0 ? item.width : 1;
        let pdfX1: number;
        let pdfX2: number;
        if (visualOrder && startFrac.length === tok.length) {
          // Visual-order fractions are already left-to-right along item.x .. item.x + w.
          const loFrac = Math.min(startFrac[idx0] ?? 0, startFrac[idx1] ?? 0);
          const hiFrac = Math.max(endFrac[idx0] ?? 1, endFrac[idx1] ?? 1);
          pdfX1 = item.x + w * loFrac;
          pdfX2 = item.x + w * hiFrac;
        } else {
          const f0 =
            startFrac.length === tok.length
              ? (startFrac[idx0] ?? idx0 / Math.max(1, tok.length))
              : idx0 / Math.max(1, tok.length);
          const f1 =
            endFrac.length === tok.length
              ? (endFrac[idx1] ?? (idx1 + 1) / Math.max(1, tok.length))
              : (idx1 + 1) / Math.max(1, tok.length);
          pdfX1 = isRtlItem ? item.x + w * (1 - f1) : item.x + w * f0;
          pdfX2 = isRtlItem ? item.x + w * (1 - f0) : item.x + w * f1;
        }
        const [x1, y1, x2, y2] = viewport.convertToViewportRectangle([
          pdfX1,
          item.y - item.height * 0.2,
          pdfX2,
          item.y + item.height,
        ]);
        const left = Math.min(x1 ?? 0, x2 ?? 0);
        const top = Math.min(y1 ?? 0, y2 ?? 0);
        const width = Math.abs((x2 ?? 0) - (x1 ?? 0));
        const height = Math.max(Math.abs((y2 ?? 0) - (y1 ?? 0)), 8);
        if (width > 0) rects.push({ left, top, width, height, emphasis: isEm });
      }
    }
    if (rects.length === 0) return null;
    return { pageWidth: viewport.width, pageHeight: viewport.height, rects };
  } finally {
    await doc.destroy();
  }
}
