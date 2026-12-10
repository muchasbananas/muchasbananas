/**
 * Customs duty on one line from the destination's duty data (duty/): the national code, the base
 * (MFN) measure, a preferential measure where the origin, the shipping route and the proof of
 * origin allow it, and where the destination's rule data lists them, the Chapter 99 duties on the
 * origin. Every duty is a duty expression, evaluated exactly (duty/evaluate.ts) and rounded once
 * per line (duty/rounding.ts). Each trace step links the tariff claims the applied measure carries;
 * a step stays "unverified" unless every value it uses is bound by a fact claim.
 */

import { tradeDefenceFor } from "./duty/d1.js";
import {
  adValoremPct,
  type DutyInputs,
  evaluateDuty,
  QUANTITY_FIELDS,
  type QuantityField,
  roundDuty,
} from "./duty/evaluate.js";
import type { DutyExpr, Measure } from "./duty/model.js";
import {
  add,
  fromDecimal,
  max,
  type Rational,
  toDecimalString,
  toNumber,
} from "./duty/rational.js";
import { DUTY_ROUNDING } from "./duty/rounding.js";
import { codesUnder, coversOrigin, dutySetOf, measuresBelow, measuresFor } from "./duty/select.js";
import { tariffClaimLinks } from "./evidence-pack.js";
import { getActiveUsCh99Rules, type RulePack } from "./rulepack.js";
import {
  type Preference,
  type PreferenceContext,
  preferenceFor,
  type StatedProof,
} from "./rules/origin-preference.js";
import type {
  FtaRate,
  LinePreference,
  QuoteItemInput,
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
  /** The proof of preferential origin stated for this line (undefined: unknown). */
  originProof: StatedProof;
}

export interface TariffContext extends PreferenceContext {
  pack: RulePack;
  jurisdiction: TariffJurisdiction;
  /**
   * Whether the destination charges additional duties by origin from the Chapter 99 overlay
   * (an `origin_surcharges` rule in its calculation data).
   */
  originSurcharges: boolean;
}

/** The optional quantity inputs of a request line, as the duty evaluator reads them. */
export function quantityInputsOf(
  item: Pick<QuoteItemInput, QuantityField>,
): Partial<Pick<DutyInputs, QuantityField>> {
  const out: Partial<Pick<DutyInputs, QuantityField>> = {};
  for (const f of QUANTITY_FIELDS) if (item[f] !== undefined) out[f] = item[f];
  return out;
}

/** What the line's duty is evaluated on: its valuation base and optional quantities. */
export type LineDutyInputs = Omit<DutyInputs, "customsValueMinor"> & { customsValueMinor: number };

export interface TariffDuty {
  /** The ad valorem rate charged, when the duty is one; null otherwise. */
  ratePct: number | null;
  /**
   * The duty in minor units of the quote currency; null when unknown (an unknowns entry says
   * why). `min` < `max` when a missing input leaves it open within bounds.
   */
  amount: { min: number; max: number } | null;
  method: QuoteLineOutput["dutyMethod"];
  /**
   * The lower duty that applies if a preference whose conditions the quote cannot check is
   * granted (goods of a preferential origin shipped through a third country).
   */
  minAmount?: number;
  /** The preference the line's origin can claim, and whether it was applied. */
  preference?: LinePreference;
  trace: TraceStep[];
  unknowns: UnknownItem[];
}

/** The declarable codes an entry was verified for (the /tariffs view of an entry). */
export const nationalCodesOf = (entry: TariffEntry): string[] =>
  entry.nationalCodes?.map((c) => c.code) ?? (entry.nationalCode ? [entry.nationalCode] : []);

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

const measurePaths = (m: Measure) => [
  ...(m.claimPaths.duty ?? []),
  ...(m.claimPaths.validFrom ?? []),
];
const rulePaths = (id: string) =>
  ["ratePct", "stackMode", "origins", "hsPrefixes", "effectiveFrom"].map(
    (f) => `ch99.rules[id=${id}].${f}`,
  );

const proofNote = (pref: Exclude<Preference, { status: "none" }>) =>
  pref.fta.proofRequired ? ` Proof required: ${pref.fta.proofRequired}.` : "";

/** The open questions of the preference's rule that cover the line's goods. */
function openQuestionsFor(pref: Preference, hs6: string): string[] {
  if (pref.status === "none" || !pref.rule) return [];
  // Only where the preference is claimed or could be: not where the proof rules it out.
  if (!["applies", "proof_unknown", "indirect"].includes(pref.status)) return [];
  return pref.rule.openQuestions
    .filter((q) => q.tariffKeys.includes(pref.key) && q.hsPrefixes.some((p) => hs6.startsWith(p)))
    .map((q) => q.question);
}

const PREFERENCE_OUTCOME: Record<
  Exclude<Preference, { status: "none" }>["status"],
  Pick<LinePreference, "status" | "reason">
> = {
  applies: { status: "applied", reason: "proof_stated" },
  proof_unknown: { status: "unknown", reason: "proof_unknown" },
  indirect: { status: "unknown", reason: "indirect_shipment" },
  no_proof: { status: "not_applied", reason: "no_proof" },
  supplier_declaration_only: { status: "not_applied", reason: "supplier_declaration_only" },
  proof_not_accepted: { status: "not_applied", reason: "proof_not_accepted" },
};

/** The line output's account of a preference: outcome, the proof it needs, open questions. */
function linePreference(
  pref: Exclude<Preference, { status: "none" }>,
  stated: StatedProof,
  questions: string[],
  hs6: string,
): LinePreference {
  const rule = pref.rule;
  const proof = rule?.proof;
  return {
    ...PREFERENCE_OUTCOME[pref.status],
    program: pref.fta.program,
    origin: pref.key,
    ratePct: pref.fta.ratePct,
    proofStated: stated ?? null,
    ...(pref.fta.proofRequired && { proofRequired: pref.fta.proofRequired }),
    ...(rule &&
      proof && {
        proof: {
          ruleId: rule.id,
          agreement: rule.agreement,
          accepted: proof.accepted,
          declarationText: proof.declarationText.replaceAll("{origin}", pref.originIndication),
          conditions: proof.conditions.flatMap((c) =>
            typeof c === "string"
              ? [c]
              : c.hsPrefixes.some((p) => hs6.startsWith(p))
                ? [c.text]
                : [],
          ),
          ...(proof.retrospective && { retrospective: proof.retrospective }),
          citation: rule.citation,
          sourceUrl: rule.sourceUrl,
        },
      }),
    ...(questions.length > 0 && { openQuestions: questions }),
    // The rule data's statements have no claim-level evidence yet.
    verification: "unverified",
  };
}

/** Inclusive last day of a measure with an exclusive end. */
function lastDay(validTo: string | null): string | null {
  if (validTo === null) return null;
  const d = new Date(`${validTo}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const pctText = (r: Rational) => toDecimalString(r) ?? String(toNumber(r));

/** Section 122 surcharge: from 24 February 2026 for 150 days (to 23 July 2026). */
const IEEPA_END = "2026-02-20";
/** USTR's note 52 notice: goods in transit before 24 July 2026 and entered before 28 July 2026. */
const NOTE52_TRANSIT_END = "2026-07-27";

/**
 * The preferential measures as the origin-preference rule reads them: one rate per origin key.
 * Null when a measure is not ad valorem (its rate cannot be compared without evaluating it).
 */
function preferenceView(
  base: Measure,
  prefs: Measure[],
): { view: Pick<TariffEntry, "mfnRatePct" | "ftaRates">; byKey: Map<string, Measure> } | null {
  const basePct = adValoremPct(base.duty);
  if (basePct === null)
    return prefs.length === 0 ? { view: { mfnRatePct: 0, ftaRates: {} }, byKey: new Map() } : null;
  const ftaRates: Record<string, FtaRate> = {};
  const byKey = new Map<string, Measure>();
  for (const m of prefs) {
    const pct = adValoremPct(m.duty);
    const key = m.geo.include[0];
    if (pct === null || !key || !m.preference) return null;
    byKey.set(key, m);
    ftaRates[key] = {
      ratePct: toNumber(pct),
      program: m.preference.agreement,
      ...(m.preference.proofRequired !== null && { proofRequired: m.preference.proofRequired }),
      ...(m.preference.shippedFrom !== null && { shippedFrom: m.preference.shippedFrom }),
      ...(m.validFrom > base.validFrom && { effectiveFrom: m.validFrom }),
    };
  }
  return { view: { mfnRatePct: toNumber(basePct), ftaRates }, byKey };
}

/**
 * Duty on a line under `hs6` (and, when known, its declarable `code`) in the destination tariff.
 * Pure: the caller adds `trace` and `unknowns` to the response.
 */
export function tariffDuty(
  line: TariffLine,
  hs6: string,
  code: string | null,
  inputs: LineDutyInputs,
  ctx: TariffContext,
): TariffDuty {
  const out: TariffDuty = {
    ratePct: null,
    amount: null,
    method: "unknown",
    trace: [],
    unknowns: [],
  };
  const set = dutySetOf(ctx.pack, ctx.jurisdiction);
  const measures = measuresFor(set, hs6, code, ctx.effectiveAt);
  const base = measures.find((m) => m.kind === "mfn");
  if (!base) {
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
    if (ctx.originSurcharges && line.originCountry) {
      out.unknowns.push(
        ...usChapter99(line, hs6, { op: "free" }, ctx).unknowns.filter(
          (u) => u.severity === "blocking",
        ),
      );
    }
    return out;
  }
  const defence = tradeDefenceFor(
    ctx.pack.tradeDefence?.[ctx.jurisdiction],
    hs6,
    code,
    line.originCountry ?? null,
    ctx.effectiveAt,
  );
  if (defence.length > 0) {
    const kinds = { anti_dumping: "anti-dumping duty", countervailing: "countervailing duty" };
    out.unknowns.push({
      ...warn("TRADE_DEFENCE_MEASURE", {
        jurisdiction: ctx.jurisdiction,
        measures: [
          ...new Set(
            defence.map((m) => `${kinds[m.kind]} (${m.legalAct ?? m.id}) on ${m.goodsCode}`),
          ),
        ].join("; "),
        origin: line.originCountry ?? "",
        codeText: code ?? `HS6 ${hs6}`,
      }),
      lineId: line.id,
      field: "originCountry",
    });
    return out;
  }
  const loaded = codesUnder(set, hs6, ctx.effectiveAt).map((g) => g.code);
  if (code && !loaded.includes(code)) {
    out.unknowns.push({
      ...warn("NATIONAL_CODE_NOT_LOADED", {
        nationalCode: code,
        jurisdiction: ctx.jurisdiction,
        hs6,
        loaded: loaded.join(", "),
      }),
      lineId: line.id,
      field: "nationalCode",
    });
    return out;
  }
  if (!code) {
    const below = measuresBelow(set, hs6, ctx.effectiveAt);
    if (below.length > 0) {
      out.unknowns.push({
        ...warn("INPUT_REQUIRED:national_code", {
          line: line.id,
          jurisdiction: ctx.jurisdiction,
          hs6,
          codes: [...new Set(below.map((m) => m.goodsCode))].join(", "),
        }),
        lineId: line.id,
        field: "nationalCode",
      });
      return out;
    }
  }
  const codeText = code ?? `HS6 ${hs6}`;
  const party = line.originCountry ? ctx.partyOf(line.originCountry) : null;
  const prefs = measures.filter(
    (m) => m.kind === "preferential" && coversOrigin(m, line.originCountry, party),
  );
  const view = preferenceView(base, prefs);
  if (!view) {
    out.unknowns.push({
      ...warn("DUTY_NOT_EVALUATED", {
        line: line.id,
        jurisdiction: ctx.jurisdiction,
        codeText,
        reason:
          "A preferential measure for this origin is not ad valorem, and choosing between it and the base duty is not yet supported.",
      }),
      lineId: line.id,
      field: "originCountry",
    });
    return out;
  }

  let applied = base;
  out.method = "mfn";
  const pref = preferenceFor(view.view, line, ctx);
  const prefMeasure = pref.status === "none" ? undefined : view.byKey.get(pref.key);
  if (pref.status === "applies" && prefMeasure) {
    applied = prefMeasure;
    out.method = "fta";
    out.trace.push(
      withClaims(
        {
          step: "tariff_fta",
          sourceUrl: prefMeasure.sourceUrl,
          lineId: line.id,
          description: `Applied ${pref.fta.program} preferential duty rate ${pref.fta.ratePct}% for origin ${line.originCountry}${pref.fta.shippedFrom ? ` shipped from ${pref.fta.shippedFrom}` : ""} on ${codeText}${pref.fta.proofRequired ? `. Proof of origin required: ${pref.fta.proofRequired}` : ""}.`,
          effectiveFrom: prefMeasure.validFrom,
          effectiveTo: lastDay(prefMeasure.validTo),
        },
        ctx,
        hs6,
        measurePaths(prefMeasure),
      ),
    );
  } else {
    out.trace.push(
      withClaims(
        {
          step: "tariff_mfn",
          sourceUrl: base.sourceUrl,
          lineId: line.id,
          description: `Applied ${ctx.jurisdiction} MFN duty ${describe(base.duty)} on ${codeText}.`,
          effectiveFrom: base.validFrom,
          effectiveTo: lastDay(base.validTo),
        },
        ctx,
        hs6,
        measurePaths(base),
      ),
    );
    const params = {
      origin: line.originCountry ?? "",
      program: pref.status === "none" ? "" : pref.fta.program,
      ratePct: pref.status === "none" ? 0 : pref.fta.ratePct,
      mfnRatePct: view.view.mfnRatePct,
      codeText,
    };
    if (pref.status === "no_proof") {
      out.unknowns.push({
        ...warn("PREFERENCE_NOT_CLAIMED", { ...params, proofNote: proofNote(pref) }),
        lineId: line.id,
        field: "preferentialOriginProof",
      });
    }
    if (pref.status === "supplier_declaration_only") {
      const note = pref.rule?.proof?.supplierDeclarationOnly;
      out.unknowns.push({
        ...warn("PREFERENCE_SUPPLIER_PROOF_ONLY", {
          ...params,
          note: note ? ` ${note}` : proofNote(pref),
        }),
        lineId: line.id,
        field: "originProof",
      });
    }
    if (pref.status === "proof_not_accepted") {
      out.unknowns.push({
        ...warn("PREFERENCE_PROOF_NOT_ACCEPTED", {
          ...params,
          proof: String(line.originProof),
          accepted: (pref.rule?.proof?.accepted ?? []).join(", "),
        }),
        lineId: line.id,
        field: "originProof",
      });
    }
    if (pref.status === "proof_unknown") {
      out.unknowns.push({
        ...warn("PREFERENCE_PROOF_UNKNOWN", { ...params, proofNote: proofNote(pref) }),
        lineId: line.id,
        field: "preferentialOriginProof",
      });
    }
    if (pref.status === "indirect") {
      const indirectParams = { ...params, shippedFrom: ctx.shippedFrom };
      out.unknowns.push({
        ...(pref.rule?.indirect
          ? warn("PREFERENCE_INDIRECT_SHIPMENT:conditions", {
              ...indirectParams,
              note: pref.rule.indirect.note,
            })
          : warn("PREFERENCE_INDIRECT_SHIPMENT", indirectParams)),
        lineId: line.id,
        field: "originCountry",
      });
    }
  }
  const questions = openQuestionsFor(pref, hs6);
  for (const question of questions) {
    if (pref.status === "none") break;
    out.unknowns.push({
      ...warn("ORIGIN_RULE_OPEN_QUESTION", {
        program: pref.fta.program,
        line: line.id,
        codeText,
        origin: pref.originIndication,
        question,
      }),
      lineId: line.id,
      field: "originCountry",
    });
  }
  if (pref.status !== "none")
    out.preference = linePreference(pref, line.originProof, questions, hs6);

  let expr = applied.duty;
  // A preference the quote cannot confirm (indirect shipment, proof not stated) bounds the range.
  let minExpr =
    (pref.status === "indirect" || pref.status === "proof_unknown") && prefMeasure
      ? prefMeasure.duty
      : undefined;
  if (ctx.originSurcharges) {
    const ch99 = usChapter99(line, hs6, expr, ctx);
    out.trace.push(...ch99.trace);
    out.unknowns.push(...ch99.unknowns);
    if (ch99.expr === null) {
      out.method = "unknown";
      return out;
    }
    if (ch99.applied) out.method = "ch99_stacked";
    expr = ch99.expr;
    if (minExpr) minExpr = usChapter99(line, hs6, minExpr, ctx).expr ?? minExpr;
  }

  const evaluated = evaluate(expr, inputs);
  const rounded = roundDuty(evaluated, DUTY_ROUNDING[ctx.jurisdiction]);
  const fields = evaluated.missing.join(", ");
  if (evaluated.unparsed.length > 0 || evaluated.missingFx.length > 0) {
    out.unknowns.push({
      ...warn("DUTY_NOT_EVALUATED", {
        line: line.id,
        jurisdiction: ctx.jurisdiction,
        codeText,
        reason:
          evaluated.unparsed.length > 0
            ? `The source's duty text is not yet parsed: "${evaluated.unparsed.join('"; "')}".`
            : `The FX table has no rate for ${evaluated.missingFx.join(", ")}.`,
      }),
      lineId: line.id,
    });
    out.method = "unknown";
    return out;
  }
  if (rounded.max === null) {
    out.unknowns.push({
      ...warn("INPUT_REQUIRED:unknown", {
        line: line.id,
        jurisdiction: ctx.jurisdiction,
        codeText,
        fields,
      }),
      lineId: line.id,
      field: evaluated.missing[0] ?? "items",
    });
    out.method = "unknown";
    return out;
  }
  if (evaluated.missing.length > 0 && rounded.min !== rounded.max) {
    out.unknowns.push({
      ...warn("INPUT_REQUIRED:range", {
        line: line.id,
        jurisdiction: ctx.jurisdiction,
        codeText,
        fields,
        min: rounded.min,
        max: rounded.max,
        currency: inputs.currency,
      }),
      lineId: line.id,
      field: evaluated.missing[0] ?? "items",
    });
  }
  out.amount = { min: rounded.min, max: rounded.max };
  const pct = adValoremPct(expr);
  out.ratePct = pct === null ? null : toNumber(pct);
  if (minExpr) {
    const low = roundDuty(evaluate(minExpr, inputs), DUTY_ROUNDING[ctx.jurisdiction]);
    out.minAmount = low.min;
  }
  return out;
}

function evaluate(expr: DutyExpr, inputs: LineDutyInputs) {
  return evaluateDuty(expr, { ...inputs, customsValueMinor: BigInt(inputs.customsValueMinor) });
}

/** A duty expression in words, for the trace ("rate 2.9%" for ad valorem, as before). */
function describe(expr: DutyExpr): string {
  const pct = adValoremPct(expr);
  if (pct !== null) return `rate ${pctText(pct)}%`;
  return describeExpr(expr);
}

function describeExpr(expr: DutyExpr): string {
  switch (expr.op) {
    case "free":
      return "free";
    case "adValorem":
      return `${expr.pct}%`;
    case "specific":
      return `${expr.amount} ${expr.currency} per ${expr.perQuantity === "1" ? "" : `${expr.perQuantity} `}${expr.per.unit}${expr.per.qualifier === "none" ? "" : ` ${expr.per.qualifier}`}`;
    case "sum":
      return expr.terms.map(describeExpr).join(" + ");
    case "max":
      return `the greater of ${expr.terms.map(describeExpr).join(" and ")}`;
    case "min":
      return `the lesser of ${expr.terms.map(describeExpr).join(" and ")}`;
    case "clamp":
      return `${describeExpr(expr.expr)}${expr.min ? `, at least ${describeExpr(expr.min)}` : ""}${expr.max ? `, at most ${describeExpr(expr.max)}` : ""}`;
    case "unparsed":
      return `"${expr.raw}" (not parsed)`;
  }
}

/**
 * Chapter 99 duties on top of (or, all-in, instead of) the column 1 duty `base`. Returns the
 * combined expression: `max(base, rate)` for all-in rules, `base + rate` for additive ones.
 */
function usChapter99(
  line: TariffLine,
  hs6: string,
  base: DutyExpr,
  ctx: TariffContext,
): { expr: DutyExpr | null; applied: boolean; trace: TraceStep[]; unknowns: UnknownItem[] } {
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
    return { expr: null, applied: false, trace, unknowns };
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
    return { expr: null, applied: false, trace, unknowns };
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
      return { expr: base, applied: false, trace, unknowns };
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
    return { expr: null, applied: false, trace, unknowns };
  }
  let expr = base;
  for (const r of [...rules].sort((a, b) =>
    a.stackMode === "all_in" ? -1 : b.stackMode === "all_in" ? 1 : 0,
  )) {
    const rate = fromDecimal(r.ratePct);
    const before = adValoremPct(expr);
    const term: DutyExpr = { op: "adValorem", pct: pctText(rate) };
    if (before !== null) {
      const next = r.stackMode === "all_in" ? max(before, rate) : add(before, rate);
      expr = { op: "adValorem", pct: pctText(next) };
    } else {
      expr = { op: r.stackMode === "all_in" ? "max" : "sum", terms: [expr, term] };
    }
    const beforeText = before === null ? describeExpr(base) : `${toNumber(before)}%`;
    const below = before !== null && toNumber(before) < r.ratePct;
    trace.push(
      withClaims(
        {
          step: r.stackMode === "all_in" ? "us_ch99_all_in" : "us_ch99_add",
          lineId: line.id,
          ruleId: r.id,
          sourceUrl: r.sourceUrl,
          description:
            r.stackMode === "all_in"
              ? before === null
                ? `${r.title} (${r.heading}): the total is the greater of column 1 ${beforeText} and ${r.ratePct}%.`
                : `${r.title} (${r.heading}): column 1 ${beforeText} is ${below ? `below ${r.ratePct}%, so the total is ${r.ratePct}%` : `${r.ratePct}% or more, so no additional duty applies`}.`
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
  return { expr, applied: true, trace, unknowns };
}
