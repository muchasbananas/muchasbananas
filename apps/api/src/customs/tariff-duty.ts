/**
 * Customs duty on one line from the destination's tariff: the national code, the MFN rate, a
 * preference where the origin, the shipping route and the proof of origin allow it, and for the US
 * the Chapter 99 duties on the origin. Each trace step links the tariff claims it relies on
 * (rules/evidence/tariffs/<JUR>.json); a step stays "unverified" unless every value it uses is
 * bound by a fact claim.
 */
import { tariffClaimLinks } from "./evidence-pack.js";
import { percentOf } from "./money.js";
import { getActiveUsCh99Rules, getTariffEntry, type RulePack } from "./rulepack.js";
import type {
  FtaRate,
  QuoteLineOutput,
  TariffEntry,
  TariffJurisdiction,
  TraceStep,
  UnknownItem,
} from "./schemas.js";
import { warn } from "./warnings.js";

export interface TariffLine {
  id: string;
  originCountry: string | null;
  /** Whether a proof of preferential origin will be presented for this line. */
  originProof: boolean;
}

export interface TariffContext {
  pack: RulePack;
  jurisdiction: TariffJurisdiction;
  effectiveAt: string;
  /** The country the goods are shipped from (request origin.country). */
  shippedFrom: string;
  /** Whether an ISO2 country is an EU member state (its tariff jurisdiction is EU). */
  isEuMember: (iso2: string) => boolean;
}

export interface TariffDuty {
  /** Null when the duty cannot be determined (an unknowns entry says why). */
  ratePct: number | null;
  method: QuoteLineOutput["dutyMethod"];
  /**
   * The lower rate that applies if a preference whose conditions the quote cannot check is
   * granted (goods of a preferential origin shipped through a third country).
   */
  minRatePct?: number;
  trace: TraceStep[];
  unknowns: UnknownItem[];
}

/** The declarable codes an entry was verified for. */
export const nationalCodesOf = (entry: TariffEntry): string[] =>
  entry.nationalCodes?.map((c) => c.code) ?? (entry.nationalCode ? [entry.nationalCode] : []);

type Preference =
  | { status: "none" }
  | { status: "applies" | "indirect" | "no_proof"; key: string; fta: FtaRate };

/**
 * The preference a line can claim. A rate keyed "EU" covers goods of any member state. A rate
 * with `shippedFrom` (SWITZ 1007) needs goods shipped from that country. Any other preference
 * is "indirect" when the goods are shipped from a third country: whether it still applies turns
 * on the agreement's non-alteration rule, which the quote cannot check.
 */
export function preferenceFor(
  entry: TariffEntry,
  line: TariffLine,
  ctx: TariffContext,
): Preference {
  const origin = line.originCountry;
  if (!origin) return { status: "none" };
  const originEu = ctx.isEuMember(origin);
  const candidates: [string, FtaRate | undefined][] = [
    [origin, entry.ftaRates[origin]],
    ...(originEu ? ([["EU", entry.ftaRates.EU]] as [string, FtaRate | undefined][]) : []),
  ];
  for (const [key, fta] of candidates) {
    if (!fta || fta.ratePct >= entry.mfnRatePct) continue;
    if (fta.effectiveFrom && ctx.effectiveAt < fta.effectiveFrom) continue;
    if (fta.shippedFrom && fta.shippedFrom !== ctx.shippedFrom) continue;
    if (!line.originProof) return { status: "no_proof", key, fta };
    const direct =
      fta.shippedFrom !== undefined ||
      ctx.shippedFrom === origin ||
      (originEu && ctx.isEuMember(ctx.shippedFrom));
    return { status: direct ? "applies" : "indirect", key, fta };
  }
  return { status: "none" };
}

/** Attaches the tariff claims behind `paths`; leaves the step unverified unless all are facts. */
function withClaims(step: TraceStep, ctx: TariffContext, hs6: string, paths: string[]): TraceStep {
  const { claims, complete } = tariffClaimLinks(ctx.jurisdiction, hs6, paths);
  const first = claims[0];
  return {
    ...step,
    ...(first && { sourceUrl: first.url, claims }),
    ...(!complete && { verification: "unverified" as const }),
  };
}

const entryPaths = (hs6: string) => [
  `tariff.entries.${hs6}.mfnRatePct`,
  `tariff.entries.${hs6}.effectiveFrom`,
];
const ftaPaths = (hs6: string, key: string, fta: FtaRate) =>
  (["ratePct", "proofRequired", "shippedFrom", "effectiveFrom"] as const)
    .filter((f) => fta[f] !== undefined)
    .map((f) => `tariff.entries.${hs6}.ftaRates.${key}.${f}`);
const rulePaths = (id: string) =>
  ["ratePct", "stackMode", "origins", "hsPrefixes", "effectiveFrom"].map(
    (f) => `ch99.rules[id=${id}].${f}`,
  );

/** Section 122 surcharge: from 24 February 2026 for 150 days (to 23 July 2026). */
const IEEPA_END = "2026-02-20";
/** USTR's note 52 notice: goods in transit before 24 July 2026 and entered before 28 July 2026. */
const NOTE52_TRANSIT_END = "2026-07-27";

/**
 * Duty on a line under `hs6` (and, when known, its declarable `code`) in the destination tariff.
 * Pure: the caller adds `trace` and `unknowns` to the response.
 */
export function tariffDuty(
  line: TariffLine,
  hs6: string,
  code: string | null,
  ctx: TariffContext,
): TariffDuty {
  const out: TariffDuty = { ratePct: null, method: "unknown", trace: [], unknowns: [] };
  const entry = getTariffEntry(ctx.pack, ctx.jurisdiction, hs6, ctx.effectiveAt);
  if (!entry) {
    out.unknowns.push({
      ...warn("MISSING_TARIFF_CELL", {
        hs6,
        jurisdiction: ctx.jurisdiction,
        date: ctx.effectiveAt,
      }),
      lineId: line.id,
      field: "hs6",
    });
    // Say also why the Chapter 99 duties of that date are unknown.
    if (ctx.jurisdiction === "US" && line.originCountry) {
      out.unknowns.push(
        ...usChapter99(line, hs6, 0, ctx).unknowns.filter((u) => u.severity === "blocking"),
      );
    }
    return out;
  }
  if (code && !nationalCodesOf(entry).includes(code)) {
    out.unknowns.push({
      ...warn("NATIONAL_CODE_NOT_LOADED", {
        nationalCode: code,
        jurisdiction: ctx.jurisdiction,
        hs6,
        loaded: nationalCodesOf(entry).join(", "),
      }),
      lineId: line.id,
      field: "nationalCode",
    });
    return out;
  }
  const codeText = code ?? `HS6 ${hs6}`;
  let rate = entry.mfnRatePct;
  out.method = "mfn";
  const pref = preferenceFor(entry, line, ctx);
  if (pref.status === "applies") {
    rate = pref.fta.ratePct;
    out.method = "fta";
    out.trace.push(
      withClaims(
        {
          step: "tariff_fta",
          sourceUrl: entry.sourceUrl,
          lineId: line.id,
          description: `Applied ${pref.fta.program} preferential duty rate ${pref.fta.ratePct}% for origin ${line.originCountry}${pref.fta.shippedFrom ? ` shipped from ${pref.fta.shippedFrom}` : ""} on ${codeText}${pref.fta.proofRequired ? `. Proof of origin required: ${pref.fta.proofRequired}` : ""}.`,
          effectiveFrom: pref.fta.effectiveFrom ?? entry.effectiveFrom,
          effectiveTo: entry.effectiveTo,
        },
        ctx,
        hs6,
        [...ftaPaths(hs6, pref.key, pref.fta), `tariff.entries.${hs6}.effectiveFrom`],
      ),
    );
  } else {
    out.trace.push(
      withClaims(
        {
          step: "tariff_mfn",
          sourceUrl: entry.sourceUrl,
          lineId: line.id,
          description: `Applied ${ctx.jurisdiction} MFN duty rate ${rate}% on ${codeText}.`,
          effectiveFrom: entry.effectiveFrom,
          effectiveTo: entry.effectiveTo,
        },
        ctx,
        hs6,
        entryPaths(hs6),
      ),
    );
    if (pref.status === "no_proof") {
      out.unknowns.push({
        ...warn("PREFERENCE_NOT_CLAIMED", {
          origin: line.originCountry ?? "",
          program: pref.fta.program,
          ratePct: pref.fta.ratePct,
          codeText,
          proofNote: pref.fta.proofRequired ? ` Proof required: ${pref.fta.proofRequired}.` : "",
        }),
        lineId: line.id,
        field: "preferentialOriginProof",
      });
    }
    if (pref.status === "indirect") {
      out.minRatePct = pref.fta.ratePct;
      out.unknowns.push({
        ...warn("PREFERENCE_INDIRECT_SHIPMENT", {
          origin: line.originCountry ?? "",
          shippedFrom: ctx.shippedFrom,
          program: pref.fta.program,
          ratePct: pref.fta.ratePct,
          mfnRatePct: entry.mfnRatePct,
        }),
        lineId: line.id,
        field: "originCountry",
      });
    }
  }

  if (ctx.jurisdiction === "US") {
    const ch99 = usChapter99(line, hs6, rate, ctx);
    out.trace.push(...ch99.trace);
    out.unknowns.push(...ch99.unknowns);
    if (ch99.ratePct === null) {
      out.method = "unknown";
      return out;
    }
    if (ch99.applied) out.method = "ch99_stacked";
    rate = ch99.ratePct;
    if (out.minRatePct !== undefined) {
      out.minRatePct = usChapter99(line, hs6, out.minRatePct, ctx).ratePct ?? out.minRatePct;
    }
  }
  out.ratePct = rate;
  return out;
}

/** Chapter 99 duties on top of (or, all-in, instead of) the column 1 rate `base`. */
function usChapter99(
  line: TariffLine,
  hs6: string,
  base: number,
  ctx: TariffContext,
): { ratePct: number | null; applied: boolean; trace: TraceStep[]; unknowns: UnknownItem[] } {
  const trace: TraceStep[] = [];
  const unknowns: UnknownItem[] = [];
  const overlay = ctx.pack.usCh99;
  const origin = line.originCountry;
  if (!origin) {
    unknowns.push({
      ...warn("US_CH99_ORIGIN_REQUIRED", {
        jurisdiction: ctx.jurisdiction,
        line: line.id,
      }),
      lineId: line.id,
      field: "originCountry",
    });
    return { ratePct: null, applied: false, trace, unknowns };
  }
  if (ctx.effectiveAt < overlay.modelledFrom) {
    unknowns.push({
      ...(ctx.effectiveAt < IEEPA_END
        ? warn("US_CH99_NOT_MODELLED:ieepa", {
            effectiveAt: ctx.effectiveAt,
            modelledFrom: overlay.modelledFrom,
          })
        : warn("US_CH99_NOT_MODELLED:sec122", {
            modelledFrom: overlay.modelledFrom,
          })),
      lineId: line.id,
      field: "asOf",
    });
    return { ratePct: null, applied: false, trace, unknowns };
  }
  const rules = getActiveUsCh99Rules(ctx.pack, origin, hs6, ctx.effectiveAt);
  if (rules.length === 0) {
    if (overlay.unlistedOrigins.includes(origin)) {
      trace.push(
        withClaims(
          {
            step: "us_ch99_none",
            sourceUrl: overlay.sourceUrl,
            lineId: line.id,
            description: `Origin ${origin} is not among the economies of HTSUS ch 99 subch III US note 52 (headings 9903.05.20–9903.05.84); no note 52 duty applies.`,
          },
          ctx,
          hs6,
          ["ch99.unlistedOrigins", "ch99.modelledFrom"],
        ),
      );
      return { ratePct: base, applied: false, trace, unknowns };
    }
    unknowns.push({
      ...warn("US_CH99_ORIGIN_NOT_MODELLED", {
        origin,
        hs6,
        jurisdiction: ctx.jurisdiction,
      }),
      lineId: line.id,
      field: "originCountry",
    });
    return { ratePct: null, applied: false, trace, unknowns };
  }
  let rate = base;
  for (const r of [...rules].sort((a, b) =>
    a.stackMode === "all_in" ? -1 : b.stackMode === "all_in" ? 1 : 0,
  )) {
    const before = rate;
    rate =
      r.stackMode === "all_in" ? Math.max(rate, r.ratePct) : Number((rate + r.ratePct).toFixed(4));
    trace.push(
      withClaims(
        {
          step: r.stackMode === "all_in" ? "us_ch99_all_in" : "us_ch99_add",
          lineId: line.id,
          ruleId: r.id,
          sourceUrl: r.sourceUrl,
          description:
            r.stackMode === "all_in"
              ? `${r.title} (${r.heading}): column 1 ${before}% is ${before < r.ratePct ? `below ${r.ratePct}%, so the total is ${r.ratePct}%` : `${r.ratePct}% or more, so no additional duty applies`}.`
              : `${r.title} (${r.heading}): +${r.ratePct}%.`,
          citation: r.citation,
          effectiveFrom: r.effectiveFrom,
          effectiveTo: r.effectiveTo,
        },
        ctx,
        hs6,
        rulePaths(r.id),
      ),
    );
  }
  if (ctx.effectiveAt <= NOTE52_TRANSIT_END) {
    unknowns.push({
      ...warn("US_CH99_IN_TRANSIT_EXCEPTION", { citation: "91 FR 47318" }),
      lineId: line.id,
      field: "asOf",
    });
  }
  return { ratePct: rate, applied: true, trace, unknowns };
}

/** Duty on `base` at `ratePct`. */
export const dutyAmount = (base: number, ratePct: number) => percentOf(base, ratePct);
