/**
 * TARIC extract rows -> duty measures, goods codes and geographical groups
 * (docs/duty-matrix-design.md §1.2, §2). Pure: no I/O. The ingest (taric-ingest.ts) reads the
 * archived files and writes what this returns.
 *
 * Sources (CIRCABC group "TARIC and Quota data and information", library "TARIC data/<year>/<month>"):
 * - "Duties Import 01-99.xlsx": one row per measure attached to a goods code. Columns: A goods
 *   code, B additional code, C order number, D start date, E end date, F RED_IND, G origin, H
 *   measure type, I legal base, J duty, K origin code, L measure type code.
 * - "Measure exclusions.xlsx": countries excluded from a group measure. Columns: A goods code, B
 *   additional code, C order number, D start date, E end date, F origin, G measure type, H
 *   excluded country, I origin code, J measure type code, K excluded country code.
 * - "Geographical areas composition.xlsx": group memberships. Columns: A group, B start date, C
 *   language, D abbreviation, E description, F member, G member abbreviation, H member description,
 *   I membership start, J membership end, K end date.
 * - "Nomenclature EN.xlsx": goods codes. Columns: A goods code and product-line suffix, B start
 *   date, C end date, D language, E hierarchy position, F indent, G description, H description
 *   start date.
 * The daily delta ZIP ("Measures_<date>.xlsx") has its own columns (DAILY_COLS).
 *
 * Measures have no stable id in the extracts, so a measure is identified by its native key:
 * goods code, additional code, order number, origin code, measure type and start date.
 */
import type {
  DutyExpr,
  Locator,
  MeasureKind,
  Provenance,
} from "../../../api/src/customs/duty/model.js";
import { dayAfter } from "../../../api/src/customs/duty/model.js";
import { rowText, type XlsxRow } from "../../../api/src/customs/duty/xlsx.js";
import { parseTaricDuty } from "./taric-duty.js";

/**
 * The chapters ingested in phase 1: 90 (eyewear, the MVP's BananaOptics lines) and the chapters
 * of the other entries in rules/tariffs (61 T-shirts, 85 smartphones).
 */
export const TARIC_CHAPTERS = ["61", "85", "90"] as const;
export const inScope = (goodsCode: string) => TARIC_CHAPTERS.some((c) => goodsCode.startsWith(c));

export const PARSER = "ingest/eu-taric@1";

/**
 * TARIC measure types that carry a duty, and their kind. Types not listed (import controls,
 * prohibitions, supplementary units, statistical and surveillance measures, AD/CVD notices,
 * registrations and reviews) are not ingested: they carry no duty.
 */
export const TARIC_MEASURE_KINDS: Record<string, MeasureKind> = {
  "103": "mfn",
  "105": "end_use",
  "106": "preferential", // Customs Union duty (Andorra, San Marino, Türkiye)
  "107": "low_value_flat",
  "112": "mfn_suspension",
  "115": "end_use",
  "117": "mfn_suspension",
  "119": "mfn_suspension",
  "122": "mfn_quota",
  "123": "mfn_quota",
  "141": "mfn_suspension", // preferential suspension
  "142": "preferential",
  "143": "preferential_quota",
  "145": "end_use",
  "146": "preferential_quota",
  "147": "preferential_quota",
  "551": "anti_dumping", // provisional
  "552": "anti_dumping", // definitive
  "553": "countervailing", // provisional
  "554": "countervailing", // definitive
  "695": "additional",
  "696": "additional",
  "800": "handling_fee",
};

/** "01-01-1999" (monthly) or "07/12/2026 00:00" (daily) -> "1999-01-01"; "" -> null. */
export function taricDate(text: string): string | null {
  const m = /^(\d{2})[-/](\d{2})[-/](\d{4})/.exec(text.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** TARIC origin code -> geography: "1011" (ERGA OMNES) -> "*", a group -> "TARIC:<id>". */
export function geoOf(originCode: string): string {
  if (originCode === "1011") return "*";
  return /^[A-Z]{2}$/.test(originCode) ? originCode : `TARIC:${originCode}`;
}

/** A TARIC measure as stored in D1 (the `measures` table plus its provenance). */
export interface TaricMeasure {
  id: string;
  nativeKey: string;
  goodsCode: string;
  kind: MeasureKind;
  nativeType: string;
  originCode: string;
  geoInclude: string[];
  geoExclude: string[];
  additionalCode: string | null;
  orderNumber: string | null;
  legalAct: string;
  duty: DutyExpr;
  /** The duty text as the source writes it (part of the quote). */
  dutyText: string;
  preference: {
    agreement: string;
    proofRequired: string | null;
    shippedFrom: string | null;
  } | null;
  validFrom: string;
  /** Exclusive: the source's end date + 1 day. */
  validTo: string | null;
  provenance: Provenance;
}

export interface ArtifactContext {
  artifact: string;
  /** Inside a ZIP artifact (daily delta): the XLSX entry name. */
  entry?: string;
  versionId: string;
  applicableFrom: string;
  parser?: string;
}

export const nativeKey = (f: {
  goodsCode: string;
  additionalCode: string | null;
  orderNumber: string | null;
  originCode: string;
  nativeType: string;
  validFrom: string;
}) =>
  [
    f.goodsCode,
    f.additionalCode ?? "",
    f.orderNumber ?? "",
    f.originCode,
    f.nativeType,
    f.validFrom,
  ].join("|");

export const MONTHLY_COLS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
/** Daily "Measures" sheet: GOODS CODE, ADD_CODE, ORD_NUMB, START_DATE, DESCR_START_DATE, END_DATE, RED_IND, REGULATION, DUTY, GEOGR_AREA, MEAS_TYP_ID, PUBLISH, REC_SEQ_NUM. */
export const DAILY_COLS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M"];

function locatorOf(ctx: ArtifactContext, row: number, cols: string[]): Locator {
  return {
    kind: "xlsx",
    ...(ctx.entry !== undefined && { entry: ctx.entry }),
    sheet: "xl/worksheets/sheet1.xml",
    row,
    cols,
  };
}

interface Fields {
  goodsCode: string;
  additionalCode: string;
  orderNumber: string;
  start: string;
  end: string;
  legalAct: string;
  dutyText: string;
  originCode: string;
  nativeType: string;
  originLabel: string;
  typeLabel: string;
}

function measureOf(
  f: Fields,
  row: XlsxRow,
  cols: string[],
  ctx: ArtifactContext,
): TaricMeasure | null {
  const kind = TARIC_MEASURE_KINDS[f.nativeType];
  if (!kind || !inScope(f.goodsCode)) return null;
  const validFrom = taricDate(f.start);
  if (!validFrom) return null;
  const end = taricDate(f.end);
  const key = {
    goodsCode: f.goodsCode,
    additionalCode: f.additionalCode || null,
    orderNumber: f.orderNumber || null,
    originCode: f.originCode,
    nativeType: f.nativeType,
    validFrom,
  };
  const nk = nativeKey(key);
  const preferential = kind === "preferential";
  return {
    id: `EU:TARIC:${nk}`,
    nativeKey: nk,
    ...key,
    kind,
    geoInclude: [geoOf(f.originCode)],
    geoExclude: [],
    legalAct: f.legalAct,
    duty: parseTaricDuty(f.dutyText),
    dutyText: f.dutyText,
    preference: preferential
      ? {
          agreement: `${f.typeLabel || "Tariff preference"}: ${f.originLabel || f.originCode} (${f.legalAct})`,
          // The proof of origin is in the measure's conditions, which phase 1 does not parse.
          proofRequired: null,
          shippedFrom: null,
        }
      : null,
    validFrom,
    validTo: end ? dayAfter(end) : null,
    provenance: {
      artifact: ctx.artifact,
      locator: locatorOf(ctx, row.row, cols),
      extractedText: rowText(row, cols),
      field: null,
      legalBasis: null,
      inForce: { versionId: ctx.versionId, applicableFrom: ctx.applicableFrom },
      parser: ctx.parser ?? PARSER,
    },
  };
}

const cell = (row: XlsxRow, col: string) => (row.cells.get(col) ?? "").trim();

/** A row of "Duties Import 01-99.xlsx" -> a measure; null for the header, other types and other chapters. */
export function monthlyMeasure(row: XlsxRow, ctx: ArtifactContext): TaricMeasure | null {
  if (row.row === 1) return null;
  return measureOf(
    {
      goodsCode: cell(row, "A"),
      additionalCode: cell(row, "B"),
      orderNumber: cell(row, "C"),
      start: cell(row, "D"),
      end: cell(row, "E"),
      originLabel: cell(row, "G"),
      typeLabel: cell(row, "H"),
      legalAct: cell(row, "I"),
      dutyText: row.cells.get("J") ?? "",
      originCode: cell(row, "K"),
      nativeType: cell(row, "L"),
    },
    row,
    MONTHLY_COLS,
    ctx,
  );
}

export type DailyOperation = "INSERT" | "UPDATE" | "DELETE";

/** A row of the daily delta's Measures sheet -> the operation and the measure. */
export function dailyMeasure(
  row: XlsxRow,
  ctx: ArtifactContext,
): { op: DailyOperation; measure: TaricMeasure } | null {
  if (row.row === 1) return null;
  const op = cell(row, "L");
  if (op !== "INSERT" && op !== "UPDATE" && op !== "DELETE") return null;
  // "REGULATION R1457/26" -> "Regulation 1457/26", the form the monthly extract uses.
  const reg = /^(\w+)\s+([A-Z])?(\d{4}\/\d{2})$/.exec(cell(row, "H"));
  const legalAct = reg
    ? `${(reg[1] ?? "").charAt(0)}${(reg[1] ?? "").slice(1).toLowerCase()} ${reg[3]}`
    : cell(row, "H");
  const measure = measureOf(
    {
      goodsCode: cell(row, "A"),
      additionalCode: cell(row, "B"),
      orderNumber: cell(row, "C"),
      start: cell(row, "D"),
      end: cell(row, "F"),
      originLabel: "",
      typeLabel: "",
      legalAct,
      dutyText: row.cells.get("I") ?? "",
      originCode: cell(row, "J"),
      nativeType: cell(row, "K"),
    },
    row,
    DAILY_COLS,
    ctx,
  );
  return measure ? { op, measure } : null;
}

/** A row of "Measure exclusions.xlsx" -> the native key of the measure and the excluded country. */
export function monthlyExclusion(row: XlsxRow): { nativeKey: string; excluded: string } | null {
  if (row.row === 1) return null;
  const goodsCode = cell(row, "A");
  const validFrom = taricDate(cell(row, "D"));
  const excluded = cell(row, "K");
  if (!inScope(goodsCode) || !validFrom || !excluded) return null;
  return {
    nativeKey: nativeKey({
      goodsCode,
      additionalCode: cell(row, "B") || null,
      orderNumber: cell(row, "C") || null,
      originCode: cell(row, "I"),
      nativeType: cell(row, "J"),
      validFrom,
    }),
    excluded: geoOf(excluded),
  };
}

/** A group membership (a "GeoGroup" row, design §2.2). */
export interface TaricGeoMember {
  groupId: string;
  member: string;
  validFrom: string;
  validTo: string | null;
  provenance: Provenance;
}

export const GEO_COLS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"];

/** A row of "Geographical areas composition.xlsx" -> a membership; null for the header. */
export function monthlyGeoMember(row: XlsxRow, ctx: ArtifactContext): TaricGeoMember | null {
  if (row.row === 1) return null;
  const group = cell(row, "A");
  const member = cell(row, "F");
  const validFrom = taricDate(cell(row, "I"));
  if (!group || !member || !validFrom) return null;
  const end = taricDate(cell(row, "J"));
  return {
    groupId: `TARIC:${group}`,
    member: geoOf(member),
    validFrom,
    validTo: end ? dayAfter(end) : null,
    provenance: {
      artifact: ctx.artifact,
      locator: locatorOf(ctx, row.row, GEO_COLS),
      extractedText: rowText(row, GEO_COLS),
      field: null,
      legalBasis: null,
      inForce: { versionId: ctx.versionId, applicableFrom: ctx.applicableFrom },
      parser: ctx.parser ?? PARSER,
    },
  };
}

/** A goods-nomenclature node. */
export interface TaricGoodsCode {
  code: string;
  suffix: string;
  parent: string | null;
  declarable: boolean;
  description: string;
  validFrom: string;
  validTo: string | null;
  provenance: Provenance;
}

export const NOMENCLATURE_COLS = ["A", "B", "C", "D", "E", "F", "G", "H"];

/**
 * Builds the goods tree from "Nomenclature EN.xlsx" rows (in file order: by code, then suffix),
 * keeping nodes in scope and in force on or after `asOf`. A node's parent is the nearest earlier
 * node of lower depth (chapter 0, heading 1, then 1 + the indent's dashes); a node is declarable
 * when it has suffix 80 and no children. For a code with several description periods, the latest
 * description wins.
 */
export function goodsTree(rows: XlsxRow[], ctx: ArtifactContext, asOf: string): TaricGoodsCode[] {
  const nodes: (TaricGoodsCode & { depth: number })[] = [];
  const byId = new Map<string, TaricGoodsCode & { depth: number; descFrom: string }>();
  for (const row of rows) {
    if (row.row === 1) continue;
    const m = /^(\d{10}) (\d{2})$/.exec(cell(row, "A"));
    if (!m?.[1] || !m[2] || !inScope(m[1])) continue;
    const validFrom = taricDate(cell(row, "B"));
    const end = taricDate(cell(row, "C"));
    if (!validFrom || (end !== null && end < asOf)) continue;
    const hier = Number(cell(row, "E"));
    const dashes = (cell(row, "F").match(/-/g) ?? []).length;
    const depth = hier <= 2 ? 0 : hier <= 4 ? 1 : 1 + Math.max(dashes, 1);
    const id = `${m[1]} ${m[2]}`;
    const descFrom = taricDate(cell(row, "H")) ?? validFrom;
    const existing = byId.get(id);
    if (existing) {
      if (descFrom > existing.descFrom) {
        existing.description = cell(row, "G");
        existing.descFrom = descFrom;
        existing.provenance = provenanceOf(row);
      }
      continue;
    }
    const node = {
      code: m[1],
      suffix: m[2],
      parent: null,
      declarable: false,
      description: cell(row, "G"),
      validFrom,
      validTo: end ? dayAfter(end) : null,
      provenance: provenanceOf(row),
      depth,
      descFrom,
    };
    byId.set(id, node);
    nodes.push(node);
  }
  const stack: (TaricGoodsCode & { depth: number })[] = [];
  const hasChildren = new Set<TaricGoodsCode>();
  for (const node of nodes) {
    while (stack.length > 0 && (stack.at(-1)?.depth ?? 0) >= node.depth) stack.pop();
    const parent = stack.at(-1);
    if (parent) {
      hasChildren.add(parent);
      // An intermediate line (suffix other than 80) shares its code with a real node: it is not a
      // goods code of its own, so a child points past it to that line's own parent.
      node.parent = parent.suffix === "80" ? parent.code : parent.parent;
    }
    stack.push(node);
  }
  return nodes.map((n) => ({
    code: n.code,
    suffix: n.suffix,
    parent: n.parent,
    declarable: n.suffix === "80" && !hasChildren.has(n),
    description: n.description,
    validFrom: n.validFrom,
    validTo: n.validTo,
    provenance: n.provenance,
  }));

  function provenanceOf(row: XlsxRow): Provenance {
    return {
      artifact: ctx.artifact,
      locator: locatorOf(ctx, row.row, NOMENCLATURE_COLS),
      extractedText: rowText(row, NOMENCLATURE_COLS),
      field: null,
      legalBasis: null,
      inForce: { versionId: ctx.versionId, applicableFrom: ctx.applicableFrom },
      parser: ctx.parser ?? PARSER,
    };
  }
}
