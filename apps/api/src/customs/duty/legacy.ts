/**
 * Migration of the hand-verified tariff files (rules/tariffs/<jur>.json) into the duty model.
 *
 * The files stay the authored source of these entries: the tariff claims in
 * rules/evidence/tariffs bind their paths, and the tariff pages render them. This compiler turns
 * each entry into goods codes and measures, deterministically, so the engine reads one model for
 * hand-verified and (from phase 1) ingested data. Each measure keeps the claim paths of the values
 * it carries, so the trace links the same claims as before.
 *
 * Mapping:
 * - every code under the entry (nationalCodes, or the legacy single nationalCode) → a declarable
 *   GoodsCode in force over the entry's dates;
 * - mfnRatePct → one "mfn" measure on the HS6 (applies to the codes below it), erga omnes;
 * - each ftaRates[key] → one "preferential" measure for origin `key` (an ISO2 or a party key such
 *   as "EU"), from its own effectiveFrom when it has one.
 * - effectiveTo (inclusive last day) → validTo = the next day (exclusive).
 * - lowValuePolicy → a "low_value_flat" measure, handlingFeePolicy → a "handling_fee" measure,
 *   both per item on every code (goodsCode "*"). Their conditions (value ceiling, buyer types)
 *   stay in the policies, which the engine applies.
 */
import type { TariffFile } from "../schemas.js";
import { type DutyExpr, type DutySet, dayAfter, type GoodsCode, type Measure } from "./model.js";

const pctExpr = (pct: number): DutyExpr =>
  pct === 0 ? { op: "adValorem", pct: "0" } : { op: "adValorem", pct: decimalText(pct) };

function decimalText(n: number): string {
  const text = String(n);
  if (!/^-?\d+(\.\d+)?$/.test(text)) throw new RangeError(`Rate ${text} is not a plain decimal`);
  return text;
}

/** The goods code of a measure on every code of the tariff. */
export const EVERY_CODE = "*";

/** 300 (minor units, 2 decimals) -> "3". */
function minorToDecimal(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const text = String(Math.abs(minor)).padStart(3, "0");
  return `${sign}${text.slice(0, -2)}.${text.slice(-2)}`.replace(/\.?0+$/, "");
}

export function compileTariffFile(file: TariffFile): DutySet {
  const jur = file.jurisdiction;
  const goodsCodes: GoodsCode[] = [];
  const measures: Measure[] = [];
  for (const [hs6, entry] of Object.entries(file.entries)) {
    const validTo = entry.effectiveTo === null ? null : dayAfter(entry.effectiveTo);
    const codes =
      entry.nationalCodes ??
      (entry.nationalCode ? [{ code: entry.nationalCode, description: entry.description }] : []);
    for (const c of codes) {
      goodsCodes.push({
        jurisdiction: jur,
        code: c.code,
        hs6,
        parent: hs6,
        declarable: true,
        description: c.description,
        validFrom: entry.effectiveFrom,
        validTo,
      });
    }
    const base = `tariff.entries.${hs6}`;
    measures.push({
      id: `${jur}:${hs6}:mfn`,
      jurisdiction: jur,
      goodsCode: hs6,
      appliesToDescendants: true,
      kind: "mfn",
      geo: { include: ["*"], exclude: [] },
      preference: null,
      duty: pctExpr(entry.mfnRatePct),
      validFrom: entry.effectiveFrom,
      validTo,
      provenance: [],
      claimPaths: {
        duty: [`${base}.mfnRatePct`],
        validFrom: [`${base}.effectiveFrom`],
      },
      sourceUrl: entry.sourceUrl,
    });
    for (const [key, fta] of Object.entries(entry.ftaRates)) {
      const fields = (["ratePct", "proofRequired", "shippedFrom", "effectiveFrom"] as const).filter(
        (f) => fta[f] !== undefined,
      );
      measures.push({
        id: `${jur}:${hs6}:pref:${key}`,
        jurisdiction: jur,
        goodsCode: hs6,
        appliesToDescendants: true,
        kind: "preferential",
        geo: { include: [key], exclude: [] },
        preference: {
          agreement: fta.program,
          proofRequired: fta.proofRequired ?? null,
          shippedFrom: fta.shippedFrom ?? null,
        },
        duty: pctExpr(fta.ratePct),
        // A preference starting before the entry is bounded by the entry's own dates.
        validFrom:
          fta.effectiveFrom && fta.effectiveFrom > entry.effectiveFrom
            ? fta.effectiveFrom
            : entry.effectiveFrom,
        validTo,
        provenance: [],
        claimPaths: {
          duty: fields.map((f) => `${base}.ftaRates.${key}.${f}`),
          validFrom: [`${base}.effectiveFrom`],
        },
        sourceUrl: entry.sourceUrl,
      });
    }
  }
  const perItem = (
    kind: "low_value_flat" | "handling_fee",
    policy: { id: string; sourceUrl: string; effectiveFrom: string; effectiveTo: string | null },
    money: { amount: number; currency: string },
    path: string,
  ): Measure => ({
    id: `${jur}:${policy.id}`,
    jurisdiction: jur,
    goodsCode: EVERY_CODE,
    appliesToDescendants: true,
    kind,
    geo: { include: ["*"], exclude: [] },
    preference: null,
    duty: {
      op: "specific",
      amount: minorToDecimal(money.amount),
      currency: money.currency,
      per: { measure: "count", unit: "item", qualifier: "none" },
      perQuantity: "1",
    },
    validFrom: policy.effectiveFrom,
    validTo: policy.effectiveTo === null ? null : dayAfter(policy.effectiveTo),
    provenance: [],
    claimPaths: {
      duty: [`tariff.${path}.amount`],
      validFrom: [`tariff.${path.split(".")[0]}.effectiveFrom`],
    },
    sourceUrl: policy.sourceUrl,
  });
  if (file.lowValuePolicy) {
    const p = file.lowValuePolicy;
    measures.push(perItem("low_value_flat", p, p.perItemDuty, "lowValuePolicy.perItemDuty"));
  }
  if (file.handlingFeePolicy) {
    const p = file.handlingFeePolicy;
    measures.push(perItem("handling_fee", p, p.perItemFee, "handlingFeePolicy.perItemFee"));
  }
  return { jurisdiction: jur, currency: file.defaultCurrency, goodsCodes, measures };
}
