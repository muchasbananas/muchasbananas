import { COUNTRY_EVIDENCE } from "./evidence-pack.js";
import { evaluateGoodsRate, ruleClaims } from "./goods-rates.js";
import { convertMoney, money, percentOf, shareOut, stripIncludedVat } from "./money.js";
import {
  activeThreshold,
  getActiveHandlingFeePolicy,
  getActiveLowValuePolicy,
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
  type TariffJurisdiction,
  type TraceStep,
  type UnknownItem,
} from "./schemas.js";
import {
  nationalCodesOf,
  preferenceFor,
  type TariffContext,
  type TariffDuty,
  tariffDuty,
} from "./tariff-duty.js";
import { type DestinationContext, getVerticalPack } from "./verticals/index.js";
import { warn } from "./warnings.js";

/** IOSS covers consignments of an intrinsic value up to EUR 150 (Directive 2006/112/EC, Art. 369l). */
const IOSS_MAX_INTRINSIC_EUR_MINOR = 15000;

const COMMISSION_UHF_GUIDANCE =
  "European Commission, 'The temporary EUR 3 customs duty and the Union handling fee' (version of 5 October 2026)";
/** IOSS start: Directive (EU) 2017/2455, Art. 2, as amended by Council Decision (EU) 2020/1109, Art. 1. */
const IOSS_START_DATE = "2021-07-01";
/** Art. 2 of Regulation (EU) 2026/382: "until 1 July 2028"; whether that day is covered is unresolved. */
const LOW_VALUE_DUTY_AMBIGUOUS_DATE = "2028-07-01";
/** Origins named in USTR's proposed Section 301 actions of 3 December 2026 ("EU" for any member state). */
const PROPOSED_301_ORIGINS = new Set(["CH", "EU", "CN", "JP", "KR", "TW", "TH", "VN", "IN"]);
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
  /** Declarable national codes the line may be declared under in the destination tariff. */
  candidates: string[];
  /** Why the classification is unclear between `candidates`, when it is. */
  classificationNote: string | null;
  /** Whether a proof of preferential origin will be presented (line, else request). */
  originProof: boolean;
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
      ...warn("UNKNOWN_DESTINATION_COUNTRY", { iso2: req.destination.country }),
      field: "destination.country",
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
    let resolvedHs6: string | null = item.nationalCode?.slice(0, 6) ?? item.hs6 ?? null;
    let candidates: string[] = item.nationalCode ? [item.nationalCode] : [];
    let classificationNote: string | null = null;

    if (item.nationalCode && item.hs6 && item.hs6 !== item.nationalCode.slice(0, 6)) {
      unknowns.push({
        ...warn("NATIONAL_CODE_HS6_MISMATCH", {
          nationalCode: item.nationalCode,
          hs6: item.hs6,
        }),
        lineId: item.id,
        field: "nationalCode",
      });
    }

    if (!resolvedHs6 && item.vertical) {
      const vPack = getVerticalPack(item.vertical);
      if (vPack?.classify && item.verticalAttrs) {
        const classified = vPack.classify(item.verticalAttrs);
        resolvedHs6 = classified.hs6;
        const jur = destContext.tariffJurisdiction;
        const codes = jur ? classified.codes?.[jur] : undefined;
        if (codes) {
          candidates = codes;
          resolvedHs6 = codes[0]?.slice(0, 6) ?? resolvedHs6;
        }
        classificationNote = (jur && classified.unclear?.[jur]) || null;
        trace.push({
          step: "vertical_classify",
          lineId: item.id,
          ruleId: `vertical:${vPack.id}`,
          description: `Classified via vertical pack "${vPack.id}" (${classified.description ?? "eyewear"}) to ${
            candidates.length > 0
              ? `${jur} national code${candidates.length > 1 ? "s" : ""} ${candidates.join(", ")}`
              : `HS6 ${resolvedHs6}`
          }.`,
        });
      }
    }

    if (!resolvedHs6) {
      unknowns.push({
        ...warn("MISSING_HS6", { line: item.id }),
        lineId: item.id,
        field: "hs6",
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
          ...warn("HISTORICAL_RULES_NOT_MODELLED:origin_vat", {
            iso2: originRule.iso2,
            taxName: originRule.taxName,
            standardRatePct: originRule.standardRatePct,
            effectiveFrom: originRule.standardRateEffectiveFrom ?? "",
            effectiveAt,
          }),
          lineId: item.id,
          field: "asOf",
          verification: "unverified",
        });
      } else if (originVatRate === undefined) {
        unknowns.push({
          ...warn("MISSING_ORIGIN_VAT_RATE", { line: item.id, origin: req.origin.country }),
          lineId: item.id,
          field: "origin.originVatRate",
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
        ...warn("MISSING_ORIGIN_COUNTRY", { line: item.id }),
        lineId: item.id,
        field: "originCountry",
      });
    }

    prepared.push({
      id: item.id,
      hs6: resolvedHs6,
      description: item.description?.trim().toLowerCase() || null,
      candidates,
      classificationNote,
      originProof: item.preferentialOriginProof ?? req.preferentialOriginProof,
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

  const tariffContext = (jurisdiction: TariffJurisdiction): TariffContext => ({
    pack,
    jurisdiction,
    effectiveAt,
    shippedFrom: req.origin.country,
    isEuMember: (iso2: string) => getCountryRule(pack, iso2)?.tariffJurisdiction === "EU",
  });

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
      ...(isDomestic
        ? warn("EU_IOSS_NOT_AVAILABLE:domestic")
        : warn("EU_IOSS_NOT_AVAILABLE:non_eu")),
      field: "euIossImport",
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
    unknowns.push({ ...warn("EU_LOW_VALUE_END_DATE_AMBIGUOUS"), field: "asOf" });
  }

  if (req.euIossImport === true && isEuImport) {
    if (req.buyerType !== "B2C" || effectiveAt < IOSS_START_DATE || !withinIossLimit) {
      unknowns.push({
        ...(req.buyerType !== "B2C"
          ? warn("EU_IOSS_NOT_AVAILABLE:b2b")
          : effectiveAt < IOSS_START_DATE
            ? warn("EU_IOSS_NOT_AVAILABLE:before_start")
            : warn("EU_IOSS_NOT_AVAILABLE:over_limit")),
        field: "euIossImport",
      });
    } else {
      const excise = prepared.filter(possibleExcise);
      if (excise.length > 0) {
        unknowns.push({
          ...warn("EU_IOSS_EXCISE_ASSUMED", { lines: excise.map((l) => l.id).join(", ") }),
          lineId: excise.length === 1 ? excise[0]?.id : undefined,
          field: "items",
        });
      }
    }
  }

  let euLowValueActive = false;
  let unionHandlingFee = 0;
  const euLowValueDutyByLine = new Map<string, number>();
  const handlingFeeByLine = new Map<string, number>();
  // What depends on the IOSS status when the request does not give it: the duty of these lines,
  // and where VAT is collected.
  let iossStatusLines: string[] = [];
  let iossStatusVat = false;

  // A preference the quote can grant: proven origin, shipped directly (or, for SWITZ 1007, from
  // Switzerland). A preference that depends on an unchecked indirect route does not count here,
  // so such a line pays EUR 3 (PREFERENCE_INDIRECT_SHIPMENT explains it).
  const hasPreferentialRate = (line: PreparedLine): boolean => {
    if (!line.hs6) return false;
    const entry = getTariffEntry(pack, "EU", line.hs6, effectiveAt);
    return Boolean(entry && preferenceFor(entry, line, tariffContext("EU")).status === "applies");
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
        iossStatusLines = preferentialLines.map((l) => l.id);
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
          ...warn("EU_ITEM_GROUPING_ASSUMED_H1", {
            lines: merged.join(", "),
            fewer: withOrigin.length - withoutOrigin.length,
          }),
          field: "items",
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
    iossStatusVat = true;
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

  if (iossStatusLines.length > 0 || iossStatusVat) {
    const lines = iossStatusLines.join(", ");
    unknowns.push({
      ...(!iossStatusVat
        ? warn("EU_IOSS_STATUS_UNKNOWN:duty", { lines })
        : iossStatusLines.length > 0
          ? warn("EU_IOSS_STATUS_UNKNOWN:duty_and_vat", { lines })
          : warn("EU_IOSS_STATUS_UNKNOWN:vat")),
      field: "euIossImport",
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
      ...warn("GB_LOW_VALUE_EXCISE_ASSUMED", {
        lines: gbExciseLines.map((l) => l.id).join(", "),
        iso2: req.destination.country,
      }),
      lineId: gbExciseLines.length === 1 ? gbExciseLines[0]?.id : undefined,
      field: "items",
    });
  }

  if (gbLowValue && req.buyerType === "B2B" && !gbVatNumberWellFormed) {
    unknowns.push({
      ...(gbBuyerVatNumber === undefined
        ? warn("GB_B2B_VAT_NUMBER_NOT_PROVIDED", { iso2: req.destination.country })
        : warn("GB_B2B_VAT_NUMBER_INVALID", {
            iso2: req.destination.country,
            provided: gbBuyerVatNumber,
            pattern: gbVatNumberPattern ?? "(no pattern loaded)",
          })),
      field: "buyerIdsProvided.vat_number",
    });
  }

  if (gbSellerOwesVat && req.gbSellerVatRegistered !== true) {
    const params = { iso2: req.destination.country, guidance: HMRC_OVERSEAS_GOODS };
    unknowns.push({
      ...(req.gbSellerVatRegistered === false
        ? warn("GB_SELLER_VAT_REGISTRATION_REQUIRED:not_registered", params)
        : warn("GB_SELLER_VAT_REGISTRATION_REQUIRED:unstated", params)),
      field: "gbSellerVatRegistered",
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
      ...warn("HISTORICAL_RULES_NOT_MODELLED:dest_vat", {
        iso2: destRule.iso2,
        taxName: destRule.taxName,
        standardRatePct: destRule.standardRatePct,
        effectiveFrom: destRule.standardRateEffectiveFrom ?? "",
        effectiveAt,
      }),
      field: "asOf",
      verification: "unverified",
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
        ...(standardRateNotYetEffective
          ? warn("HISTORICAL_RULES_NOT_MODELLED:de_minimis_blocking", {
              effectiveAt,
              iso2: destRule.iso2,
              readDate: destRule.readDate,
            })
          : warn("HISTORICAL_RULES_NOT_MODELLED:de_minimis", {
              effectiveAt,
              iso2: destRule.iso2,
              readDate: destRule.readDate,
            })),
        field: "asOf",
        verification: "unverified",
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
        ...warn("DE_MINIMIS_EXCLUDED_GOODS", {
          lines: [...excludedFromRelief.keys()].join(", "),
          prefixes,
          iso2: destRule.iso2,
          reliefs,
        }),
        field: "items",
        ...(destVerification.verification ? { verification: destVerification.verification } : {}),
      });
    }

    const unclassified = [...unclassifiedForRelief].filter((id) => !excludedFromRelief.has(id));
    if (unclassified.length > 0 && appliedReliefs.some((t) => t.excludedHsPrefixes)) {
      unknowns.push({
        ...warn("DE_MINIMIS_EXCLUSION_NOT_EVALUATED", {
          lines: unclassified.join(", "),
          iso2: destRule.iso2,
        }),
        field: "items",
        ...(destVerification.verification ? { verification: destVerification.verification } : {}),
      });
    }

    if (effectiveDiscount > 0 && appliedReliefs.some((t) => t.someDiscountsNotDeducted)) {
      unknowns.push({
        ...warn("DE_MINIMIS_DISCOUNT_MAY_NOT_COUNT", {
          iso2: destRule.iso2,
        }),
        field: "discount",
        ...(destVerification.verification ? { verification: destVerification.verification } : {}),
      });
    }

    if (appliedReliefs.some((t) => t.requiresPersonalUse)) {
      unknowns.push({
        ...warn("DE_MINIMIS_PERSONAL_USE_NOT_EVALUATED", {
          iso2: destRule.iso2,
        }),
        field: "items",
        ...(destVerification.verification ? { verification: destVerification.verification } : {}),
      });
    }

    const appliedWindows = appliedReliefs.flatMap((t) =>
      t.aggregatesShipmentsWithinHours ? [t.aggregatesShipmentsWithinHours] : [],
    );
    if (appliedWindows.length > 0) {
      unknowns.push({
        ...warn("SPLIT_CONSIGNMENT_NOT_EVALUATED", {
          iso2: destRule.iso2,
          hours: Math.max(...appliedWindows),
        }),
        field: "items",
        ...(destVerification.verification ? { verification: destVerification.verification } : {}),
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
  /** Lines whose rate a vertical or a goods-rate rule decided: no generic reduced-rate warning. */
  const taxRateOverridden = new Set<string>();
  let importBaseLines = 0;
  let domesticGrossLines = 0;
  let vatTaxAmountWaived = false;

  for (let i = 0; i < prepared.length; i++) {
    const line = prepared[i];
    const rawItem = req.items[i];
    if (!line || !rawItem) continue;

    // The code to declare, when known: the one candidate, or the entry's only loaded code.
    const singleCode = (): string | null => {
      if (line.candidates.length > 0)
        return line.candidates.length === 1 ? (line.candidates[0] ?? null) : null;
      if (!line.hs6 || !destRule?.tariffJurisdiction) return null;
      const entry = getTariffEntry(pack, destRule.tariffJurisdiction, line.hs6, effectiveAt);
      const codes = entry ? nationalCodesOf(entry) : [];
      return codes.length === 1 ? (codes[0] ?? null) : null;
    };
    let nationalCode: string | null = null;
    let dutyRatePct: number | null = 0;
    let dutyMethod: QuoteLineOutput["dutyMethod"] = "domestic";
    let lineDuty = 0;
    let dutyRange: { min: number; max: number } | undefined;
    const dutyValuationBase =
      destRule?.valuationBase === "fob_plus_duty" || destRule?.valuationBase === "goods_only"
        ? line.customsValueNet
        : line.customsValueNet + line.allocatedShipping;

    if (!isDomestic && line.candidates.length > 1) {
      unknowns.push({
        ...warn("CLASSIFICATION_UNCLEAR", {
          line: line.id,
          candidates: line.candidates.join(" or "),
          jurisdiction: destRule?.tariffJurisdiction ?? "",
          note: line.classificationNote ? ` ${line.classificationNote}` : "",
        }),
        lineId: line.id,
        field: "nationalCode",
      });
    } else if (!isDomestic && line.candidates.length === 1 && line.classificationNote) {
      unknowns.push({
        ...warn("CLASSIFICATION_ASSUMED", {
          line: line.id,
          candidate: line.candidates[0] ?? "",
          note: line.classificationNote,
        }),
        lineId: line.id,
        field: "nationalCode",
      });
    }

    if (isDomestic) {
      dutyRatePct = 0;
      dutyMethod = "domestic";
      lineDuty = 0;
    } else if (euLowValueDutyByLine.has(line.id)) {
      dutyRatePct = null;
      dutyMethod = "eu_low_value_per_item";
      lineDuty = euLowValueDutyByLine.get(line.id) ?? 0;
      nationalCode = singleCode();
      if (line.hs6 && destRule?.tariffJurisdiction) {
        const entry = getTariffEntry(pack, destRule.tariffJurisdiction, line.hs6, effectiveAt);
        if (!entry) {
          unknowns.push({
            ...warn("MISSING_TARIFF_CELL:eu_low_value", {
              hs6: line.hs6,
              jurisdiction: destRule.tariffJurisdiction,
              date: effectiveAt,
            }),
            lineId: line.id,
            field: "hs6",
          });
        }
      }
    } else if (parcelDutyDeMinimis) {
      dutyRatePct = 0;
      dutyMethod = "de_minimis_relief";
      lineDuty = 0;
      nationalCode = singleCode();
    } else if (!destRule?.tariffJurisdiction || !line.hs6) {
      dutyRatePct = null;
      dutyMethod = "unknown";
      lineDuty = 0;
      if (destRule && !destRule.tariffJurisdiction) {
        unknowns.push({
          ...warn("UNSUPPORTED_TARIFF_JURISDICTION", { iso2: destRule.iso2 }),
          lineId: line.id,
        });
      }
    } else {
      const ctx = tariffContext(destRule.tariffJurisdiction);
      const tariffLine = {
        id: line.id,
        originCountry: line.originCountry,
        originProof: line.originProof,
      };
      const codes = line.candidates.length > 0 ? line.candidates : [null];
      const results = codes.map((code) => ({
        code,
        result: tariffDuty(tariffLine, code?.slice(0, 6) ?? line.hs6 ?? "", code, ctx),
      }));
      const seen = new Set(unknowns.map((u) => `${u.code}|${u.lineId}|${u.message}`));
      for (const { result } of results) {
        for (const u of result.unknowns) {
          const k = `${u.code}|${u.lineId}|${u.message}`;
          if (!seen.has(k)) unknowns.push(u);
          seen.add(k);
        }
      }
      const known = results.filter(
        (r): r is { code: string | null; result: TariffDuty & { ratePct: number } } =>
          r.result.ratePct !== null,
      );
      if (known.length < results.length || known.length === 0) {
        dutyRatePct = null;
        dutyMethod = "unknown";
        lineDuty = 0;
        nationalCode = singleCode();
        for (const { result } of results) trace.push(...result.trace);
      } else {
        // The highest duty is charged (a policy choice: quote the upper bound) and its steps
        // traced; the others bound the range.
        const highest = known.reduce((a, b) => (b.result.ratePct > a.result.ratePct ? b : a));
        trace.push(...highest.result.trace);
        dutyRatePct = highest.result.ratePct;
        dutyMethod = highest.result.method;
        lineDuty = percentOf(dutyValuationBase, highest.result.ratePct);
        nationalCode = codes.length === 1 ? (highest.code ?? singleCode()) : null;
        const lows = known.map((r) =>
          percentOf(dutyValuationBase, r.result.minRatePct ?? r.result.ratePct),
        );
        const min = Math.min(...lows);
        if (min < lineDuty) dutyRange = { min, max: lineDuty };
        if (known.length > 1) {
          trace.push({
            step: "tariff_classification_range",
            lineId: line.id,
            description: `Duty across the candidate codes: ${known
              .map((r) => `${r.code} ${r.result.ratePct}%`)
              .join(", ")}. The quote charges the highest.`,
          });
        }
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
    // Goods rates are evidenced for imports (and the sale under IOSS or the GB low-value rules);
    // domestic and intra-EU quotes keep the standard rate.
    if (destRule && !isDomestic && !parcelVatDeMinimis && !taxRateOverridden.has(line.id)) {
      const goodsRate = evaluateGoodsRate(
        pack.goodsRates[destRule.iso2] ?? [],
        { hs6: line.hs6, vertical: rawItem.vertical, verticalAttrs: rawItem.verticalAttrs },
        effectiveAt,
      );
      if (goodsRate.covered) taxRateOverridden.add(line.id);
      if (goodsRate.applied) {
        const rule = goodsRate.applied;
        importTaxRatePct = rule.ratePct;
        trace.push({
          step: "goods_rate_applied",
          lineId: line.id,
          ruleId: rule.id,
          description: `${destRule.iso2} ${destRule.taxName} on ${rule.goods}: ${rule.ratePct}% instead of the ${destRule.standardRatePct}% standard rate.`,
          sourceUrl: ruleClaims(destRule.iso2, rule)[0]?.url,
          claims: ruleClaims(destRule.iso2, rule),
          effectiveFrom: rule.effectiveFrom,
          effectiveTo: rule.effectiveTo,
        });
      }
      for (const rule of goodsRate.standard) {
        if (goodsRate.applied) break;
        trace.push({
          step: "goods_rate_standard",
          lineId: line.id,
          ruleId: rule.id,
          description: `${destRule.iso2} ${destRule.taxName} on ${rule.goods}: the law leaves these goods at the ${rule.ratePct}% standard rate.`,
          sourceUrl: ruleClaims(destRule.iso2, rule)[0]?.url,
          claims: ruleClaims(destRule.iso2, rule),
          effectiveFrom: rule.effectiveFrom,
          effectiveTo: rule.effectiveTo,
        });
      }
      if (goodsRate.possible.length > 0) {
        unknowns.push({
          ...warn("REDUCED_VAT_RATE_CONDITIONAL", {
            line: line.id,
            taxName: destRule.taxName,
            standardRatePct: importTaxRatePct,
            iso2: destRule.iso2,
            possible: goodsRate.possible
              .map(({ rule, unless }) => `${rule.ratePct}% on ${rule.goods} if ${unless}`)
              .join("; "),
          }),
          lineId: line.id,
          field: "items",
          claims: goodsRate.possible.flatMap(({ rule }) => ruleClaims(destRule.iso2, rule)),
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
      ...(dutyRange && {
        dutyRange: { min: money(dutyRange.min, currency), max: money(dutyRange.max, currency) },
      }),
      ...(line.candidates.length > 1 && !isDomestic && { candidateCodes: line.candidates }),
      dutyMethod,
      duty: money(lineDuty, currency),
      importTaxRatePct,
      importTax: money(lineImportTax, currency),
      salesVat: money(lineSalesVat, currency),
      unionHandlingFee: money(handlingFeeByLine.get(line.id) ?? 0, currency),
      lineLandedTotal: money(0, currency),
    });
  }

  // US: what the Chapter 99 model leaves out.
  if (
    !isDomestic &&
    destRule?.tariffJurisdiction === "US" &&
    effectiveAt >= pack.usCh99.modelledFrom
  ) {
    unknowns.push({
      ...warn("US_CH99_SCOPE", {
        jurisdiction: destRule.tariffJurisdiction,
        list4aOrigin: "China",
      }),
      field: "items",
    });
    const proposed = prepared.filter(
      (l) =>
        l.originCountry &&
        PROPOSED_301_ORIGINS.has(
          getCountryRule(pack, l.originCountry)?.tariffJurisdiction === "EU"
            ? "EU"
            : l.originCountry,
        ),
    );
    if (effectiveAt >= "2026-12-03" && proposed.length > 0) {
      unknowns.push({
        ...warn("US_SECTION301_PROPOSED", {
          lines: proposed.map((l) => l.id).join(", "),
          exampleOrigins: "Switzerland and the EU",
        }),
        field: "originCountry",
      });
    }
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

  // Goods with no rule in rules/goods-rates are not mapped to reduced VAT/GST rates; say so
  // instead of silently charging the standard rate where a reduced rate may apply to imported
  // goods. Only lines that still carry VAT after any minimum-collection waiver are named.
  const importReducedRates = (destRule?.reducedRates ?? []).filter((r) => r.appliesToImportGoods);
  const standardRateLines = lineOutputs.filter(
    (l) => !taxRateOverridden.has(l.id) && (l.importTax.amount > 0 || l.salesVat.amount > 0),
  );
  if (destRule && standardRateLines.length > 0 && importReducedRates.length > 0) {
    const historicalReducedScope = effectiveAt < destRule.readDate;
    unknowns.push({
      ...(historicalReducedScope
        ? warn("REDUCED_VAT_RATE_NOT_EVALUATED:historical", {
            lines: standardRateLines.map((l) => l.id).join(", "),
            taxName: destRule.taxName,
            iso2: destRule.iso2,
            standardRatePct: destRule.standardRatePct,
            effectiveAt,
            readDate: destRule.readDate,
          })
        : warn("REDUCED_VAT_RATE_NOT_EVALUATED", {
            lines: standardRateLines.map((l) => l.id).join(", "),
            taxName: destRule.taxName,
            iso2: destRule.iso2,
            standardRatePct: destRule.standardRatePct,
            reducedRates: importReducedRates.map((r) => `${r.ratePct}% (${r.scope})`).join("; "),
          })),
      field: "items",
      verification: "unverified",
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
      ...warn("OTHER_IMPORT_TAXES_NOT_EVALUATED", {
        iso2: destRule.iso2,
        taxes: destRule.otherImportTaxes.join(" and "),
        taxName: destRule.taxName,
      }),
      field: "items",
      ...(destVerification.verification ? { verification: destVerification.verification } : {}),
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
    // A step that links its own fact claims rests only on claim-level evidence; every other step
    // is labelled unverified (routes.ts removes the label where it links an evidenced country page).
    trace: trace.map((t) =>
      t.claims?.length && t.claims.every((c) => c.kind === "fact")
        ? t
        : { ...t, verification: "unverified" as const },
    ),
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
