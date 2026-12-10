/**
 * Threshold relief: no duty, or no VAT, on a consignment whose value (intrinsic, or with shipping)
 * is at or below an amount, or no duty or VAT collected when the tax itself is at or below an
 * amount (a minimum collection threshold). Each relief's conditions come from the country data
 * (`deMinimis`): the buyer types it is open to, the goods it excludes, personal use, and how
 * consignments are aggregated.
 */
import { convertMoney } from "../money.js";
import { activeThreshold } from "../rulepack.js";
import type {
  BuyerType,
  ClaimLink,
  CountryVatRule,
  DeMinimisThreshold,
  TraceStep,
  UnknownItem,
} from "../schemas.js";
import { warn } from "../warnings.js";

export interface ReliefLine {
  id: string;
  hs6: string | null;
}

export interface ReliefConditions {
  /** The buyer may claim the relief and no line is of excluded goods. */
  met: boolean;
  /** Lines of goods the relief excludes, with the prefixes they match. */
  excluded: { lineId: string; prefixes: string[] }[];
  /** Lines without an HS code, so the exclusions could not be checked. */
  unclassified: string[];
}

/** Who may claim a relief and which goods it excludes (besides its amount). */
export function reliefConditions(
  threshold: DeMinimisThreshold,
  buyerType: BuyerType,
  lines: readonly ReliefLine[],
): ReliefConditions {
  const out: ReliefConditions = { met: true, excluded: [], unclassified: [] };
  if (threshold.appliesToBuyerTypes && !threshold.appliesToBuyerTypes.includes(buyerType)) {
    return { ...out, met: false };
  }
  const prefixes = threshold.excludedHsPrefixes ?? [];
  for (const l of lines) {
    if (prefixes.length > 0 && !l.hs6) out.unclassified.push(l.id);
    const hit = prefixes.filter((prefix) => l.hs6?.startsWith(prefix));
    if (hit.length === 0) continue;
    out.excluded.push({ lineId: l.id, prefixes: hit });
    out.met = false;
  }
  return out;
}

/** Whether a value threshold covers the consignment: its basis amount, converted, is not above it. */
export function withinThreshold(
  threshold: DeMinimisThreshold,
  consignment: { intrinsic: number; shipping: number; currency: string },
  fxRates: Record<string, number>,
): boolean {
  const basisValue =
    threshold.basis === "cif"
      ? consignment.intrinsic + consignment.shipping
      : consignment.intrinsic;
  return (
    convertMoney(basisValue, consignment.currency, threshold.currency, fxRates) <= threshold.amount
  );
}

/** Whether a minimum collection threshold waives a tax total: some tax, not above the amount. */
export function waivedAsMinimum(
  threshold: DeMinimisThreshold,
  taxMinor: number,
  currency: string,
  fxRates: Record<string, number>,
): boolean {
  return (
    taxMinor > 0 &&
    convertMoney(taxMinor, currency, threshold.currency, fxRates) <= threshold.amount
  );
}

const PERSONAL_USE =
  " Conditional on customs accepting the consignment as a personal import for own use in a reasonable quantity.";

export interface ReliefInput {
  dest: CountryVatRule;
  effectiveAt: string;
  buyerType: BuyerType;
  lines: readonly ReliefLine[];
  consignment: { intrinsic: number; shipping: number; currency: string };
  /** Whether the consignment's discount is above zero. */
  discounted: boolean;
  fxRates: Record<string, number>;
  /** A rule that replaces ad valorem duty applies, so no duty relief is tested. */
  dutyReplaced: boolean;
  /** The destination's standard rate is later than `effectiveAt`. */
  standardRateNotYetEffective: boolean;
  /** Labels messages that state the destination's rules unverified, unless it has claim evidence. */
  verification: { verification?: "unverified" };
  /** The claims proving the duty relief's amount and basis, when its tariff evidence binds them. */
  dutyReliefClaims: () => ClaimLink[] | undefined;
}

export interface ReliefResult {
  duty: boolean;
  vat: boolean;
  /** The reliefs applied. */
  applied: DeMinimisThreshold[];
  trace: TraceStep[];
  unknowns: UnknownItem[];
}

/**
 * An undated relief read after `effectiveAt`: the data cannot show it was in force then. Value
 * reliefs and minimum collection thresholds alike are then not applied.
 */
export function undatedHistoricalRelief(
  dest: CountryVatRule,
  t: DeMinimisThreshold | null,
  effectiveAt: string,
): boolean {
  return Boolean(t && effectiveAt < dest.readDate && !t.effectiveFrom && !t.effectiveTo);
}

/** The value reliefs (duty, then VAT) of a cross-border consignment. */
export function valueReliefs(input: ReliefInput): ReliefResult {
  const { dest, effectiveAt, verification } = input;
  const out: ReliefResult = { duty: false, vat: false, applied: [], trace: [], unknowns: [] };
  const unknowns = out.unknowns;
  const excluded = new Map<string, { reliefs: string[]; prefixes: string[] }>();
  const unclassifiedLines = new Set<string>();
  const conditionsMet = (threshold: DeMinimisThreshold, name: string) => {
    const c = reliefConditions(threshold, input.buyerType, input.lines);
    for (const id of c.unclassified) unclassifiedLines.add(id);
    for (const { lineId, prefixes } of c.excluded) {
      const entry = excluded.get(lineId) ?? { reliefs: [], prefixes: [] };
      entry.reliefs.push(name);
      entry.prefixes.push(...prefixes);
      excluded.set(lineId, entry);
    }
    return c.met;
  };

  const rawDuty = activeThreshold(dest.deMinimis.dutyRelief, effectiveAt);
  const rawVat = activeThreshold(dest.deMinimis.vatRelief, effectiveAt);
  const dutyUndated = undatedHistoricalRelief(dest, rawDuty, effectiveAt);
  const vatUndated = undatedHistoricalRelief(dest, rawVat, effectiveAt);
  if (dutyUndated || vatUndated) {
    const params = { effectiveAt, iso2: dest.iso2, readDate: dest.readDate };
    unknowns.push({
      ...(input.standardRateNotYetEffective
        ? warn("HISTORICAL_RULES_NOT_MODELLED:de_minimis_blocking", params)
        : warn("HISTORICAL_RULES_NOT_MODELLED:de_minimis", params)),
      field: "asOf",
      verification: "unverified",
    });
  }

  const duty = dutyUndated ? null : rawDuty;
  if (
    duty &&
    !input.dutyReplaced &&
    duty.basis !== "tax_amount" &&
    conditionsMet(duty, "duty") &&
    withinThreshold(duty, input.consignment, input.fxRates)
  ) {
    out.duty = true;
    out.applied.push(duty);
    const conditional =
      Boolean(duty.requiresPersonalUse) ||
      (Boolean(duty.excludedHsPrefixes) && unclassifiedLines.size > 0);
    const claims = conditional ? undefined : input.dutyReliefClaims();
    out.trace.push({
      step: "duty_de_minimis",
      description: `Parcel value is within ${dest.iso2} duty de minimis (${duty.basis}).${duty.requiresPersonalUse ? PERSONAL_USE : ""}${duty.excludedHsPrefixes && unclassifiedLines.size > 0 ? " Conditional on unclassified lines not containing excluded goods." : ""}${claims ? " The linked claim states the relief's conditions; goods it excludes are not checked by the quote." : ""}`,
      ...(claims ? { claims } : {}),
      sourceUrl: dest.sourceUrl,
      readDate: dest.readDate,
      ...(conditional ? { verification: "unverified" as const } : {}),
    });
  }

  const vat = vatUndated ? null : rawVat;
  if (
    vat &&
    vat.basis !== "tax_amount" &&
    conditionsMet(vat, dest.taxName) &&
    withinThreshold(vat, input.consignment, input.fxRates)
  ) {
    out.vat = true;
    out.applied.push(vat);
    out.trace.push({
      step: "vat_de_minimis",
      description: `Parcel value is within ${dest.iso2} ${dest.taxName} de minimis (${vat.basis}).${vat.requiresPersonalUse ? PERSONAL_USE : ""}`,
      sourceUrl: dest.sourceUrl,
      readDate: dest.readDate,
    });
  }

  if (excluded.size > 0) {
    const entries = [...excluded.values()];
    unknowns.push({
      ...warn("DE_MINIMIS_EXCLUDED_GOODS", {
        lines: [...excluded.keys()].join(", "),
        prefixes: [...new Set(entries.flatMap((e) => e.prefixes))].join(", "),
        iso2: dest.iso2,
        reliefs: [...new Set(entries.flatMap((e) => e.reliefs))].join(" and "),
      }),
      field: "items",
      ...(verification.verification ? { verification: verification.verification } : {}),
    });
  }

  const unclassified = [...unclassifiedLines].filter((id) => !excluded.has(id));
  if (unclassified.length > 0 && out.applied.some((t) => t.excludedHsPrefixes)) {
    unknowns.push({
      ...warn("DE_MINIMIS_EXCLUSION_NOT_EVALUATED", {
        lines: unclassified.join(", "),
        iso2: dest.iso2,
      }),
      field: "items",
      ...(verification.verification ? { verification: verification.verification } : {}),
    });
  }

  if (input.discounted && out.applied.some((t) => t.someDiscountsNotDeducted)) {
    unknowns.push({
      ...warn("DE_MINIMIS_DISCOUNT_MAY_NOT_COUNT", { iso2: dest.iso2 }),
      field: "discount",
      ...(verification.verification ? { verification: verification.verification } : {}),
    });
  }

  if (out.applied.some((t) => t.requiresPersonalUse)) {
    unknowns.push({
      ...warn("DE_MINIMIS_PERSONAL_USE_NOT_EVALUATED", { iso2: dest.iso2 }),
      field: "items",
      ...(verification.verification ? { verification: verification.verification } : {}),
    });
  }

  const windows = out.applied.flatMap((t) =>
    t.aggregatesShipmentsWithinHours ? [t.aggregatesShipmentsWithinHours] : [],
  );
  if (windows.length > 0) {
    unknowns.push({
      ...warn("SPLIT_CONSIGNMENT_NOT_EVALUATED", { iso2: dest.iso2, hours: Math.max(...windows) }),
      field: "items",
      ...(verification.verification ? { verification: verification.verification } : {}),
    });
  }
  return out;
}

/**
 * The minimum collection thresholds (basis `tax_amount`) of a cross-border consignment: whether
 * the total duty, and the total import VAT, are waived.
 */
export function minimumCollection(input: {
  dest: CountryVatRule;
  effectiveAt: string;
  totalDuty: () => number;
  totalImportVat: () => number;
  currency: string;
  fxRates: Record<string, number>;
}): { dutyWaived: boolean; vatWaived: boolean; trace: TraceStep[] } {
  const { dest, effectiveAt } = input;
  const out = { dutyWaived: false, vatWaived: false, trace: [] as TraceStep[] };
  const active = (t: DeMinimisThreshold | null) => {
    const raw = activeThreshold(t, effectiveAt);
    return raw && !undatedHistoricalRelief(dest, raw, effectiveAt) && raw.basis === "tax_amount"
      ? raw
      : null;
  };
  const duty = active(dest.deMinimis.dutyRelief);
  if (duty && waivedAsMinimum(duty, input.totalDuty(), input.currency, input.fxRates)) {
    out.dutyWaived = true;
    out.trace.push({
      step: "duty_tax_amount_de_minimis",
      description: `Total duty waived under ${dest.iso2} minimum collection threshold.`,
      sourceUrl: dest.sourceUrl,
      readDate: dest.readDate,
    });
  }
  const vat = active(dest.deMinimis.vatRelief);
  if (vat && waivedAsMinimum(vat, input.totalImportVat(), input.currency, input.fxRates)) {
    out.vatWaived = true;
    out.trace.push({
      step: "vat_tax_amount_de_minimis",
      description: `Total ${dest.taxName} waived under ${dest.iso2} minimum collection threshold.`,
      sourceUrl: dest.sourceUrl,
      readDate: dest.readDate,
    });
  }
  return out;
}
