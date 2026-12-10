/**
 * USITC HTS export (`exportList?format=JSON`, docs/duty-matrix-design.md §1.4) -> duty measures and
 * goods codes. Pure: no I/O.
 *
 * Each row has `htsno` ("9004.10.00.00", "9004.90.00", "9004", or "" for a text-only line),
 * `indent`, `description`, and the three rate columns: `general` (column 1 general, "mfn"),
 * `special` (column 1 special: "Free (A,AU,...)", one preferential measure per rate group, its
 * geography the special program indicators) and `other` (column 2, "non_mfn_base", for the
 * countries of General Note 3(b)). A rate applies to the row's code and the codes below it.
 *
 * The export names no revision and no dates. A measure is valid from the day its artifact was
 * retrieved (the day we know it was in force; design §2.1: no backfill), with no end.
 */
import type {
  DutyExpr,
  MeasureKind,
  Provenance,
  Unit,
} from "../../../api/src/customs/duty/model.js";
import type { TaricGoodsCode, TaricMeasure } from "../eu/taric.js";

export const HTS_CHAPTERS = ["61", "85", "90"] as const;
export const PARSER = "ingest/us-hts@1";

export interface HtsRow {
  htsno: string;
  indent: string;
  description: string;
  general?: string | null;
  special?: string | null;
  other?: string | null;
}

/** "9004.10.00.00" -> "9004100000". */
export const digits = (htsno: string) => htsno.replace(/\./g, "");
const inScope = (code: string) => HTS_CHAPTERS.some((c) => code.startsWith(c));

/** "3.9" cents -> "0.039" dollars, exactly. */
export function centsToDollars(cents: string): string {
  const [int = "0", frac = ""] = cents.split(".");
  const padded = int.padStart(3, "0");
  const dollars = `${padded.slice(0, -2)}.${padded.slice(-2)}${frac}`;
  return dollars.replace(/^0+(?=\d)/, "").replace(/\.?0+$/, "") || "0";
}

const NUM = String.raw`(\d+(?:\.\d+)?)`;
const UNITS: Record<string, Omit<Unit, "qualifier"> & { qualifier?: Unit["qualifier"] }> = {
  kg: { measure: "mass", unit: "kg", qualifier: "net" },
  t: { measure: "mass", unit: "t", qualifier: "net" },
  liter: { measure: "volume", unit: "l" },
  each: { measure: "count", unit: "item" },
  doz: { measure: "count", unit: "dozen" },
  pr: { measure: "count", unit: "pair" },
};

function term(text: string): DutyExpr | null {
  const t = text.trim();
  if (t === "Free") return { op: "free" };
  let m = new RegExp(`^${NUM}%$`).exec(t);
  if (m?.[1]) return { op: "adValorem", pct: m[1] };
  // "3.9¢/kg", "$1.104/kg", "5¢ each", "$2 each", "1.5¢/liter", "$4/t"
  m = new RegExp(`^(\\$)?${NUM}(¢)?(?:/(kg|t|liter|doz\\.?|pr\\.)| (each))$`).exec(t);
  if (m?.[2] && Boolean(m[1]) !== Boolean(m[3])) {
    const unitKey = (m[4] ?? m[5] ?? "").replace(/\.$/, "");
    const unit = UNITS[unitKey];
    if (!unit) return null;
    return {
      op: "specific",
      amount: m[3] ? centsToDollars(m[2]) : m[2],
      currency: "USD",
      per: { measure: unit.measure, unit: unit.unit, qualifier: unit.qualifier ?? "none" },
      perQuantity: "1",
    };
  }
  return null;
}

/** Parses an HTS rate text; anything not exactly representable is `unparsed`. */
export function parseHtsRate(raw: string): DutyExpr {
  const parts = raw
    .trim()
    .split(/\s*\+\s*/)
    .map(term);
  if (parts.length === 0 || parts.some((p) => p === null)) return { op: "unparsed", raw };
  const terms = parts as DutyExpr[];
  return terms.length === 1 ? (terms[0] as DutyExpr) : { op: "sum", terms };
}

/** "Free (A,AU,BH) 1% (KR)" -> [["Free", ["A","AU","BH"]], ["1%", ["KR"]]]; null if not that shape. */
export function specialGroups(text: string): [string, string[]][] | null {
  const groups: [string, string[]][] = [];
  const re = /\s*([^()]+?)\s*\(([^)]*)\)/gy;
  let m: RegExpExecArray | null = re.exec(text);
  let end = 0;
  while (m) {
    groups.push([
      m[1] ?? "",
      (m[2] ?? "")
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean),
    ]);
    end = re.lastIndex;
    m = re.exec(text);
  }
  return groups.length > 0 && text.slice(end).trim() === "" ? groups : null;
}

export interface HtsContext {
  artifact: string;
  /** The artifact's retrieval date: the measures are known in force from it. */
  retrievedOn: string;
}

function provenance(ctx: HtsContext, pointer: string, text: string): Provenance {
  return {
    artifact: ctx.artifact,
    locator: { kind: "jsonPointer", pointer },
    extractedText: text,
    field: null,
    legalBasis: null,
    inForce: { versionId: `USITC HTS export ${ctx.retrievedOn}`, applicableFrom: ctx.retrievedOn },
    parser: PARSER,
  };
}

function measure(
  ctx: HtsContext,
  i: number,
  code: string,
  column: "general" | "special" | "other",
  kind: MeasureKind,
  rateText: string,
  geo: string[],
  fullText: string,
  group = 0,
): TaricMeasure {
  const nativeKey = `${code}|${column}|${group}`;
  return {
    id: `US:HTS:${nativeKey}`,
    nativeKey,
    goodsCode: code,
    kind,
    nativeType: column,
    originCode: geo.join(","),
    geoInclude: geo,
    geoExclude: [],
    additionalCode: null,
    orderNumber: null,
    legalAct: "Harmonized Tariff Schedule of the United States (19 U.S.C. 1202)",
    duty: parseHtsRate(rateText),
    dutyText: rateText,
    preference:
      kind === "preferential"
        ? {
            agreement: `HTSUS column 1 special: ${geo.map((g) => g.replace("US:SPI:", "")).join(", ")}`,
            proofRequired: null,
            shippedFrom: null,
          }
        : null,
    validFrom: ctx.retrievedOn,
    validTo: null,
    provenance: provenance(ctx, `/${i}/${column}`, fullText),
  };
}

/** The rows of the export in scope -> goods codes and measures. */
export function parseHts(
  rows: HtsRow[],
  ctx: HtsContext,
): { goods: TaricGoodsCode[]; measures: TaricMeasure[] } {
  const goods: TaricGoodsCode[] = [];
  const measures: TaricMeasure[] = [];
  /** Open lines by indent: [indent, code or null for a text-only line]. */
  const stack: [number, string | null][] = [];
  rows.forEach((row, i) => {
    const code = digits(row.htsno ?? "");
    const indent = Number(row.indent ?? 0);
    while (stack.length > 0 && (stack.at(-1)?.[0] ?? 0) >= indent) stack.pop();
    const parent = [...stack].reverse().find(([, c]) => c !== null)?.[1] ?? null;
    stack.push([indent, code || null]);
    if (!code || !inScope(code)) return;
    goods.push({
      code,
      suffix: "80",
      parent,
      declarable: code.length === 10,
      description: row.description,
      validFrom: ctx.retrievedOn,
      validTo: null,
      provenance: provenance(ctx, `/${i}/description`, row.description),
    });
    const general = row.general?.trim() ?? "";
    if (general)
      measures.push(measure(ctx, i, code, "general", "mfn", general, ["*"], row.general ?? ""));
    const other = row.other?.trim() ?? "";
    if (other) {
      measures.push(
        measure(ctx, i, code, "other", "non_mfn_base", other, ["US:GN3b"], row.other ?? ""),
      );
    }
    const special = row.special?.trim() ?? "";
    if (special) {
      const groups = specialGroups(special);
      if (groups === null) {
        // Not "rate (programs)" groups: kept as one unparsed measure, never as a rate.
        measures.push({
          ...measure(
            ctx,
            i,
            code,
            "special",
            "preferential",
            special,
            ["US:SPI:?"],
            row.special ?? "",
          ),
          duty: { op: "unparsed", raw: special },
        });
      } else {
        groups.forEach(([rate, programs], g) => {
          measures.push(
            measure(
              ctx,
              i,
              code,
              "special",
              "preferential",
              rate,
              programs.map((p) => `US:SPI:${p}`),
              row.special ?? "",
              g,
            ),
          );
        });
      }
    }
  });
  return { goods, measures };
}
