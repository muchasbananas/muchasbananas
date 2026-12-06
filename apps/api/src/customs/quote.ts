import { COUNTRY_EVIDENCE } from "./evidence-pack.js";
import { convertMoney, money, percentOf, shareOut, stripIncludedVat } from "./money.js";
import {
  activeThreshold,
  getActiveHandlingFeePolicy,
  getActiveLowValuePolicy,
  getActiveUsCh99Rules,
  getCountryRule,
  getTariffEntry,
  loadDefaultRulePack,
  type RulePack,
} from "./rulepack.js";
import {
  type CarrierBrokerageOutput,
  type DeMinimisThreshold,
  type QuoteLineOutput,
  type QuoteRequest,
  QuoteRequestSchema,
  type QuoteResponse,
  type TraceStep,
  type UnknownItem,
} from "./schemas.js";
import { type DestinationContext, getVerticalPack } from "./verticals/index.js";

/** IOSS covers consignments of an intrinsic value up to EUR 150 (Directive 2006/112/EC, Art. 369l). */
const IOSS_MAX_INTRINSIC_EUR_MINOR = 15000;

const COMMISSION_UHF_GUIDANCE =
  "European Commission, 'The temporary EUR 3 customs duty and the Union handling fee' (version of 5 October 2026)";
/** IOSS start: Directive (EU) 2017/2455, Art. 2, as amended by Council Decision (EU) 2020/1109, Art. 1. */
const IOSS_START_DATE = "2021-07-01";
/** Art. 2 of Regulation (EU) 2026/382: "until 1 July 2028"; whether that day is covered is unresolved. */
const LOW_VALUE_DUTY_AMBIGUOUS_DATE = "2028-07-01";
/** HS chapters treated as possibly excise goods (alcoholic beverages, tobacco); no excise mapping exists. */
const POSSIBLE_EXCISE_CHAPTERS = ["22", "24"];

/** VATA 1994, s 7(5B)(c): "not more than £135". */
const GB_LOW_VALUE_MAX_INTRINSIC_GBP_MINOR = 13500;
/** VATA 1994, ss 7(5B) and 37(A1), in force from 31 December 2020; HMRC applies them to sales from 1 January 2021. */
const GB_LOW_VALUE_START_DATE = "2021-01-01";
const VATA_S7_URL = "https://www.legislation.gov.uk/ukpga/1994/23/section/7";
const VATA_S7AA_URL = "https://www.legislation.gov.uk/ukpga/1994/23/section/7AA";
const HMRC_OVERSEAS_GOODS =
  "HM Revenue & Customs, 'VAT and overseas goods sold directly to customers in the UK'";
const HMRC_DIRECT_SALES =
  "HM Revenue & Customs, 'Charging VAT on goods sold direct to customers in the UK'";
const HMRC_NOTICE_700_24 =
  "HM Revenue & Customs, 'Postage, delivery and direct marketing (VAT Notice 700/24)'";

const VAT_DIRECTIVE_CONSOLIDATED_URL =
  "https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02006L0112-20250414";
const COMMISSION_UHF_GUIDANCE_URL =
  "https://taxation-customs.ec.europa.eu/document/download/053e5b4e-f0be-4f20-9a23-3e3b659a6676_en?filename=Guidance_5_October_2026.pdf";

export interface QuoteOptions {
  rulePack?: RulePack;
}

interface PreparedLine {
  id: string;
  hs6: string | null;
  description: string | null;
  nationalCode: string | null;
  originCountry: string | null;
  quantity: number;
  unitNet: number;
  subtotal: number;
  originVatStripped: number;
  discount: number;
  customsValueNet: number;
  allocatedShipping: number;
  vertical?: string;
  verticalAttrs?: Record<string, unknown>;
}

export function quoteLandedCost(input: QuoteRequest, options?: QuoteOptions): QuoteResponse {
  const req = QuoteRequestSchema.parse(input);
  const pack = options?.rulePack ?? loadDefaultRulePack();
  const effectiveAt = req.asOf ?? pack.manifest.knownAt.slice(0, 10);
  const currency = req.currency.toUpperCase();
  const fxRates = pack.fx.rates;

  const trace: TraceStep[] = [];
  const unknowns: UnknownItem[] = [];

  const originRule = getCountryRule(pack, req.origin.country);
  const destRule = getCountryRule(pack, req.destination.country);

  const isDomestic =
    req.origin.country === req.destination.country ||
    (originRule?.tariffJurisdiction === "EU" && destRule?.tariffJurisdiction === "EU");

  if (!destRule) {
    unknowns.push({
      code: "UNKNOWN_DESTINATION_COUNTRY",
      field: "destination.country",
      message: `Destination country ${req.destination.country} is not in the loaded RulePack.`,
      severity: "blocking",
    });
  }

  const destContext: DestinationContext = {
    country: req.destination.country,
    region: req.destination.region ?? null,
    tariffJurisdiction: destRule?.tariffJurisdiction ?? null,
  };

  // Step 1: Convert unit prices to quote currency, strip origin VAT for gross exports, resolve HS6
  const prepared: PreparedLine[] = [];
  let totalOriginVatStripped = 0;

  for (const item of req.items) {
    let resolvedHs6: string | null = item.hs6 ?? null;
    let nationalHint: string | null = null;

    if (!resolvedHs6 && item.vertical) {
      const vPack = getVerticalPack(item.vertical);
      if (vPack?.classify && item.verticalAttrs) {
        const classified = vPack.classify(item.verticalAttrs);
        resolvedHs6 = classified.hs6;
        if (destContext.tariffJurisdiction && classified.nationalHint) {
          nationalHint = classified.nationalHint[destContext.tariffJurisdiction] ?? null;
        }
        trace.push({
          step: "vertical_classify",
          lineId: item.id,
          ruleId: `vertical:${vPack.id}`,
          description: `Classified via vertical pack "${vPack.id}" to HS6 ${resolvedHs6}.`,
        });
      }
    }

    if (!resolvedHs6) {
      unknowns.push({
        code: "MISSING_HS6",
        lineId: item.id,
        field: "hs6",
        message: `Line ${item.id} has no HS6 code and could not be deterministically classified.`,
        severity: "blocking",
      });
    }

    const unitConverted = convertMoney(
      item.unitPrice.amount,
      item.unitPrice.currency,
      currency,
      fxRates,
    );

    let unitNet = unitConverted;
    let lineVatStripped = 0;

    if (item.taxMode === "gross" && !isDomestic) {
      const originRateNotYetEffective = Boolean(
        req.origin.originVatRate === undefined &&
          originRule?.standardRateEffectiveFrom &&
          effectiveAt < originRule.standardRateEffectiveFrom,
      );
      const originVatRate = req.origin.originVatRate ?? originRule?.standardRatePct;
      if (originRateNotYetEffective && originRule) {
        unknowns.push({
          code: "HISTORICAL_RULES_NOT_MODELLED",
          lineId: item.id,
          field: "asOf",
          severity: "blocking",
          verification: "unverified",
          message: `The ${originRule.iso2} standard ${originRule.taxName} rate loaded (${originRule.standardRatePct}%) took effect on ${originRule.standardRateEffectiveFrom}, after the quote date (${effectiveAt}). Origin VAT stripping for taxMode="gross" before ${originRule.standardRateEffectiveFrom} is unsupported unless origin.originVatRate is supplied explicitly; gross price was left unstripped.`,
        });
      } else if (originVatRate === undefined) {
        unknowns.push({
          code: "MISSING_ORIGIN_VAT_RATE",
          lineId: item.id,
          field: "origin.originVatRate",
          message: `Line ${item.id} is marked taxMode="gross" but origin VAT rate for ${req.origin.country} is unknown.`,
          severity: "warning",
        });
      } else if (originVatRate > 0) {
        const stripped = stripIncludedVat(unitConverted, originVatRate);
        unitNet = stripped.net;
        lineVatStripped = stripped.vatStripped * item.quantity;
        totalOriginVatStripped += lineVatStripped;
        const rulesetOrigin = req.origin.originVatRate === undefined ? originRule : null;
        trace.push({
          step: "origin_vat_strip",
          lineId: item.id,
          description: rulesetOrigin
            ? `Engine assumption: assumed gross unit price included ${originVatRate}% ${req.origin.country} standard VAT and stripped it before export.`
            : `Stripped caller-supplied ${originVatRate}% origin VAT (${req.origin.country}) from gross unit price before export.`,
          ...(rulesetOrigin && {
            sourceUrl: rulesetOrigin.sourceUrl,
            readDate: rulesetOrigin.readDate,
          }),
        });
      }
    }

    const subtotal = unitNet * item.quantity;
    const resolvedOrigin = item.originCountry ?? null;

    if (!resolvedOrigin && !isDomestic) {
      unknowns.push({
        code: "MISSING_ORIGIN_COUNTRY",
        lineId: item.id,
        field: "originCountry",
        message: `Line ${item.id} is missing country of origin (originCountry). FTA eligibility and origin-based surcharges cannot be verified.`,
        severity: "blocking",
      });
    }

    prepared.push({
      id: item.id,
      hs6: resolvedHs6,
      description: item.description?.trim().toLowerCase() || null,
      nationalCode: nationalHint,
      originCountry: resolvedOrigin,
      quantity: item.quantity,
      unitNet,
      subtotal,
      originVatStripped: lineVatStripped,
      discount: 0,
      customsValueNet: subtotal,
      allocatedShipping: 0,
      vertical: item.vertical,
      verticalAttrs: item.verticalAttrs,
    });
  }

  // Step 2: Allocate cart-level discount and shipping proportionally via shareOut()
  const subtotalBeforeDiscount = prepared.reduce((acc, l) => acc + l.subtotal, 0);

  const rawDiscount = req.discount
    ? convertMoney(req.discount.amount, req.discount.currency, currency, fxRates)
    : 0;
  const effectiveDiscount = Math.min(Math.max(0, rawDiscount), subtotalBeforeDiscount);
  const allocatedDiscounts = shareOut(
    effectiveDiscount,
    prepared.map((l) => l.subtotal),
  );

  for (let i = 0; i < prepared.length; i++) {
    const line = prepared[i];
    if (!line) continue;
    line.discount = allocatedDiscounts[i] ?? 0;
    line.customsValueNet = line.subtotal - line.discount;
  }

  const subtotalAfterDiscount = prepared.reduce((acc, l) => acc + l.customsValueNet, 0);

  const totalShipping = req.shipping
    ? convertMoney(req.shipping.amount, req.shipping.currency, currency, fxRates)
    : 0;
  const shippingWeights =
    subtotalAfterDiscount > 0
      ? prepared.map((l) => l.customsValueNet)
      : prepared.map((l) => l.subtotal);
  const allocatedShippings = shareOut(totalShipping, shippingWeights);

  for (let i = 0; i < prepared.length; i++) {
    const line = prepared[i];
    if (!line) continue;
    line.allocatedShipping = allocatedShippings[i] ?? 0;
  }

  // Step 3: EU low-value consignments and Union handling fee.
  // From 1 July 2026 the EUR 150 duty relief is deleted (Council Regulation (EU) 2026/382, Art. 1).
  // Until 1 July 2028, Art. 2 charges EUR 3 per item instead where the goods are imported under
  // IOSS (Art. 2(a)) or are "goods in postal consignment" (Art. 2(b)). Delegated Regulation
  // (EU) 2015/2446, Art. 1(24), as amended by Delegated Regulation (EU) 2026/1022, defines those
  // as any distance-sale goods in a consignment <= EUR 150, excluding IOSS goods and goods that
  // benefit from preferential measures. Net effect: EUR 3 per item, except non-IOSS lines that
  // take a preferential rate. buyerType "B2C" stands in for the distance-sale test of
  // Directive 2006/112/EC, Art. 14(4)(2); "B2B" is treated as not a distance sale.
  const isEuImport = !isDomestic && destRule?.tariffJurisdiction === "EU";
  const euLowValuePolicy = isEuImport ? getActiveLowValuePolicy(pack, "EU", effectiveAt) : null;
  const handlingFeePolicy = isEuImport ? getActiveHandlingFeePolicy(pack, "EU", effectiveAt) : null;
  // IOSS is only open to distance sales (buyerType B2C here) from 1 July 2021 (Directive (EU)
  // 2017/2455, Art. 2, as amended by Council Decision (EU) 2020/1109, Art. 1) in consignments up to
  // EUR 150 (Directive 2006/112/EC, Art. 369l). Convert to EUR only when that test can matter, so
  // other quotes never need a EUR rate.
  const iossPossible = isEuImport && req.buyerType === "B2C" && effectiveAt >= IOSS_START_DATE;
  const withinIossLimit =
    iossPossible &&
    convertMoney(subtotalAfterDiscount, currency, "EUR", fxRates) <= IOSS_MAX_INTRINSIC_EUR_MINOR;
  // Art. 369l also excludes products subject to excise duty. The engine has no excise mapping, so
  // HS chapters 22 (beverages, spirits) and 24 (tobacco) are treated as possibly excise goods.
  const possibleExcise = (line: PreparedLine) =>
    line.hs6 !== null && POSSIBLE_EXCISE_CHAPTERS.includes(line.hs6.slice(0, 2));
  const isIossLine = (line: PreparedLine) =>
    req.euIossImport === true && withinIossLimit && !possibleExcise(line);

  if (req.euIossImport === true && !isEuImport) {
    unknowns.push({
      code: "EU_IOSS_NOT_AVAILABLE",
      field: "euIossImport",
      severity: "warning",
      verification: "unverified",
      message: `euIossImport is true, but IOSS applies only to goods imported into the EU from outside it (Directive 2006/112/EC, Arts. 14(4)(2) and 369l); this quote is ${isDomestic ? "domestic or intra-EU" : "to a destination outside the EU"}. The flag is ignored.`,
    });
  }

  // Art. 2 of Regulation (EU) 2026/382 applies the EUR 3 duty "until 1 July 2028". The rule pack
  // ends it on 30 June 2028; on 1 July 2028 itself the reading matters, so say so.
  if (
    isEuImport &&
    req.buyerType === "B2C" &&
    effectiveAt === LOW_VALUE_DUTY_AMBIGUOUS_DATE &&
    withinIossLimit
  ) {
    unknowns.push({
      code: "EU_LOW_VALUE_END_DATE_AMBIGUOUS",
      field: "asOf",
      severity: "warning",
      verification: "unverified",
      message:
        "Regulation (EU) 2026/382, Art. 2, applies the EUR 3 per-item duty 'until 1 July 2028'. The quote reads 30 June 2028 as the last day and applies the normal tariff on 1 July 2028; if that day is still covered, EUR 3 per item applies instead.",
    });
  }

  if (req.euIossImport === true && isEuImport) {
    const reasons: string[] = [];
    if (req.buyerType !== "B2C") reasons.push("IOSS covers only distance sales (buyerType B2C)");
    else if (effectiveAt < IOSS_START_DATE)
      reasons.push(
        "IOSS applies from 1 July 2021 (Directive (EU) 2017/2455, Art. 2, as amended by Council Decision (EU) 2020/1109, Art. 1)",
      );
    else if (!withinIossLimit)
      reasons.push(
        "IOSS covers only consignments with an intrinsic value up to EUR 150 (Directive 2006/112/EC, Art. 369l)",
      );
    if (reasons.length > 0) {
      unknowns.push({
        code: "EU_IOSS_NOT_AVAILABLE",
        field: "euIossImport",
        severity: "warning",
        verification: "unverified",
        message: `euIossImport is true, but ${reasons.join("; ")}. The quote treats the import as non-IOSS.`,
      });
    } else {
      const excise = prepared.filter(possibleExcise);
      if (excise.length > 0) {
        unknowns.push({
          code: "EU_IOSS_EXCISE_ASSUMED",
          lineId: excise.length === 1 ? excise[0]?.id : undefined,
          field: "items",
          severity: "warning",
          verification: "unverified",
          message: `Lines ${excise.map((l) => l.id).join(", ")} are in HS chapter 22 or 24 and may be products subject to excise duty, which IOSS does not cover (Directive 2006/112/EC, Art. 369l). The quote treats them as non-IOSS: import VAT, and a preferential rate where one applies.`,
        });
      }
    }
  }

  let euLowValueActive = false;
  let unionHandlingFee = 0;
  const euLowValueDutyByLine = new Map<string, number>();
  const handlingFeeByLine = new Map<string, number>();
  const iossStatusEffects: string[] = [];

  const hasPreferentialRate = (line: PreparedLine): boolean => {
    if (!line.hs6 || !line.originCountry || !req.preferentialOriginProof) return false;
    const entry = getTariffEntry(pack, "EU", line.hs6, effectiveAt);
    const fta = entry?.ftaRates[line.originCountry];
    return Boolean(entry && fta && fta.ratePct < entry.mfnRatePct);
  };

  if (euLowValuePolicy?.appliesToBuyerTypes.includes(req.buyerType)) {
    const parcelIntrinsicInPolicyCurrency = convertMoney(
      subtotalAfterDiscount,
      currency,
      euLowValuePolicy.maxIntrinsicValue.currency,
      fxRates,
    );

    if (parcelIntrinsicInPolicyCurrency <= euLowValuePolicy.maxIntrinsicValue.amount) {
      const preferentialLines = prepared.filter(
        (l) => hasPreferentialRate(l) && !possibleExcise(l),
      );
      if (preferentialLines.length > 0 && req.euIossImport === undefined) {
        iossStatusEffects.push(
          `Lines ${preferentialLines.map((l) => l.id).join(", ")} qualify for a preferential rate. Outside IOSS they keep that rate; under IOSS they pay EUR 3 per item (Regulation (EU) 2026/382, Art. 2).`,
        );
      }
      // IOSS lines pay EUR 3 under Art. 2(a); other lines under Art. 2(b) unless they keep a
      // preferential rate.
      const dutiable = prepared.filter((l) => isIossLine(l) || !hasPreferentialRate(l));
      // Origin is part of an item only where the declaration's data requirements provide it
      // (2015/2446, Art. 1(61)). H6/H7 have no origin data element, but H7 is optional and is not
      // allowed for goods subject to prohibitions and restrictions or excise duties, which need H1
      // (2015/2446, Art. 143a as amended by 2026/1022, Art. 1(10); guidance section 6.2). The
      // inputs cannot show which declaration is used, so origin stays in the key (the higher,
      // H1 count) and a warning says when H6/H7 would give fewer items.
      const withOrigin = groupEuItems(dutiable, true);
      const withoutOrigin = groupEuItems(dutiable, false);
      if (withoutOrigin.length < withOrigin.length) {
        const merged = withoutOrigin
          .filter((g) => new Set(g.lines.map((l) => l.originCountry)).size > 1)
          .flatMap((g) => g.lines.map((l) => l.id));
        unknowns.push({
          code: "EU_ITEM_GROUPING_ASSUMED_H1",
          field: "items",
          severity: "warning",
          verification: "unverified",
          message: `Lines ${merged.join(", ")} share HS6 code and description but differ in origin. The quote counts them as separate items, as on an H1 declaration, which has origin and is required for goods subject to prohibitions and restrictions or excise duties. Declared on H6 or H7, which have no origin data element, they would form ${withOrigin.length - withoutOrigin.length} fewer item(s) for the EUR 3 duty and the Union handling fee.`,
        });
      }
      const perItemDuty = convertMoney(
        euLowValuePolicy.perItemDuty.amount,
        euLowValuePolicy.perItemDuty.currency,
        currency,
        fxRates,
      );
      for (const item of withOrigin) {
        euLowValueActive = true;
        const shares = shareOut(
          perItemDuty,
          item.lines.map((l) => l.customsValueNet),
        );
        item.lines.forEach((l, i) => {
          euLowValueDutyByLine.set(l.id, shares[i] ?? 0);
        });
        trace.push({
          step: "eu_low_value_duty",
          ruleId: euLowValuePolicy.id,
          description: `EU distance sale <= EUR 150${item.lines.every(isIossLine) ? " (IOSS)" : ""}: EUR 3 customs duty for one item (lines ${item.lines.map((l) => l.id).join(", ")}). Items are grouped by HS6 code, description and origin (H1 assumption). The customs declaration may classify at a finer level, which can increase the item count.`,
          citation: euLowValuePolicy.citation,
          sourceUrl: euLowValuePolicy.sourceUrl,
          effectiveFrom: euLowValuePolicy.effectiveFrom,
          effectiveTo: euLowValuePolicy.effectiveTo,
        });
      }
    }
  }

  // An IOSS importation is exempt from import VAT (Directive 2006/112/EC, Art. 143(1)(ca)); VAT
  // is due on the sale instead, collected at checkout and declared in the IOSS return (guidance
  // section 9.2.1). IOSS only covers distance sales in consignments up to EUR 150 (Art. 369l);
  // above that the standard procedure applies (section 9.2.3).
  const iossLines = prepared.filter(isIossLine);
  const iossExemptImport = iossLines.length > 0;

  if (handlingFeePolicy?.appliesToBuyerTypes.includes(req.buyerType)) {
    const perItemFee = convertMoney(
      handlingFeePolicy.perItemFee.amount,
      handlingFeePolicy.perItemFee.currency,
      currency,
      fxRates,
    );
    const euItems = groupEuItems(prepared, true);
    unionHandlingFee = perItemFee * euItems.length;
    for (const item of euItems) {
      const shares = shareOut(
        perItemFee,
        item.lines.map((l) => l.customsValueNet),
      );
      item.lines.forEach((l, i) => {
        handlingFeeByLine.set(l.id, shares[i] ?? 0);
      });
    }
    trace.push({
      step: "eu_union_handling_fee",
      ruleId: handlingFeePolicy.id,
      description: `EU distance sale: Union handling fee of EUR 2 per item x ${euItems.length} item(s), grouped by HS6 code, description and origin.`,
      citation: handlingFeePolicy.citation,
      sourceUrl: handlingFeePolicy.sourceUrl,
      effectiveFrom: handlingFeePolicy.effectiveFrom,
      effectiveTo: handlingFeePolicy.effectiveTo,
    });

    if (iossExemptImport) {
      trace.push({
        step: "eu_union_handling_fee_vat",
        description: `IOSS import: the importation is exempt from VAT, so no import VAT is due on the Union handling fee. Where the fee is charged to the consumer at the moment of sale, it forms part of the taxable amount declared in the IOSS VAT return. Under IOSS the IOSS holder or its indirect representative declares the goods and pays the fee to customs (guidance section 6.4); the request does not say whether or when the fee is passed on to the consumer. The quote assumes it follows the Incoterm: ${req.incoterms === "DDP" ? "under DDP it is charged at checkout, so it is included in the IOSS sales VAT base" : "under DAP it is not charged at the moment of sale, so it is left out of the IOSS sales VAT base; if the seller charges it at checkout, it belongs in that base"}.`,
        citation: `${COMMISSION_UHF_GUIDANCE}, sections 6.4 and 9.2.1; Directive 2006/112/EC, Art. 143(1)(ca)`,
        sourceUrl: COMMISSION_UHF_GUIDANCE_URL,
      });
    }
    if (iossLines.length < prepared.length) {
      trace.push({
        step: "eu_union_handling_fee_vat",
        description: `Union handling fee added to the import VAT base of ${iossExemptImport ? "the non-IOSS lines" : "each line"} as an incidental expense (Directive 2006/112/EC, Arts. 73, 78 first paragraph (b) and 86(1)(b)).`,
        citation: `${COMMISSION_UHF_GUIDANCE}, sections 9.2, 9.2.2 and 9.2.3`,
        sourceUrl: COMMISSION_UHF_GUIDANCE_URL,
      });
    }
  }

  // Whether the import uses IOSS decides where VAT is collected: as IOSS sales VAT at checkout,
  // or as import VAT on importation (on delivery under DAP).
  if (
    req.euIossImport === undefined &&
    withinIossLimit &&
    (destRule?.standardRatePct ?? 0) > 0 &&
    prepared.some((l) => !possibleExcise(l))
  ) {
    iossStatusEffects.push(
      "Under IOSS the importation is exempt from VAT and VAT on the sale is collected at checkout (salesVat); otherwise import VAT is due on importation (importTax), payable on delivery under DAP.",
    );
  }

  if (iossExemptImport) {
    trace.push({
      lineId: iossLines.length === 1 ? iossLines[0]?.id : undefined,
      step: "eu_sales_vat",
      description: `IOSS: the importation is exempt from VAT, so importTax is zero. VAT on the sale is reported as salesVat at the ${destRule?.iso2 ?? ""} rate, collected at checkout and declared in the IOSS VAT return; it is never due on delivery. Its base is the price of the goods and the shipping charged${req.incoterms === "DDP" ? ", plus the duty, the Union handling fee and any contractual brokerage charged at checkout. Brokerage is treated as an incidental expense charged by the supplier (Art. 78(b)); a repayment of expenditure incurred in the customer's name and entered in a suspense account is excluded (Art. 79(c)), which the request cannot show" : ""}.${
        iossLines.length < prepared.length
          ? ` Lines ${prepared
              .filter((l) => !isIossLine(l))
              .map((l) => l.id)
              .join(", ")} are not covered by IOSS and carry import VAT.`
          : ""
      }`,
      citation:
        "Directive 2006/112/EC, Arts. 73, 78, 79(c), 143(1)(ca), 369l and 369n; European Commission guidance of 5 October 2026, section 9.2.1",
      sourceUrl: VAT_DIRECTIVE_CONSOLIDATED_URL,
    });
  }

  if (iossStatusEffects.length > 0) {
    unknowns.push({
      code: "EU_IOSS_STATUS_UNKNOWN",
      field: "euIossImport",
      severity: "warning",
      verification: "unverified",
      message: `${iossStatusEffects.join(" ")} Assumed non-IOSS; pass euIossImport.`,
    });
  }

  // Step 3b: GB consignments of GBP 135 or less (intrinsic value). A business supply of such goods
  // is made in the UK (VATA 1994, s 7(5B)) and no VAT is chargeable on their importation
  // (s 37(A1)), so VAT is due on the sale, like IOSS sales VAT. The seller accounts for it and
  // must register (Sch 1A), unless the customer is UK VAT-registered and gives its number, in
  // which case the customer reverse-charges it (s 7AA). A consignment containing excise goods is
  // outside the rule (s 7(5B)(d)(i)); HS chapters 22 and 24 stand in for excise goods, as for IOSS.
  const isGbImport =
    !isDomestic && destRule?.iso2 === "GB" && effectiveAt >= GB_LOW_VALUE_START_DATE;
  const gbWithinLimit =
    isGbImport &&
    convertMoney(subtotalAfterDiscount, currency, "GBP", fxRates) <=
      GB_LOW_VALUE_MAX_INTRINSIC_GBP_MINOR;
  const gbExciseLines = gbWithinLimit ? prepared.filter(possibleExcise) : [];
  const gbLowValue = gbWithinLimit && gbExciseLines.length === 0;
  // The reverse charge needs a UK VAT number from the customer. Only its format can be checked,
  // against the GB checkoutBuyerIds pattern that /requirements also enforces; whether the number
  // is registered is not checked. A missing or malformed number leaves the sale B2C (HMRC).
  const gbBuyerVatNumber = req.buyerIdsProvided?.vat_number?.trim() || undefined;
  const gbVatNumberPattern = destRule?.checkoutBuyerIds.find(
    (id) => id.field === "vat_number",
  )?.pattern;
  const gbVatNumberWellFormed =
    gbBuyerVatNumber !== undefined &&
    gbVatNumberPattern !== undefined &&
    new RegExp(gbVatNumberPattern).test(gbBuyerVatNumber);
  const gbReverseCharge = gbLowValue && req.buyerType === "B2B" && gbVatNumberWellFormed;
  const gbSellerOwesVat = gbLowValue && !gbReverseCharge;
  // Contractual brokerage the seller charges at checkout under DDP: part of the sales VAT base.
  const gbBrokerageInBase =
    gbSellerOwesVat && req.incoterms === "DDP" && Boolean(req.carrierBrokerage?.contractual);

  if (gbExciseLines.length > 0) {
    unknowns.push({
      code: "GB_LOW_VALUE_EXCISE_ASSUMED",
      lineId: gbExciseLines.length === 1 ? gbExciseLines[0]?.id : undefined,
      field: "items",
      severity: "warning",
      verification: "unverified",
      message: `Lines ${gbExciseLines.map((l) => l.id).join(", ")} are in HS chapter 22 or 24 and may be goods subject to excise duty. A consignment that contains excise goods is outside the GBP 135 point-of-sale rule and the reverse charge (VATA 1994, ss 7(5B)(d)(i) and 7AA(1)(e)(i)), so the quote charges import VAT on importation for the whole consignment. If none of the goods are subject to excise duty, UK VAT is due on the sale instead and no import VAT is chargeable (s 37(A1)).`,
    });
  }

  if (gbLowValue && req.buyerType === "B2B" && !gbVatNumberWellFormed) {
    const missing = gbBuyerVatNumber === undefined;
    unknowns.push({
      code: missing ? "GB_B2B_VAT_NUMBER_NOT_PROVIDED" : "GB_B2B_VAT_NUMBER_INVALID",
      field: "buyerIdsProvided.vat_number",
      severity: "warning",
      verification: "unverified",
      message: `buyerType is B2B, but ${missing ? "no UK VAT registration number was provided (buyerIdsProvided.vat_number)" : `the VAT number provided ("${gbBuyerVatNumber}") does not match the GB format ${gbVatNumberPattern ?? "(no pattern loaded)"}`}. HMRC says a seller whose business customer does not give a valid UK VAT registration number treats the sale as business to consumer and accounts for the VAT, so the quote charges UK VAT on the sale. If the customer gives a valid UK VAT number, the customer accounts for the VAT by reverse charge (VATA 1994, s 7AA) and the seller charges none.`,
    });
  }

  if (gbSellerOwesVat && req.gbSellerVatRegistered !== true) {
    const stated = req.gbSellerVatRegistered === false;
    unknowns.push({
      code: "GB_SELLER_VAT_REGISTRATION_REQUIRED",
      field: "gbSellerVatRegistered",
      severity: stated ? "blocking" : "warning",
      verification: "unverified",
      message: `This GB consignment has an intrinsic value of GBP 135 or less. UK VAT is due on the sale, not on import: HMRC says the seller must register for UK VAT, charge the VAT and account for it (VATA 1994, s 7(5B) and Sch 1A; ${HMRC_OVERSEAS_GOODS}). No VAT is chargeable on the importation of these goods (s 37(A1)), and HMRC guidance describes no way for a carrier to account for this VAT on the seller's behalf. ${stated ? "The request says the seller is not registered for UK VAT." : "The request does not say whether the seller is registered for UK VAT; pass gbSellerVatRegistered: true if it is."}`,
    });
  }

  if (gbLowValue) {
    const assumptions =
      "The GBP 135 test converts the consignment value with the rule pack's FX snapshot, not the rate HMRC would use, which no source fetched for this rule prescribes. It assumes a direct sale (no online marketplace, which would be the deemed supplier under s 5A), a destination in Great Britain (not Northern Ireland), and no overseas postal-operator agreement to pay the import VAT (s 7(5B)(d)(ii)).";
    trace.push(
      gbReverseCharge
        ? {
            step: "gb_low_value_reverse_charge",
            description: `GB consignment with an intrinsic value of GBP 135 or less, sold to a business customer that gave a VAT number in the GB format: no VAT is chargeable on the importation (s 37(A1)), and if the customer is registered for UK VAT it accounts for the VAT on its own return by reverse charge (s 7AA). The quote checked only the number's format, not that it is registered; HMRC tells the seller to confirm it with the check a VAT number service. importTax and salesVat are zero. ${assumptions}`,
            citation: `Value Added Tax Act 1994, ss 7(5B), 7AA and 37(A1); ${HMRC_OVERSEAS_GOODS}; ${HMRC_DIRECT_SALES}`,
            sourceUrl: VATA_S7AA_URL,
          }
        : {
            step: "gb_low_value_sales_vat",
            description: `GB consignment with an intrinsic value of GBP 135 or less: the supply is made in the UK (s 7(5B)) and no VAT is chargeable on the importation (s 37(A1)), so importTax is zero. UK VAT on the sale is reported as salesVat at the rate on the goods, charged by the seller at checkout and accounted for on its UK VAT return; it is never due on delivery. Its base is the price of the goods and the shipping charged${gbBrokerageInBase ? ", plus the contractual brokerage charged at checkout under DDP" : ""}. The quote assumes the contract requires delivery to the customer, which makes the delivery charge part of a single supply of delivered goods (VAT Notice 700/24, s 2.2)${gbBrokerageInBase ? "; including brokerage as part of the consideration (s 19(2)) has no UK source specific to it" : ""}. ${assumptions}`,
            citation: `Value Added Tax Act 1994, ss 7(5B), 19(2) and 37(A1) and Sch 1A; ${HMRC_OVERSEAS_GOODS}; ${HMRC_NOTICE_700_24}, s 2.2`,
            sourceUrl: VATA_S7_URL,
          },
    );
  }

  // Step 4: Parcel-level duty & VAT de minimis checks (intrinsic / cif)
  let parcelDutyDeMinimis = false;
  let parcelVatDeMinimis = false;
  // Messages that state a destination's rules are unverified unless its page has claim-level
  // evidence for them.
  const destVerification =
    destRule && COUNTRY_EVIDENCE[destRule.iso2] ? {} : { verification: "unverified" as const };

  // A relief's conditions besides its amount: who may claim it and which goods it excludes.
  const excludedFromRelief = new Map<string, { reliefs: string[]; prefixes: string[] }>();
  const unclassifiedForRelief = new Set<string>();
  const reliefConditionsMet = (threshold: DeMinimisThreshold, name: string): boolean => {
    if (threshold.appliesToBuyerTypes && !threshold.appliesToBuyerTypes.includes(req.buyerType)) {
      return false;
    }
    const prefixes = threshold.excludedHsPrefixes ?? [];
    let met = true;
    for (const l of prepared) {
      if (prefixes.length > 0 && !l.hs6) unclassifiedForRelief.add(l.id);
      const hit = prefixes.filter((prefix) => l.hs6?.startsWith(prefix));
      if (hit.length === 0) continue;
      const entry = excludedFromRelief.get(l.id) ?? { reliefs: [], prefixes: [] };
      entry.reliefs.push(name);
      entry.prefixes.push(...hit);
      excludedFromRelief.set(l.id, entry);
      met = false;
    }
    return met;
  };
  const appliedReliefs: DeMinimisThreshold[] = [];

  const standardRateNotYetEffective = Boolean(
    destRule?.standardRateEffectiveFrom && effectiveAt < destRule.standardRateEffectiveFrom,
  );

  if (standardRateNotYetEffective && destRule) {
    unknowns.push({
      code: "HISTORICAL_RULES_NOT_MODELLED",
      field: "asOf",
      severity: "blocking",
      verification: "unverified",
      message: `The ${destRule.iso2} standard ${destRule.taxName} rate loaded (${destRule.standardRatePct}%) took effect on ${destRule.standardRateEffectiveFrom}, after the quote date (${effectiveAt}). Historical ${destRule.iso2} ${destRule.taxName} calculation before ${destRule.standardRateEffectiveFrom} is unsupported in this ruleset; ${destRule.taxName} was left at 0 and the landed total is incomplete.`,
    });
  }

  const isUndatedHistoricalRelief = (t: DeMinimisThreshold | null) =>
    Boolean(destRule && t && effectiveAt < destRule.readDate && !t.effectiveFrom && !t.effectiveTo);

  if (!isDomestic && destRule) {
    const rawDutyThreshold = activeThreshold(destRule.deMinimis.dutyRelief, effectiveAt);
    const rawVatThreshold = activeThreshold(destRule.deMinimis.vatRelief, effectiveAt);
    const dutyThresholdUndated = isUndatedHistoricalRelief(rawDutyThreshold);
    const vatThresholdUndated = isUndatedHistoricalRelief(rawVatThreshold);
    if (dutyThresholdUndated || vatThresholdUndated) {
      unknowns.push({
        code: "HISTORICAL_RULES_NOT_MODELLED",
        field: "asOf",
        severity: standardRateNotYetEffective ? "blocking" : "warning",
        verification: "unverified",
        message: `The quote date (${effectiveAt}) is earlier than the ${destRule.iso2} rules loaded (${destRule.readDate}), and historical ${destRule.iso2} de minimis thresholds are not dated in this ruleset. Undated de minimis reliefs were not applied; verify the rules in force on ${effectiveAt}.`,
      });
    }
    const dutyThreshold = dutyThresholdUndated ? null : rawDutyThreshold;
    if (
      dutyThreshold &&
      !euLowValueActive &&
      dutyThreshold.basis !== "tax_amount" &&
      reliefConditionsMet(dutyThreshold, "duty")
    ) {
      const basisVal =
        dutyThreshold.basis === "cif"
          ? subtotalAfterDiscount + totalShipping
          : subtotalAfterDiscount;
      const basisConverted = convertMoney(basisVal, currency, dutyThreshold.currency, fxRates);
      if (basisConverted <= dutyThreshold.amount) {
        parcelDutyDeMinimis = true;
        appliedReliefs.push(dutyThreshold);
        const dutyConditional =
          Boolean(dutyThreshold.requiresPersonalUse) ||
          (Boolean(dutyThreshold.excludedHsPrefixes) && unclassifiedForRelief.size > 0);
        trace.push({
          step: "duty_de_minimis",
          description: `Parcel value is within ${destRule.iso2} duty de minimis (${dutyThreshold.basis}).${dutyThreshold.requiresPersonalUse ? " Conditional on customs accepting the consignment as a personal import for own use in a reasonable quantity." : ""}${dutyThreshold.excludedHsPrefixes && unclassifiedForRelief.size > 0 ? " Conditional on unclassified lines not containing excluded goods." : ""}`,
          sourceUrl: destRule.sourceUrl,
          readDate: destRule.readDate,
          ...(dutyConditional ? { verification: "unverified" as const } : {}),
        });
      }
    }

    const vatThreshold = vatThresholdUndated ? null : rawVatThreshold;
    if (
      vatThreshold &&
      vatThreshold.basis !== "tax_amount" &&
      reliefConditionsMet(vatThreshold, destRule.taxName)
    ) {
      const basisVal =
        vatThreshold.basis === "cif"
          ? subtotalAfterDiscount + totalShipping
          : subtotalAfterDiscount;
      const basisConverted = convertMoney(basisVal, currency, vatThreshold.currency, fxRates);
      if (basisConverted <= vatThreshold.amount) {
        parcelVatDeMinimis = true;
        appliedReliefs.push(vatThreshold);
        trace.push({
          step: "vat_de_minimis",
          description: `Parcel value is within ${destRule.iso2} ${destRule.taxName} de minimis (${vatThreshold.basis}).${vatThreshold.requiresPersonalUse ? " Conditional on customs accepting the consignment as a personal import for own use in a reasonable quantity." : ""}`,
          sourceUrl: destRule.sourceUrl,
          readDate: destRule.readDate,
        });
      }
    }

    if (excludedFromRelief.size > 0) {
      const entries = [...excludedFromRelief.values()];
      const reliefs = [...new Set(entries.flatMap((e) => e.reliefs))].join(" and ");
      const prefixes = [...new Set(entries.flatMap((e) => e.prefixes))].join(", ");
      unknowns.push({
        code: "DE_MINIMIS_EXCLUDED_GOODS",
        field: "items",
        severity: "warning",
        ...destVerification,
        message: `Lines ${[...excludedFromRelief.keys()].join(", ")} have HS codes under ${prefixes}, which may hold goods the ${destRule.iso2} ${reliefs} low-value relief excludes. No ${reliefs} relief was applied to this consignment; check the goods and whether the rest of the consignment still qualifies.`,
      });
    }

    const unclassified = [...unclassifiedForRelief].filter((id) => !excludedFromRelief.has(id));
    if (unclassified.length > 0 && appliedReliefs.some((t) => t.excludedHsPrefixes)) {
      unknowns.push({
        code: "DE_MINIMIS_EXCLUSION_NOT_EVALUATED",
        field: "items",
        severity: "warning",
        ...destVerification,
        message: `Lines ${unclassified.join(", ")} have no HS code, so the quote could not check them against the goods the ${destRule.iso2} low-value relief excludes. The relief was applied; it does not apply if these lines hold excluded goods.`,
      });
    }

    if (effectiveDiscount > 0 && appliedReliefs.some((t) => t.someDiscountsNotDeducted)) {
      unknowns.push({
        code: "DE_MINIMIS_DISCOUNT_MAY_NOT_COUNT",
        field: "discount",
        severity: "warning",
        ...destVerification,
        message: `The quote deducted the discount before testing the ${destRule.iso2} low-value relief. ${destRule.iso2} does not deduct some discounts (for example vouchers, loyalty points or compensation for an earlier order) from the value it tests; if this discount is one of them, the value before the discount counts and the relief applied here may not apply.`,
      });
    }

    if (appliedReliefs.some((t) => t.requiresPersonalUse)) {
      unknowns.push({
        code: "DE_MINIMIS_PERSONAL_USE_NOT_EVALUATED",
        field: "items",
        severity: "warning",
        ...destVerification,
        message: `${destRule.iso2} low-value relief applies only to personal imports for own use in a reasonable quantity, not commercial imports. The quote used buyerType B2C as a stand-in and did not verify personal-use eligibility or quantity; if customs treats the consignment as commercial (for example because of high item quantities), the relief applied here does not apply.`,
      });
    }

    const appliedWindows = appliedReliefs.flatMap((t) =>
      t.aggregatesShipmentsWithinHours ? [t.aggregatesShipmentsWithinHours] : [],
    );
    if (appliedWindows.length > 0) {
      unknowns.push({
        code: "SPLIT_CONSIGNMENT_NOT_EVALUATED",
        field: "items",
        severity: "warning",
        ...destVerification,
        message: `${destRule.iso2} treats packages sent by the same supplier to the same importer up to ${Math.max(...appliedWindows)} hours apart as one consignment and taxes their combined value. The quote sees this shipment only: if other packages to this buyer were or will be sent within that window, the relief applied here may not apply.`,
      });
    }
  }

  // Contractual brokerage the seller collects at checkout under DDP is part of the IOSS sales VAT
  // base (Art. 78(b)), and of the GB sales VAT base; spread it over the lines by customs value.
  const brokerageAtCheckout =
    (iossExemptImport || gbBrokerageInBase) &&
    req.incoterms === "DDP" &&
    req.carrierBrokerage?.contractual
      ? convertMoney(
          req.carrierBrokerage.contractual.amount,
          req.carrierBrokerage.contractual.currency,
          currency,
          fxRates,
        )
      : 0;
  const brokerageShares = shareOut(
    brokerageAtCheckout,
    prepared.map((l) => l.customsValueNet),
  );

  // Step 5: Compute per-line duty and import tax
  const lineOutputs: QuoteLineOutput[] = [];
  const taxRateOverridden = new Set<string>();
  let importBaseLines = 0;
  let domesticGrossLines = 0;
  let vatTaxAmountWaived = false;

  for (let i = 0; i < prepared.length; i++) {
    const line = prepared[i];
    const rawItem = req.items[i];
    if (!line || !rawItem) continue;

    let nationalCode = line.nationalCode;
    let dutyRatePct: number | null = 0;
    let dutyMethod: QuoteLineOutput["dutyMethod"] = "domestic";
    let lineDuty = 0;

    if (isDomestic) {
      dutyRatePct = 0;
      dutyMethod = "domestic";
      lineDuty = 0;
    } else if (euLowValueDutyByLine.has(line.id)) {
      dutyRatePct = null;
      dutyMethod = "eu_low_value_per_item";
      lineDuty = euLowValueDutyByLine.get(line.id) ?? 0;
      if (line.hs6 && destRule?.tariffJurisdiction) {
        const entry = getTariffEntry(pack, destRule.tariffJurisdiction, line.hs6, effectiveAt);
        if (entry) {
          nationalCode = entry.nationalCode;
        } else {
          unknowns.push({
            code: "MISSING_TARIFF_CELL",
            lineId: line.id,
            field: "hs6",
            message: `HS6 ${line.hs6} not found in ${destRule.tariffJurisdiction} tariff schedule effective ${effectiveAt}. The EUR 3 per-item duty was applied, but the code and any preferential rate that would replace it outside IOSS could not be checked.`,
            severity: "warning",
            verification: "unverified",
          });
        }
      }
    } else if (parcelDutyDeMinimis) {
      dutyRatePct = 0;
      dutyMethod = "de_minimis_relief";
      lineDuty = 0;
      if (line.hs6 && destRule?.tariffJurisdiction) {
        const entry = getTariffEntry(pack, destRule.tariffJurisdiction, line.hs6, effectiveAt);
        if (entry) {
          nationalCode = entry.nationalCode;
        }
      }
    } else if (!destRule?.tariffJurisdiction || !line.hs6) {
      dutyRatePct = null;
      dutyMethod = "unknown";
      lineDuty = 0;
      if (destRule && !destRule.tariffJurisdiction) {
        unknowns.push({
          code: "UNSUPPORTED_TARIFF_JURISDICTION",
          lineId: line.id,
          message: `No full tariff schedule loaded for ${destRule.iso2}; duty rate could not be calculated.`,
          severity: "warning",
        });
      }
    } else {
      const tariffEntry = getTariffEntry(pack, destRule.tariffJurisdiction, line.hs6, effectiveAt);
      if (!tariffEntry) {
        dutyRatePct = null;
        dutyMethod = "unknown";
        lineDuty = 0;
        unknowns.push({
          code: "MISSING_TARIFF_CELL",
          lineId: line.id,
          field: "hs6",
          message: `HS6 ${line.hs6} not found in ${destRule.tariffJurisdiction} tariff schedule effective ${effectiveAt}.`,
          severity: "warning",
        });
      } else {
        nationalCode = tariffEntry.nationalCode;
        let baseRate = tariffEntry.mfnRatePct;
        dutyMethod = "mfn";

        if (line.originCountry && req.preferentialOriginProof) {
          const fta = tariffEntry.ftaRates[line.originCountry];
          if (fta && fta.ratePct < baseRate) {
            baseRate = fta.ratePct;
            dutyMethod = "fta";
            trace.push({
              step: "tariff_fta",
              lineId: line.id,
              description: `Applied ${fta.program} preferential duty rate ${fta.ratePct}% for origin ${line.originCountry} on HS6 ${line.hs6}.`,
              sourceUrl: tariffEntry.sourceUrl,
              readDate: tariffEntry.readDate,
              effectiveFrom: tariffEntry.effectiveFrom,
              effectiveTo: tariffEntry.effectiveTo,
            });
          } else {
            trace.push({
              step: "tariff_mfn",
              lineId: line.id,
              description: `Applied ${destRule.tariffJurisdiction} MFN duty rate ${baseRate}% on HS6 ${line.hs6}.`,
              sourceUrl: tariffEntry.sourceUrl,
              readDate: tariffEntry.readDate,
              effectiveFrom: tariffEntry.effectiveFrom,
              effectiveTo: tariffEntry.effectiveTo,
            });
          }
        } else {
          trace.push({
            step: "tariff_mfn",
            lineId: line.id,
            description: `Applied ${destRule.tariffJurisdiction} MFN duty rate ${baseRate}% on HS6 ${line.hs6}.`,
            sourceUrl: tariffEntry.sourceUrl,
            readDate: tariffEntry.readDate,
            effectiveFrom: tariffEntry.effectiveFrom,
            effectiveTo: tariffEntry.effectiveTo,
          });
        }

        let effectiveRate = baseRate;

        // US Chapter 99 stacking
        if (destRule.tariffJurisdiction === "US") {
          if (!line.originCountry) {
            unknowns.push({
              code: "US_CH99_ORIGIN_REQUIRED",
              lineId: line.id,
              field: "originCountry",
              message: `US Chapter 99 origin surcharges cannot be evaluated for line ${line.id} without originCountry.`,
              severity: "blocking",
            });
          } else {
            const ch99Rules = getActiveUsCh99Rules(pack, line.originCountry, line.hs6, effectiveAt);
            if (ch99Rules.length > 0) {
              const overrides = ch99Rules.filter((r) => r.stackMode === "override");
              const adds = ch99Rules.filter((r) => r.stackMode === "add");
              const caps = ch99Rules.filter((r) => r.stackMode === "cap_total");

              for (const r of overrides) {
                effectiveRate = r.ratePct;
                trace.push({
                  step: "us_ch99_override",
                  lineId: line.id,
                  ruleId: r.id,
                  description: `Applied US Chapter 99 override (${r.heading}): ${r.ratePct}% (${r.title}).`,
                  citation: r.citation,
                  sourceUrl: r.sourceUrl,
                  readDate: r.readDate,
                  effectiveFrom: r.effectiveFrom,
                  effectiveTo: r.effectiveTo,
                });
              }

              for (const r of adds) {
                effectiveRate = Number((effectiveRate + r.ratePct).toFixed(4));
                trace.push({
                  step: "us_ch99_add",
                  lineId: line.id,
                  ruleId: r.id,
                  description: `Stacked US Chapter 99 surcharge (${r.heading}): +${r.ratePct}% (${r.title}).`,
                  citation: r.citation,
                  sourceUrl: r.sourceUrl,
                  readDate: r.readDate,
                  effectiveFrom: r.effectiveFrom,
                  effectiveTo: r.effectiveTo,
                });
              }

              for (const r of caps) {
                if (effectiveRate > r.ratePct) {
                  effectiveRate = r.ratePct;
                }
                trace.push({
                  step: "us_ch99_cap_total",
                  lineId: line.id,
                  ruleId: r.id,
                  description: `Applied US Chapter 99 total duty cap (${r.heading}): capped at ${r.ratePct}% (${r.title}).`,
                  citation: r.citation,
                  sourceUrl: r.sourceUrl,
                  readDate: r.readDate,
                  effectiveFrom: r.effectiveFrom,
                  effectiveTo: r.effectiveTo,
                });
              }

              dutyMethod = "ch99_stacked";
            }
          }
        }

        dutyRatePct = effectiveRate;
        const dutyValuationBase =
          destRule.valuationBase === "fob_plus_duty" || destRule.valuationBase === "goods_only"
            ? line.customsValueNet
            : line.customsValueNet + line.allocatedShipping;

        lineDuty = percentOf(dutyValuationBase, effectiveRate);
      }
    }

    // Import VAT / GST
    let importTaxRatePct = standardRateNotYetEffective ? 0 : (destRule?.standardRatePct ?? 0);
    if (rawItem.vertical && destRule) {
      const vPack = getVerticalPack(rawItem.vertical);
      const override = vPack?.taxOverride?.(rawItem, destContext);
      if (override) {
        importTaxRatePct = override.ratePct;
        taxRateOverridden.add(line.id);
        trace.push({
          step: "vertical_tax_override",
          lineId: line.id,
          description: `Vertical tax override: ${override.ratePct}% (${override.reason}).`,
          citation: override.citation,
          sourceUrl: override.sourceUrl,
        });
      }
    }

    let lineImportTax = 0;
    let lineSalesVat = 0;
    if (destRule && !parcelVatDeMinimis && importTaxRatePct > 0) {
      if (isDomestic && rawItem.taxMode === "gross") {
        // Domestic gross price already includes local VAT
        domesticGrossLines++;
        lineImportTax = 0;
      } else if (isIossLine(line)) {
        // VAT on the sale, not on the importation: the consideration charged to the customer
        // (Directive 2006/112/EC, Arts. 73 and 78). Under DDP the duty, the handling fee and any
        // contractual brokerage are charged at checkout, so they are part of it (guidance 9.2.1).
        const chargedAtCheckout =
          req.incoterms === "DDP"
            ? lineDuty + (handlingFeeByLine.get(line.id) ?? 0) + (brokerageShares[i] ?? 0)
            : 0;
        lineSalesVat = percentOf(
          line.customsValueNet + line.allocatedShipping + chargedAtCheckout,
          importTaxRatePct,
        );
      } else if (gbLowValue) {
        // VAT on the supply, not on the importation (VATA 1994, ss 7(5B) and 37(A1)). Under a
        // reverse charge the customer accounts for it (s 7AA), so the seller collects none.
        if (gbSellerOwesVat) {
          lineSalesVat = percentOf(
            line.customsValueNet + line.allocatedShipping + (brokerageShares[i] ?? 0),
            importTaxRatePct,
          );
        }
      } else {
        importBaseLines++;
        let taxBase: number;
        switch (destRule.valuationBase) {
          case "cif_plus_duty":
            taxBase = line.customsValueNet + line.allocatedShipping + lineDuty;
            break;
          case "fob_plus_duty":
            taxBase = line.customsValueNet + lineDuty;
            break;
          case "cif":
            taxBase = line.customsValueNet + line.allocatedShipping;
            break;
          case "goods_only":
            taxBase = line.customsValueNet;
            break;
        }
        taxBase += handlingFeeByLine.get(line.id) ?? 0;
        lineImportTax = percentOf(taxBase, importTaxRatePct);
      }
    }

    lineOutputs.push({
      id: line.id,
      hs6: line.hs6,
      nationalCode,
      originCountry: line.originCountry,
      quantity: line.quantity,
      unitNet: money(line.unitNet, currency),
      subtotal: money(line.subtotal, currency),
      originVatStripped: money(line.originVatStripped, currency),
      discount: money(line.discount, currency),
      customsValueNet: money(line.customsValueNet, currency),
      allocatedShipping: money(line.allocatedShipping, currency),
      dutyRatePct,
      dutyMethod,
      duty: money(lineDuty, currency),
      importTaxRatePct,
      importTax: money(lineImportTax, currency),
      salesVat: money(lineSalesVat, currency),
      unionHandlingFee: money(handlingFeeByLine.get(line.id) ?? 0, currency),
      lineLandedTotal: money(0, currency),
    });
  }

  // Step 6: Parcel-level tax_amount de minimis (e.g., Switzerland CHF 5 minimum collection threshold)
  if (!isDomestic && destRule) {
    const rawDutyTaxAmount = activeThreshold(destRule.deMinimis.dutyRelief, effectiveAt);
    const dutyTaxAmountThreshold = isUndatedHistoricalRelief(rawDutyTaxAmount)
      ? null
      : rawDutyTaxAmount;
    if (dutyTaxAmountThreshold && dutyTaxAmountThreshold.basis === "tax_amount") {
      const totalDutyMinor = lineOutputs.reduce((acc, l) => acc + l.duty.amount, 0);
      if (totalDutyMinor > 0) {
        const dutyInThresholdCurr = convertMoney(
          totalDutyMinor,
          currency,
          dutyTaxAmountThreshold.currency,
          fxRates,
        );
        if (dutyInThresholdCurr <= dutyTaxAmountThreshold.amount) {
          for (const l of lineOutputs) {
            l.duty = money(0, currency);
            l.dutyMethod = "de_minimis_relief";
          }
          trace.push({
            step: "duty_tax_amount_de_minimis",
            description: `Total duty waived under ${destRule.iso2} minimum collection threshold.`,
            sourceUrl: destRule.sourceUrl,
            readDate: destRule.readDate,
          });
        }
      }
    }

    const rawVatTaxAmount = activeThreshold(destRule.deMinimis.vatRelief, effectiveAt);
    const vatTaxAmountThreshold = isUndatedHistoricalRelief(rawVatTaxAmount)
      ? null
      : rawVatTaxAmount;
    if (vatTaxAmountThreshold && vatTaxAmountThreshold.basis === "tax_amount") {
      const totalVatMinor = lineOutputs.reduce((acc, l) => acc + l.importTax.amount, 0);
      if (totalVatMinor > 0) {
        const vatInThresholdCurr = convertMoney(
          totalVatMinor,
          currency,
          vatTaxAmountThreshold.currency,
          fxRates,
        );
        if (vatInThresholdCurr <= vatTaxAmountThreshold.amount) {
          vatTaxAmountWaived = true;
          for (const l of lineOutputs) {
            l.importTax = money(0, currency);
          }
          trace.push({
            step: "vat_tax_amount_de_minimis",
            description: `Total ${destRule.taxName} waived under ${destRule.iso2} minimum collection threshold.`,
            sourceUrl: destRule.sourceUrl,
            readDate: destRule.readDate,
          });
        }
      }
    }
  }

  // The engine does not map goods to reduced VAT/GST rates; say so instead of silently
  // charging the standard rate where a reduced rate may apply to imported goods. Only lines
  // that still carry VAT after any minimum-collection waiver are named.
  const importReducedRates = (destRule?.reducedRates ?? []).filter((r) => r.appliesToImportGoods);
  const standardRateLines = lineOutputs.filter(
    (l) => !taxRateOverridden.has(l.id) && (l.importTax.amount > 0 || l.salesVat.amount > 0),
  );
  if (destRule && standardRateLines.length > 0 && importReducedRates.length > 0) {
    const historicalReducedScope = effectiveAt < destRule.readDate;
    unknowns.push({
      code: "REDUCED_VAT_RATE_NOT_EVALUATED",
      field: "items",
      severity: "warning",
      verification: "unverified",
      message: historicalReducedScope
        ? `Lines ${standardRateLines.map((l) => l.id).join(", ")} were charged ${destRule.taxName} at the ${destRule.iso2} standard rate (${destRule.standardRatePct}%). Historical reduced-rate scopes in force on ${effectiveAt} are not modelled (this ruleset snapshot is from ${destRule.readDate}); check official ${destRule.iso2} reduced rates in force on ${effectiveAt}.`
        : `Lines ${standardRateLines.map((l) => l.id).join(", ")} were charged ${destRule.taxName} at the ${destRule.iso2} standard rate (${destRule.standardRatePct}%). ${destRule.iso2} also has reduced rates for imported goods that the quote does not evaluate: ${importReducedRates.map((r) => `${r.ratePct}% (${r.scope})`).join("; ")}. Check whether one applies to these goods.`,
    });
  }

  // Import taxes the engine does not compute, unless an applied relief exempts the consignment
  // from all of them.
  if (
    destRule?.otherImportTaxes &&
    !isDomestic &&
    !appliedReliefs.some((t) => t.coversOtherImportTaxes)
  ) {
    unknowns.push({
      code: "OTHER_IMPORT_TAXES_NOT_EVALUATED",
      field: "items",
      severity: "warning",
      ...destVerification,
      message: `${destRule.iso2} may also levy ${destRule.otherImportTaxes.join(" and ")} on these goods. The quote does not compute it, and where those taxes enter the ${destRule.taxName} base, omitting them can also understate ${destRule.taxName} as well as total landed cost.`,
    });
  }

  for (const l of lineOutputs) {
    l.lineLandedTotal = money(
      l.customsValueNet.amount +
        l.allocatedShipping.amount +
        l.duty.amount +
        l.importTax.amount +
        l.salesVat.amount +
        l.unionHandlingFee.amount,
      currency,
    );
  }

  // Step 7: Carrier brokerage 3-tier certainty separation
  let brokerageContractualMinor = 0;
  let carrierBrokerageOut: CarrierBrokerageOutput | undefined;

  if (req.carrierBrokerage) {
    const contractual = req.carrierBrokerage.contractual
      ? money(
          convertMoney(
            req.carrierBrokerage.contractual.amount,
            req.carrierBrokerage.contractual.currency,
            currency,
            fxRates,
          ),
          currency,
        )
      : null;

    brokerageContractualMinor = contractual?.amount ?? 0;

    const observedVariable = req.carrierBrokerage.observedVariable
      ? {
          min: money(
            convertMoney(
              req.carrierBrokerage.observedVariable.min.amount,
              req.carrierBrokerage.observedVariable.min.currency,
              currency,
              fxRates,
            ),
            currency,
          ),
          max: money(
            convertMoney(
              req.carrierBrokerage.observedVariable.max.amount,
              req.carrierBrokerage.observedVariable.max.currency,
              currency,
              fxRates,
            ),
            currency,
          ),
          median: money(
            convertMoney(
              req.carrierBrokerage.observedVariable.median.amount,
              req.carrierBrokerage.observedVariable.median.currency,
              currency,
              fxRates,
            ),
            currency,
          ),
          sampleSize: req.carrierBrokerage.observedVariable.sampleSize,
        }
      : null;

    const contingent = (req.carrierBrokerage.contingent ?? []).map((c) => ({
      code: c.code,
      description: c.description,
      amount: money(convertMoney(c.amount.amount, c.amount.currency, currency, fxRates), currency),
    }));

    carrierBrokerageOut = {
      contractual,
      observedVariable,
      contingent,
    };
  }

  // Step 8: Aggregate totals & Incoterms split
  const totalDuty = lineOutputs.reduce((acc, l) => acc + l.duty.amount, 0);
  const totalImportTax = lineOutputs.reduce((acc, l) => acc + l.importTax.amount, 0);
  // Sales VAT (EU IOSS, GB low-value consignments) is collected by the seller at checkout under any
  // Incoterm, never on delivery.
  const totalSalesVat = lineOutputs.reduce((acc, l) => acc + l.salesVat.amount, 0);

  const importCharges = totalDuty + unionHandlingFee + totalImportTax + brokerageContractualMinor;
  const goodsAndShipping = subtotalAfterDiscount + totalShipping;

  const checkoutTotal =
    (req.incoterms === "DDP" ? goodsAndShipping + importCharges : goodsAndShipping) + totalSalesVat;
  const dueOnDelivery = req.incoterms === "DDP" ? 0 : importCharges;
  const landedTotal = checkoutTotal + dueOnDelivery;

  const collectedAtCheckout = ["goods", "shipping"];
  if (totalSalesVat > 0) collectedAtCheckout.push("sales_vat");
  const expectedAtImport: string[] = [];

  if (req.incoterms === "DDP") {
    if (totalDuty > 0) collectedAtCheckout.push("duty");
    if (unionHandlingFee > 0) collectedAtCheckout.push("union_handling_fee");
    if (totalImportTax > 0) collectedAtCheckout.push("import_tax");
    if (brokerageContractualMinor > 0) collectedAtCheckout.push("brokerage_contractual");
  } else {
    if (totalDuty > 0) expectedAtImport.push("duty");
    if (unionHandlingFee > 0) expectedAtImport.push("union_handling_fee");
    if (totalImportTax > 0) expectedAtImport.push("import_tax");
    if (brokerageContractualMinor > 0) expectedAtImport.push("brokerage_contractual");
  }

  // Name the base actually used: VAT on the sale (IOSS, GB low-value), VAT de minimis relief,
  // or domestic/intra-EU gross pricing do not use the import valuation base.
  const salesVatLines = prepared.filter((l) => isIossLine(l) || gbSellerOwesVat).length;
  const vatBaseSummary = gbReverseCharge
    ? "reverse-charged by the customer under VATA 1994, s 7AA, no import VAT"
    : vatTaxAmountWaived
      ? "waived under VAT minimum collection threshold, no import VAT"
      : parcelVatDeMinimis
        ? "exempt under VAT de minimis relief, no import VAT"
        : domesticGrossLines === prepared.length && prepared.length > 0
          ? "domestic/intra-EU gross price assumed to include local VAT, no import VAT"
          : salesVatLines === prepared.length && prepared.length > 0
            ? "charged as VAT on the sale (salesVat, base in the eu_sales_vat or gb_low_value_sales_vat step), no import VAT"
            : importBaseLines === 0
              ? "no import VAT charged"
              : isDomestic
                ? domesticGrossLines > 0
                  ? `domestic/intra-EU gross lines assumed to include local VAT; engine-estimated base for net lines: ${destRule?.valuationBase}`
                  : `domestic/intra-EU engine-estimated base: ${destRule?.valuationBase}`
                : salesVatLines > 0
                  ? `VAT on the sale for IOSS lines; estimated import VAT base for the others: ${destRule?.valuationBase}`
                  : `estimated import base: ${destRule?.valuationBase}`;
  if (destRule) {
    if (standardRateNotYetEffective) {
      trace.push({
        step: "destination_tax_summary",
        description: `Historical ${destRule.name} (${destRule.iso2}) ${destRule.taxName} calculation for ${effectiveAt} is unsupported: the loaded ${destRule.standardRatePct}% rate took effect on ${destRule.standardRateEffectiveFrom}.`,
        readDate: destRule.readDate,
        verification: "unverified",
      });
    } else {
      trace.push({
        step: "destination_tax_summary",
        description: `Evaluated ${destRule.name} (${destRule.iso2}) ${destRule.taxName} (${destRule.standardRatePct}%, ${vatBaseSummary}) under ${req.incoterms}.`,
        sourceUrl: destRule.sourceUrl,
        readDate: destRule.readDate,
        ...(salesVatLines > 0 ||
        gbReverseCharge ||
        vatTaxAmountWaived ||
        isDomestic ||
        importBaseLines === 0
          ? { verification: "unverified" as const }
          : {}),
      });
    }
  }

  return {
    basis: "estimate",
    rulesetVersion: pack.manifest.rulesetVersion,
    effectiveAt,
    knownAt: pack.manifest.knownAt,
    incoterms: req.incoterms,
    buyerType: req.buyerType,
    currency,
    lines: lineOutputs,
    totals: {
      subtotalBeforeDiscount: money(subtotalBeforeDiscount, currency),
      discount: money(effectiveDiscount, currency),
      subtotal: money(subtotalAfterDiscount, currency),
      originVatStripped: money(totalOriginVatStripped, currency),
      shipping: money(totalShipping, currency),
      duty: money(totalDuty, currency),
      unionHandlingFee: money(unionHandlingFee, currency),
      importTax: money(totalImportTax, currency),
      salesVat: money(totalSalesVat, currency),
      brokerageContractual: money(brokerageContractualMinor, currency),
      checkoutTotal: money(checkoutTotal, currency),
      dueOnDelivery: money(dueOnDelivery, currency),
      landedTotal: money(landedTotal, currency),
    },
    collection: {
      collectedAtCheckout,
      expectedAtImport,
      payer: req.incoterms === "DDP" ? "merchant" : "buyer",
      ...(iossExemptImport && req.incoterms !== "DDP" && totalDuty + unionHandlingFee > 0
        ? {
            assumptions: [
              "Under IOSS the IOSS holder or its indirect representative declares the goods (Commission guidance of 5 October 2026, section 6.4), and the debtor of the customs debt pays the Union handling fee (Regulation (EU) 2026/2108, Art. 20(5)). The quote assumes, from the DAP Incoterm, that the duty and the fee are passed on to the buyer on delivery; the request does not establish who bears them or when. This statement is unverified.",
            ],
          }
        : {}),
    },
    ...(carrierBrokerageOut ? { carrierBrokerage: carrierBrokerageOut } : {}),
    // No trace step carries claim-level evidence yet, so every step is labelled unverified.
    trace: trace.map((t) => ({ ...t, verification: "unverified" as const })),
    unknowns,
  };
}

interface EuItem {
  key: string;
  lines: PreparedLine[];
}

/**
 * Groups lines into "items": goods sharing the same tariff classification, description and,
 * where the declaration's data requirements provide for it, origin (Regulation (EU) 2026/2108,
 * Art. 5(78); Delegated Regulation (EU) 2015/2446, Art. 1(61)). `withOrigin` is true for an H1
 * declaration, false for H6/H7, which have no origin data element. Classification is HS6 only.
 */
function groupEuItems(lines: readonly PreparedLine[], withOrigin: boolean): EuItem[] {
  const groups = new Map<string, PreparedLine[]>();
  for (const line of lines) {
    const key = [
      line.hs6 ?? `unclassified:${line.id}`,
      line.description ?? "",
      withOrigin ? (line.originCountry ?? "") : "",
    ].join("|");
    const existing = groups.get(key);
    if (existing) existing.push(line);
    else groups.set(key, [line]);
  }
  return [...groups].map(([key, groupLines]) => ({ key, lines: groupLines }));
}
