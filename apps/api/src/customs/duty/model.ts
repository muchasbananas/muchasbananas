/**
 * The duty data model (docs/duty-matrix-design.md §2): goods codes and measures with in-force
 * dates, duty as an expression tree, and provenance into the raw archive.
 *
 * Time: every row carries `validFrom` (first day in force) and `validTo` (first day no longer in
 * force, exclusive; null = open). There is no "known at" dimension (decided 2026-12-05, issue #24).
 */
import { z } from "zod";
import { TariffJurisdictionSchema } from "../schemas.js";

/** An exact decimal, as text. Parsed to a rational by the evaluator, never to a float. */
export const DecimalSchema = z.string().regex(/^-?\d+(\.\d+)?$/, "an exact decimal string");
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const Currency = z.string().regex(/^[A-Z]{3}$/);

// ---------- quantities ----------

export const UnitSchema = z.object({
  measure: z.enum(["mass", "volume", "alcohol_volume", "count"]),
  /** kg | 100kg | t | g (mass); l | hl (volume, alcohol_volume); item | pair | dozen | 1000items (count). */
  unit: z.enum(["g", "kg", "100kg", "t", "l", "hl", "item", "pair", "dozen", "1000items"]),
  qualifier: z.enum(["net", "gross", "none"]).default("none"),
});
export type Unit = z.infer<typeof UnitSchema>;

// ---------- duty expression ----------

export type DutyExpr =
  | { op: "free" }
  | { op: "adValorem"; pct: string }
  | { op: "specific"; amount: string; currency: string; per: Unit; perQuantity: string }
  | { op: "sum"; terms: DutyExpr[] }
  | { op: "max"; terms: DutyExpr[] }
  | { op: "min"; terms: DutyExpr[] }
  | { op: "clamp"; expr: DutyExpr; min?: DutyExpr; max?: DutyExpr }
  | { op: "unparsed"; raw: string };

export const DutyExprSchema: z.ZodType<DutyExpr> = z.lazy(() =>
  z.discriminatedUnion("op", [
    z.object({ op: z.literal("free") }),
    z.object({ op: z.literal("adValorem"), pct: DecimalSchema }),
    z.object({
      op: z.literal("specific"),
      amount: DecimalSchema,
      currency: Currency,
      per: UnitSchema,
      /** "1.7 EUR per 100 kg net": amount "1.7", per {mass, 100kg, net}, perQuantity "1". */
      perQuantity: DecimalSchema,
    }),
    z.object({ op: z.literal("sum"), terms: z.array(DutyExprSchema).min(1) }),
    z.object({ op: z.literal("max"), terms: z.array(DutyExprSchema).min(1) }),
    z.object({ op: z.literal("min"), terms: z.array(DutyExprSchema).min(1) }),
    z.object({
      op: z.literal("clamp"),
      expr: DutyExprSchema,
      min: DutyExprSchema.optional(),
      max: DutyExprSchema.optional(),
    }),
    z.object({ op: z.literal("unparsed"), raw: z.string() }),
  ]),
) as z.ZodType<DutyExpr>;

// ---------- provenance ----------

/** One fetched source response, stored unmodified in the raw archive at `raw/<sha256>`. */
export const RawArtifactSchema = z.object({
  sha256: Sha256,
  sourceId: z.string().min(1),
  requestUrl: z.string().url(),
  retrievedAt: z.string().datetime(),
  httpStatus: z.number().int(),
  contentType: z.string(),
  bytes: z.number().int().nonnegative(),
  /** "2026HTSRev23", "TARIC 2026-12-01", "2026_12_03". */
  sourceVersion: z.string().nullable(),
});
export type RawArtifact = z.infer<typeof RawArtifactSchema>;

/** Where in an archived artifact a value was read. Each kind has a verifier (archive.ts). */
export const LocatorSchema = z.discriminatedUnion("kind", [
  /** RFC 6901 pointer into a JSON document. */
  z.object({ kind: z.literal("jsonPointer"), pointer: z.string() }),
  /** 1-based inclusive line range of a text artifact (CSV, TSV, text extracted from a PDF). */
  z.object({
    kind: z.literal("textLines"),
    from: z.number().int().positive(),
    to: z.number().int().positive(),
  }),
  /**
   * One worksheet row of an XLSX artifact, or of an XLSX inside a ZIP artifact (`entry`): the
   * text of `cols` in that row, joined by " | " (xlsx.ts `rowText`).
   */
  z.object({
    kind: z.literal("xlsx"),
    entry: z.string().min(1).optional(),
    sheet: z.string().min(1).default("xl/worksheets/sheet1.xml"),
    row: z.number().int().positive(),
    cols: z.array(z.string().regex(/^[A-Z]+$/)).min(1),
  }),
  /** One cell of a delimited text artifact: 1-based row, 0-based column. */
  z.object({
    kind: z.literal("csvCell"),
    delimiter: z.string().length(1).default(","),
    row: z.number().int().positive(),
    col: z.number().int().nonnegative(),
  }),
]);
export type Locator = z.infer<typeof LocatorSchema>;

export const LegalActRefSchema = z.object({
  id: z.string().min(1),
  url: z.string().url(),
  pinpoint: z.string().min(1),
  versionInForce: z.string().nullable(),
});

export const ProvenanceSchema = z.object({
  artifact: Sha256,
  locator: LocatorSchema,
  /** The text at the locator, verbatim: the quote. */
  extractedText: z.string().min(1),
  /** Which field this evidences ("duty", "validFrom"); null = the whole row. */
  field: z.string().nullable(),
  legalBasis: LegalActRefSchema.nullable(),
  inForce: z.object({ versionId: z.string().min(1), applicableFrom: IsoDate }),
  /** "ingest/<source>@<git sha>". */
  parser: z.string().min(1),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

// ---------- geography and preference ----------

export const GeoRefSchema = z.object({
  /** ISO2 countries, or a party key such as "EU" (any member state), or "*" (erga omnes). */
  include: z.array(z.string().min(1)).min(1),
  exclude: z.array(z.string().min(1)).default([]),
});

export const PreferenceSchema = z.object({
  /** The arrangement, as the source names it ("EU-Japan EPA"). */
  agreement: z.string().min(1),
  /** The proof of origin required, in words; null when the source names none. */
  proofRequired: z.string().nullable(),
  /** Only for goods shipped from this country (EU SWITZ 1007 re-imports). */
  shippedFrom: z.string().length(2).nullable(),
});

// ---------- measure and goods code ----------

export const MeasureKindSchema = z.enum([
  "mfn",
  "non_mfn_base",
  "preferential",
  "anti_dumping",
  "countervailing",
  "safeguard",
  "additional",
  /** Autonomous suspension replacing mfn (EU 112, 117, 119; preferential 141). */
  "mfn_suspension",
  /** Non-preferential tariff quota (EU 122, 123). */
  "mfn_quota",
  /** Preferential tariff quota (EU 143, 146, 147). */
  "preferential_quota",
  /** A rate that needs an end-use authorisation (EU 105, 115, 145). */
  "end_use",
  /** EU low-value consignment duty, EUR 3 per item (EU 107). */
  "low_value_flat",
  /** EU Union handling fee, EUR 2 per item (EU 800); not a duty. */
  "handling_fee",
]);
export type MeasureKind = z.infer<typeof MeasureKindSchema>;

export const MeasureSchema = z
  .object({
    id: z.string().min(1),
    jurisdiction: TariffJurisdictionSchema,
    /** The national code (or HS6) the source attaches the measure to. */
    goodsCode: z.string().min(1),
    /** Applies to every goods code below `goodsCode` in the tree. */
    appliesToDescendants: z.boolean(),
    kind: MeasureKindSchema,
    geo: GeoRefSchema,
    preference: PreferenceSchema.nullable(),
    duty: DutyExprSchema,
    validFrom: IsoDate,
    /** Exclusive. */
    validTo: IsoDate.nullable(),
    /** Archived-source provenance (bulk ingest). Hand-verified rows use `claimPaths` instead. */
    provenance: z.array(ProvenanceSchema).default([]),
    /**
     * For rows migrated from rules/tariffs: per evidenced field, the paths in that file the
     * tariff claims (rules/evidence/tariffs) bind. The trace links those claims.
     */
    claimPaths: z.record(z.string(), z.array(z.string())).default({}),
    sourceUrl: z.string().url(),
  })
  .refine((m) => m.validTo === null || m.validFrom < m.validTo, {
    message: "validTo is exclusive and must be after validFrom",
  })
  .refine((m) => (m.kind === "preferential") === (m.preference !== null), {
    message: "preference is set for, and only for, preferential measures",
  });
export type Measure = z.infer<typeof MeasureSchema>;

export const GoodsCodeSchema = z
  .object({
    jurisdiction: TariffJurisdictionSchema,
    /** As the source writes it; 10-digit codes for EU, GB and US. */
    code: z.string().min(1),
    hs6: z.string().regex(/^\d{6}$/),
    parent: z.string().nullable(),
    declarable: z.boolean(),
    description: z.string().min(1),
    validFrom: IsoDate,
    /** Exclusive. */
    validTo: IsoDate.nullable(),
  })
  .refine((g) => g.validTo === null || g.validFrom < g.validTo, {
    message: "validTo is exclusive and must be after validFrom",
  });
export type GoodsCode = z.infer<typeof GoodsCodeSchema>;

/** The duty data of one jurisdiction. */
export interface DutySet {
  jurisdiction: z.infer<typeof TariffJurisdictionSchema>;
  currency: string;
  goodsCodes: GoodsCode[];
  measures: Measure[];
}

/** Whether a row with exclusive `validTo` is in force on `date`. */
export const inForce = (row: { validFrom: string; validTo: string | null }, date: string) =>
  row.validFrom <= date && (row.validTo === null || date < row.validTo);

/** The day after an ISO date: converts an inclusive last day to an exclusive end. */
export function dayAfter(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
