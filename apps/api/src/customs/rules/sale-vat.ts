/**
 * VAT on the sale instead of on the importation. For consignments up to an intrinsic value the
 * importation is relieved and VAT is charged on the supply, collected by the seller at checkout
 * (salesVat). The data sets the regime's dates, buyer types, value limit, excluded goods, whether
 * the seller elects it, the taxable amount, and who accounts for the VAT (seller registration,
 * reverse charge).
 */
import type { BuyerType, Incoterms, TraceStep, UnknownItem } from "../schemas.js";
import { warn } from "../warnings.js";
import type { BaseComponent, Labelled, RequestFlag, SaleVatRule } from "./catalogue.js";
import type { ReverseCharge } from "./reverse-charge.js";
import { fillText, formatMoney } from "./text.js";
import { baseText } from "./valuation-base.js";

export interface SaleVatLine {
  id: string;
  hs6: string | null;
}

export interface SaleVatEvaluation {
  /** The goods are imported into a destination the rule covers. */
  isImport: boolean;
  /** An import of the buyer type, on a date the rule is in force. */
  open: boolean;
  /** Open, and the intrinsic value is within the limit. */
  withinLimit: boolean;
  /** Within the limit: the lines of excluded goods. */
  excludedLines: string[];
  /** The lines the regime covers if it applies (if the seller elects it, for an elective one). */
  eligibleLines: string[];
  /** The lines it covers. */
  coveredLines: Set<string>;
  /** Why an elected regime is not available, when it is not. */
  unavailable: "buyerType" | "notInForce" | "overLimit" | null;
}

export function evaluateSaleVat(
  rule: SaleVatRule,
  ctx: {
    isImport: boolean;
    buyerType: BuyerType;
    effectiveAt: string;
    /** The consignment's intrinsic value in a currency (converted only when it matters). */
    intrinsicIn: (currency: string) => number;
    /** The request's election, for an elective rule. */
    elected: boolean | undefined;
  },
  lines: readonly SaleVatLine[],
): SaleVatEvaluation {
  const buyerTypeOk = rule.buyerTypes.includes(ctx.buyerType);
  const inForce =
    ctx.effectiveAt >= rule.effectiveFrom &&
    (rule.effectiveTo === null || ctx.effectiveAt <= rule.effectiveTo);
  const open = ctx.isImport && buyerTypeOk && inForce;
  const withinLimit =
    open && ctx.intrinsicIn(rule.maxIntrinsicValue.currency) <= rule.maxIntrinsicValue.amount;
  const excluded = (l: SaleVatLine) =>
    l.hs6 !== null && rule.excludedGoods.hsPrefixes.some((p) => l.hs6?.startsWith(p));
  const excludedLines = withinLimit ? lines.filter(excluded).map((l) => l.id) : [];
  const eligibleLines = !withinLimit
    ? []
    : rule.excludedGoods.scope === "line"
      ? lines.filter((l) => !excluded(l)).map((l) => l.id)
      : excludedLines.length === 0
        ? lines.map((l) => l.id)
        : [];
  const applies = rule.election ? ctx.elected === true : true;
  const unavailable =
    rule.election && ctx.elected === true && ctx.isImport
      ? !buyerTypeOk
        ? "buyerType"
        : !inForce
          ? "notInForce"
          : !withinLimit
            ? "overLimit"
            : null
      : null;
  return {
    isImport: ctx.isImport,
    open,
    withinLimit,
    excludedLines,
    eligibleLines,
    coveredLines: new Set(applies ? eligibleLines : []),
    unavailable,
  };
}

/** The request flag of an elective rule. */
export const electionOf = (
  rule: SaleVatRule,
  req: Partial<Record<RequestFlag, boolean>>,
): boolean | undefined => (rule.election ? req[rule.election.requestField] : undefined);

/**
 * An elective regime the request elects but that cannot apply to this destination: the quote is
 * domestic, or the destination is not one the rule covers.
 */
export function notAvailableHere(
  rule: SaleVatRule,
  ctx: { elected: boolean | undefined; coversDestination: boolean; isDomestic: boolean },
): { unknowns: UnknownItem[] } {
  const unknowns: UnknownItem[] = [];
  const key = ctx.isDomestic
    ? rule.warnings.notAvailableDomestic
    : rule.warnings.notAvailableElsewhere;
  if (rule.election && ctx.elected === true && (ctx.isDomestic || !ctx.coversDestination) && key) {
    unknowns.push({ ...warn(key, {}), field: rule.election.requestField });
  }
  return { unknowns };
}

/** Why an elected regime does not apply, or which lines it leaves out as excluded goods. */
export function eligibilityNotices(
  rule: SaleVatRule,
  ev: SaleVatEvaluation,
  ctx: { elected: boolean | undefined; iso2: string },
): { unknowns: UnknownItem[] } {
  const unknowns: UnknownItem[] = [];
  const reason = ev.unavailable;
  const reasonKey =
    reason === "buyerType"
      ? rule.warnings.buyerType
      : reason === "notInForce"
        ? rule.warnings.notInForce
        : reason === "overLimit"
          ? rule.warnings.overLimit
          : undefined;
  if (rule.election && reasonKey) {
    unknowns.push({ ...warn(reasonKey, {}), field: rule.election.requestField });
    return { unknowns };
  }
  const tested = rule.election ? ctx.elected === true && reason === null : ev.withinLimit;
  if (tested && ev.isImport && ev.excludedLines.length > 0) {
    unknowns.push({
      ...warn(rule.warnings.excludedGoods, {
        lines: ev.excludedLines.join(", "),
        iso2: ctx.iso2,
      }),
      lineId: ev.excludedLines.length === 1 ? ev.excludedLines[0] : undefined,
      field: "items",
    });
  }
  return { unknowns };
}

/**
 * Who accounts for the VAT on covered lines: a business customer whose number is missing or
 * malformed leaves the sale with the seller, and a seller that owes it must be registered.
 */
export function registrationNotices(
  rule: SaleVatRule,
  ctx: { sellerOwes: boolean; registered: boolean | undefined; iso2: string },
): { unknowns: UnknownItem[] } {
  const unknowns: UnknownItem[] = [];
  const reg = rule.sellerRegistration;
  if (reg && ctx.sellerOwes && ctx.registered !== true) {
    const params = { iso2: ctx.iso2, guidance: reg.guidance };
    unknowns.push({
      ...(ctx.registered === false
        ? warn(reg.warnings.notRegistered, params)
        : warn(reg.warnings.unstated, params)),
      field: reg.requestField,
    });
  }
  return { unknowns };
}

/**
 * The request does not say whether the seller elects the regime: what depends on it. `dutyLines`
 * are lines whose duty depends on it; `vat` says where VAT is collected depends on it.
 */
export function electionUnknownNotices(
  rule: SaleVatRule,
  ctx: { dutyLines: string[]; vat: boolean },
): { unknowns: UnknownItem[] } {
  const unknowns: UnknownItem[] = [];
  const w = rule.warnings;
  const key =
    ctx.dutyLines.length > 0 && ctx.vat
      ? w.electionUnknownDutyAndVat
      : ctx.dutyLines.length > 0
        ? w.electionUnknownDuty
        : ctx.vat
          ? w.electionUnknownVat
          : undefined;
  if (rule.election && key) {
    unknowns.push({
      ...warn(key, { lines: ctx.dutyLines.join(", ") }),
      field: rule.election.requestField,
    });
  }
  return { unknowns };
}

/** The components of the taxable amount of a covered line under the Incoterm. */
export function saleVatBase(rule: SaleVatRule, incoterms: Incoterms): BaseComponent[] {
  return [...rule.base.components, ...(incoterms === "DDP" ? rule.base.atCheckoutUnderDdp : [])];
}

/** Whether contractual brokerage enters the taxable amount of a line the seller owes VAT on. */
export const brokerageInBase = (rule: SaleVatRule, incoterms: Incoterms, brokerage: boolean) =>
  brokerage && saleVatBase(rule, incoterms).includes("brokerage");

/** The trace step for covered lines: the reverse charge, or VAT on the sale. */
export function saleVatStep(
  rule: Labelled<SaleVatRule>,
  ctx: {
    iso2: string;
    incoterms: Incoterms;
    /** Contractual brokerage was given in the request. */
    brokerage: boolean;
    reverseCharge: ReverseCharge | null;
    coveredLines: string[];
    otherLines: string[];
  },
): TraceStep {
  const slots = { label: rule.label, limit: formatMoney(rule.maxIntrinsicValue), iso2: ctx.iso2 };
  const assumptions = rule.assumptions ? ` ${fillText(rule.assumptions, slots)}` : "";
  const rc = rule.reverseCharge;
  if (rc && ctx.reverseCharge?.applies) {
    return {
      step: rc.trace.step,
      description: `${fillText(rc.trace.lead, slots)} importTax and salesVat are zero.${assumptions}`,
      citation: rc.trace.citation,
      sourceUrl: rc.trace.sourceUrl,
    };
  }
  const t = rule.trace;
  // Components added at checkout appear in the base when they can arise: duty and fees always,
  // brokerage when the request gives it.
  const atCheckout =
    ctx.incoterms === "DDP" &&
    rule.base.atCheckoutUnderDdp.some((c) => c !== "brokerage" || ctx.brokerage);
  const brokerage = brokerageInBase(rule, ctx.incoterms, ctx.brokerage);
  const notes = t.notes
    ? ` ${fillText(t.notes, slots)}${brokerage && t.brokerageNote ? fillText(t.brokerageNote, slots) : ""}.`
    : "";
  const others =
    ctx.otherLines.length > 0
      ? ` Lines ${ctx.otherLines.join(", ")} are not covered by ${rule.name} and carry import VAT.`
      : "";
  return {
    ...(rule.excludedGoods.scope === "line" && {
      lineId: ctx.coveredLines.length === 1 ? ctx.coveredLines[0] : undefined,
    }),
    step: t.step,
    description: `${fillText(t.lead, slots)}, so importTax is zero. ${fillText(t.collection, slots)} Its base is ${baseText(rule.base.components)}${atCheckout ? fillText(t.atCheckoutNote, slots) : ""}.${notes}${assumptions}${others}`,
    citation: t.citation,
    sourceUrl: t.sourceUrl,
  };
}
