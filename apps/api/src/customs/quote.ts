import { TRADE_DEFENCE_SOURCE } from "./duty/d1.js";
import {
  COUNTRY_EVIDENCE,
  calculationClaimLinks,
  DOMESTIC_SUMMARY,
  tariffClaimLinks,
} from "./evidence-pack.js";
import { evaluateGoodsRate } from "./goods-rates.js";
import { convertMoney, money, percentOf, shareOut, stripIncludedVat } from "./money.js";
import {
  activeReducedRates,
  getActiveHandlingFeePolicy,
  getActiveLowValuePolicy,
  getCountryRule,
  getTariffEntry,
  loadDefaultRulePack,
  type RulePack,
} from "./rulepack.js";
import { electiveSaleVatRules, type FlatItemDutyRule, rulesFor } from "./rules/catalogue.js";
import {
  customsValueTransportNotices,
  shippingInDutyBase,
} from "./rules/customs-value-transport.js";
import { flatItemDuty, flatItemDutyStep, policyCovers } from "./rules/flat-item-duty.js";
import { goodsRateOutputs } from "./rules/goods-rate.js";
import { handlingFeeSteps, perItemFee } from "./rules/handling-fee.js";
import { importVatRelatedCostsNotices } from "./rules/import-vat-related-costs.js";
import { fewerItemsWithout } from "./rules/items.js";
import { preferenceFor, type StatedProof, statedProof } from "./rules/origin-preference.js";
import { surchargeNotices } from "./rules/origin-surcharges.js";
import { regionalRate } from "./rules/regional-rate.js";
import { reverseCharge, reverseChargeNotices } from "./rules/reverse-charge.js";
import {
  brokerageInBase,
  electionOf,
  electionUnknownNotices,
  eligibilityNotices,
  evaluateSaleVat,
  notAvailableHere,
  registrationNotices,
  saleVatBase,
  saleVatStep,
} from "./rules/sale-vat.js";
import { minimumCollection, valueReliefs } from "./rules/threshold-relief.js";
import {
  type BaseAmounts,
  type BaseComponent,
  composeBase,
  dutyBaseOf,
  VALUATION_BASES,
} from "./rules/valuation-base.js";
import {
  type CarrierBrokerageOutput,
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
  quantityInputsOf,
  type TariffContext,
  type TariffDuty,
  tariffDuty,
} from "./tariff-duty.js";
import { type DestinationContext, getVerticalPack } from "./verticals/index.js";
import { warn } from "./warnings.js";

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
  /** Whether a proof of preferential origin will be presented (line, else request; undefined: unknown). */
  originProof: StatedProof;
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
  /** The calculation rules the destination applies (rules/calculation). */
  const rules = rulesFor(pack.calculation, destRule);
  /** A country's tariff jurisdiction: the party a preference or a measure may name it by. */
  const partyOf = (iso2: string) => getCountryRule(pack, iso2)?.tariffJurisdiction ?? null;

  const isDomestic =
    req.origin.country === req.destination.country ||
    // Within an internal market (one tariff jurisdiction, rules/calculation) nothing is imported.
    (rules.internalMarket &&
      Boolean(originRule?.tariffJurisdiction) &&
      originRule?.tariffJurisdiction === destRule?.tariffJurisdiction);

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
      originProof: statedProof(item, req),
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
    partyOf,
    originSurcharges: rules.originSurcharges.length > 0,
    originProofRules: rules.originProof,
  });

  // Step 3: Rules that replace the ordinary duty and import VAT of low-value consignments
  // (rules/calculation): VAT on the sale instead of the importation, a flat duty per item, and a
  // fee per item. Their warnings and trace steps keep this order: elections that cannot apply here,
  // the flat duty's end date, eligibility, the flat duty, the fee, then who accounts for the VAT.
  const isImport = !isDomestic && destRule !== null;
  const jurisdiction = isImport ? (destRule?.tariffJurisdiction ?? null) : null;
  const intrinsicIn = (to: string) => convertMoney(subtotalAfterDiscount, currency, to, fxRates);

  for (const { rule, coversDestination } of electiveSaleVatRules(pack.calculation, destRule)) {
    const elected = electionOf(rule, req);
    const notice = notAvailableHere(rule, { elected, coversDestination, isDomestic });
    unknowns.push(...notice.unknowns);
  }

  // Whether a flat duty's last day is unresolved: on that day the rule data no longer applies it.
  for (const rule of rules.flatItemDuty) {
    // The policy as loaded, whatever its dates (rule.parameters names it).
    const policy = jurisdiction ? pack.tariffs[jurisdiction].lowValuePolicy : undefined;
    if (
      policy &&
      rule.warnings.endDateAmbiguous &&
      effectiveAt === rule.endDateAmbiguousOn &&
      policyCovers(
        policy,
        { buyerType: req.buyerType, intrinsic: subtotalAfterDiscount, currency },
        fxRates,
      )
    ) {
      unknowns.push({ ...warn(rule.warnings.endDateAmbiguous, {}), field: "asOf" });
    }
  }

  const saleVat = rules.saleVat.map((rule) => {
    const elected = electionOf(rule, req);
    const ev = evaluateSaleVat(
      rule,
      { isImport, buyerType: req.buyerType, effectiveAt, intrinsicIn, elected },
      prepared,
    );
    unknowns.push(
      ...eligibilityNotices(rule, ev, { elected, iso2: req.destination.country }).unknowns,
    );
    return { rule, elected, ev, reverseCharged: false };
  });
  /** The sale_vat rule covering a line, if any. */
  const saleVatOf = (id: string) => saleVat.find((s) => s.ev.coveredLines.has(id));

  // A preference the quote can grant: proven origin, shipped directly (or from the country a
  // preference names, as SWITZ 1007 does). A preference that depends on an unchecked indirect
  // route does not count here, so such a line pays the flat duty (PREFERENCE_INDIRECT_SHIPMENT
  // explains it).
  const preferenceOf = (line: PreparedLine) => {
    if (!line.hs6 || !jurisdiction) return null;
    const entry = getTariffEntry(pack, jurisdiction, line.hs6, effectiveAt);
    return entry ? preferenceFor(entry, line, tariffContext(jurisdiction)) : null;
  };
  const hasPreferentialRate = (line: PreparedLine): boolean =>
    preferenceOf(line)?.status === "applies";

  let flatItemDutyActive = false;
  const flatDutyByLine = new Map<string, { duty: number; rule: FlatItemDutyRule }>();
  /** Per elective sale_vat rule: lines whose duty depends on whether the seller elects it. */
  const electionDutyLines = new Map<string, string[]>();
  for (const rule of rules.flatItemDuty) {
    const policy = jurisdiction ? getActiveLowValuePolicy(pack, jurisdiction, effectiveAt) : null;
    if (
      !jurisdiction ||
      !policy ||
      !policyCovers(
        policy,
        { buyerType: req.buyerType, intrinsic: subtotalAfterDiscount, currency },
        fxRates,
      )
    ) {
      continue;
    }
    const scheme = saleVat.find((s) => s.rule.id === rule.preferenceKeepsRateOutside);
    if (scheme?.rule.election && scheme.elected === undefined) {
      const eligible = new Set(scheme.ev.eligibleLines);
      const lines = prepared.filter((l) => hasPreferentialRate(l) && eligible.has(l.id));
      if (lines.length > 0)
        electionDutyLines.set(
          scheme.rule.id,
          lines.map((l) => l.id),
        );
    }
    const { dutiable, items, dutyByLine } = flatItemDuty({
      lines: prepared,
      keys: rule.items.keys,
      perItemDuty: convertMoney(
        policy.perItemDuty.amount,
        policy.perItemDuty.currency,
        currency,
        fxRates,
      ),
      keepsRate: (l) =>
        scheme !== undefined && !scheme.ev.coveredLines.has(l.id) && hasPreferentialRate(l),
    });
    // The keys an item is identified by depend on the declaration, which the request does not
    // show; say when another declaration would give fewer items.
    const fewer =
      rule.items.fewerWithout && rule.warnings.fewerItems
        ? fewerItemsWithout(dutiable, rule.items.keys, rule.items.fewerWithout)
        : null;
    if (fewer && rule.warnings.fewerItems) {
      unknowns.push({
        ...warn(rule.warnings.fewerItems, { lines: fewer.lines.join(", "), fewer: fewer.fewer }),
        field: "items",
      });
    }
    const claims = tariffEvidenceClaims(jurisdiction, prepared, rule.claimPaths);
    for (const item of items) {
      flatItemDutyActive = true;
      const allUnderScheme = scheme && item.lines.every((l) => scheme.ev.coveredLines.has(l.id));
      trace.push(
        flatItemDutyStep(rule, policy, item, {
          buyerType: req.buyerType,
          scheme: allUnderScheme ? scheme.rule.name : null,
          claims,
        }),
      );
    }
    for (const [id, duty] of dutyByLine) flatDutyByLine.set(id, { duty, rule });
    // A line that would keep its preferential rate if the proof of origin were stated.
    if (scheme) {
      for (const line of prepared) {
        const pref = preferenceOf(line);
        if (
          !dutyByLine.has(line.id) ||
          scheme.ev.coveredLines.has(line.id) ||
          pref?.status !== "proof_unknown"
        )
          continue;
        unknowns.push({
          ...warn("PREFERENCE_PROOF_UNKNOWN:flat_item_duty", {
            origin: line.originCountry ?? "",
            program: pref.fta.program,
            ratePct: pref.fta.ratePct,
            codeText: line.candidates.length === 1 ? (line.candidates[0] ?? "") : `HS6 ${line.hs6}`,
            proofNote: pref.fta.proofRequired ? ` Proof required: ${pref.fta.proofRequired}.` : "",
          }),
          lineId: line.id,
          field: "preferentialOriginProof",
        });
      }
    }
  }

  let handlingFeeTotal = 0;
  const handlingFeeByLine = new Map<string, number>();
  for (const rule of rules.handlingFee) {
    const policy = jurisdiction
      ? getActiveHandlingFeePolicy(pack, jurisdiction, effectiveAt)
      : null;
    if (!jurisdiction || !policy?.appliesToBuyerTypes.includes(req.buyerType)) continue;
    const fee = perItemFee(
      prepared,
      rule.items.keys,
      convertMoney(policy.perItemFee.amount, policy.perItemFee.currency, currency, fxRates),
    );
    handlingFeeTotal += fee.total;
    for (const [id, amount] of fee.feeByLine) handlingFeeByLine.set(id, amount);
    const scheme = saleVat.find((s) => s.rule.id === rule.underSaleVat?.rule);
    trace.push(
      ...handlingFeeSteps(rule, policy, {
        itemCount: fee.items.length,
        buyerType: req.buyerType,
        incoterms: req.incoterms,
        claims: tariffEvidenceClaims(jurisdiction, prepared, rule.claimPaths),
        lineCount: prepared.length,
        saleVatLines: scheme?.ev.coveredLines.size ?? 0,
        scheme: scheme?.rule.name ?? null,
      }),
    );
  }

  // Who accounts for the VAT on the sale: the customer by reverse charge, or the seller.
  const buyerIdPattern = (field: string) =>
    destRule?.checkoutBuyerIds.find((id) => id.field === field)?.pattern;
  for (const s of saleVat) {
    const covered = prepared.filter((l) => s.ev.coveredLines.has(l.id)).map((l) => l.id);
    const rcParams = s.rule.reverseCharge;
    const rc =
      rcParams && covered.length > 0
        ? reverseCharge(
            rcParams,
            req.buyerType,
            req.buyerIdsProvided,
            buyerIdPattern(rcParams.buyerIdField),
          )
        : null;
    if (rcParams && rc) {
      const notices = reverseChargeNotices(rcParams, rc, {
        iso2: req.destination.country,
        pattern: buyerIdPattern(rcParams.buyerIdField),
      });
      unknowns.push(...notices.unknowns);
    }
    s.reverseCharged = rc?.applies ?? false;
    const registration = registrationNotices(s.rule, {
      sellerOwes: covered.length > 0 && !s.reverseCharged,
      registered: s.rule.sellerRegistration
        ? req[s.rule.sellerRegistration.requestField]
        : undefined,
      iso2: req.destination.country,
    });
    unknowns.push(...registration.unknowns);
    if (covered.length > 0 && destRule) {
      trace.push(
        saleVatStep(s.rule, {
          iso2: destRule.iso2,
          incoterms: req.incoterms,
          brokerage: Boolean(req.carrierBrokerage?.contractual),
          reverseCharge: rc,
          coveredLines: covered,
          otherLines: prepared.filter((l) => !s.ev.coveredLines.has(l.id)).map((l) => l.id),
        }),
      );
    }
    // Whether the seller elects the regime decides where VAT is collected: as VAT on the sale at
    // checkout, or as import VAT on importation (on delivery under DAP).
    const vatDepends =
      s.elected === undefined &&
      s.ev.withinLimit &&
      (destRule?.standardRatePct ?? 0) > 0 &&
      s.ev.eligibleLines.length > 0;
    const election = electionUnknownNotices(s.rule, {
      dutyLines: electionDutyLines.get(s.rule.id) ?? [],
      vat: vatDepends,
    });
    unknowns.push(...election.unknowns);
  }
  /** Lines whose VAT the seller charges on the sale. */
  const sellerSaleVatLines = prepared.filter((l) => {
    const s = saleVatOf(l.id);
    return s !== undefined && !s.reverseCharged;
  });
  const reverseCharged = saleVat.find((s) => s.reverseCharged);
  /** The rules under which the seller charges VAT on the sale of some line. */
  const saleVatRules = saleVat.filter((s) =>
    sellerSaleVatLines.some((l) => s.ev.coveredLines.has(l.id)),
  );

  // Step 4: Threshold reliefs on the consignment's value (intrinsic / cif)
  // Messages that state a destination's rules are unverified unless its page has claim-level
  // evidence for them.
  const destVerification =
    destRule && COUNTRY_EVIDENCE[destRule.iso2] ? {} : { verification: "unverified" as const };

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

  const reliefs =
    !isDomestic && destRule
      ? valueReliefs({
          dest: destRule,
          effectiveAt,
          buyerType: req.buyerType,
          lines: prepared,
          consignment: { intrinsic: subtotalAfterDiscount, shipping: totalShipping, currency },
          discounted: effectiveDiscount > 0,
          fxRates,
          dutyReplaced: flatItemDutyActive,
          standardRateNotYetEffective,
          verification: destVerification,
          // A relief proven in the destination's tariff evidence links its claims there.
          dutyReliefClaims: () =>
            tariffEvidenceClaims(destRule.tariffJurisdiction, prepared, [
              "country.deMinimis.dutyRelief.amount",
              "country.deMinimis.dutyRelief.basis",
            ]),
        })
      : null;
  if (reliefs) {
    trace.push(...reliefs.trace);
    unknowns.push(...reliefs.unknowns);
  }
  const parcelDutyDeMinimis = reliefs?.duty ?? false;
  const parcelVatDeMinimis = reliefs?.vat ?? false;
  const appliedReliefs = reliefs?.applied ?? [];

  // Contractual brokerage the seller collects at checkout under DDP is part of the base of VAT on
  // the sale where the rule data puts it there; spread it over the lines by customs value.
  const brokerageAtCheckout =
    req.incoterms === "DDP" &&
    req.carrierBrokerage?.contractual &&
    sellerSaleVatLines.some((l) => {
      const s = saleVatOf(l.id);
      return s !== undefined && brokerageInBase(s.rule, req.incoterms, true);
    })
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

  // The rate on import for the buyer's region, where the destination's rate depends on it.
  const regional =
    isImport && destRule
      ? rules.regionalRate.map((rule) => ({
          rule,
          ...regionalRate(rule, destRule, {
            region: destContext.region ?? null,
            buyerType: req.buyerType,
          }),
        }))
      : [];
  for (const r of regional) {
    trace.push(...r.trace);
    unknowns.push(...r.unknowns);
  }
  const regionalRatePct = regional.find((r) => r.ratePct !== null)?.ratePct ?? null;
  /** reducedRates categories a regional rule decided for this quote. */
  const decidedCategories = new Set<string>(
    regional.filter((r) => r.evaluated).map((r) => r.rule.decidesCategory),
  );

  // Transport in the duty base: up to the place of entry where the rule data says so and the
  // request states that part of the shipping charge.
  const transportRule = isImport ? rules.customsValueTransport[0] : undefined;
  const shippingToEntry = transportRule
    ? shippingInDutyBase(
        totalShipping,
        req.shippingToEntry
          ? convertMoney(
              req.shippingToEntry.amount,
              req.shippingToEntry.currency,
              currency,
              fxRates,
            )
          : null,
      )
    : null;
  const dutyShippings =
    shippingToEntry === null ? null : shareOut(shippingToEntry, shippingWeights);
  let shippingDutied = false;

  // Step 5: Compute per-line duty and import tax
  // The duty is charged on the destination's valuation base without the duty. The import VAT base
  // is the valuation base plus any per-item fee (an incidental expense).
  const valuationBase = VALUATION_BASES[destRule?.valuationBase ?? "cif_plus_duty"];
  const dutyBase = dutyBaseOf(valuationBase);
  const relatedCostsRule = isImport ? rules.importVatRelatedCosts[0] : undefined;
  const importVatBase: BaseComponent[] = [
    ...valuationBase,
    ...(rules.handlingFee.length > 0 ? (["handlingFee"] as const) : []),
    ...(relatedCostsRule ? (["brokerage"] as const) : []),
  ];
  // Carrier charges in the import VAT base, spread by customs value over the lines that pay
  // import VAT (VAT on the sale and domestic lines take no share).
  const relatedCosts =
    relatedCostsRule && req.carrierBrokerage?.contractual
      ? convertMoney(
          req.carrierBrokerage.contractual.amount,
          req.carrierBrokerage.contractual.currency,
          currency,
          fxRates,
        )
      : null;
  const relatedCostShares = shareOut(
    relatedCosts ?? 0,
    prepared.map((l) => (saleVatOf(l.id) ? 0 : l.customsValueNet)),
  );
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
    let preference: QuoteLineOutput["preference"];
    const flatDuty = flatDutyByLine.get(line.id);
    const amounts: BaseAmounts = {
      goods: line.customsValueNet,
      shipping: line.allocatedShipping,
      handlingFee: handlingFeeByLine.get(line.id) ?? 0,
      brokerage: brokerageShares[i] ?? 0,
    };
    const dutyValuationBase = composeBase(dutyBase, {
      ...amounts,
      shipping: dutyShippings?.[i] ?? line.allocatedShipping,
    });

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
    } else if (flatDuty) {
      dutyRatePct = null;
      dutyMethod = flatDuty.rule.dutyMethod;
      lineDuty = flatDuty.duty;
      nationalCode = singleCode();
      if (line.hs6 && destRule?.tariffJurisdiction) {
        const entry = getTariffEntry(pack, destRule.tariffJurisdiction, line.hs6, effectiveAt);
        if (!entry) {
          unknowns.push({
            ...warn(flatDuty.rule.warnings.missingTariffCell, {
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
      const dutyInputs = {
        customsValueMinor: dutyValuationBase,
        currency,
        quantity: line.quantity,
        fxRates,
        ...quantityInputsOf(rawItem),
      };
      const results = codes.map((code) => ({
        code,
        result: tariffDuty(tariffLine, code?.slice(0, 6) ?? line.hs6 ?? "", code, dutyInputs, ctx),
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
        (
          r,
        ): r is {
          code: string | null;
          result: TariffDuty & { amount: { min: number; max: number } };
        } => r.result.amount !== null,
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
        const highest = known.reduce((a, b) => (b.result.amount.max > a.result.amount.max ? b : a));
        trace.push(...highest.result.trace);
        dutyRatePct = highest.result.ratePct;
        dutyMethod = highest.result.method;
        lineDuty = highest.result.amount.max;
        preference = highest.result.preference;
        if ((highest.result.ratePct ?? 0) > 0 && dutyBase.includes("shipping"))
          shippingDutied = true;
        nationalCode = codes.length === 1 ? (highest.code ?? singleCode()) : null;
        const lows = known.map((r) => r.result.minAmount ?? r.result.amount.min);
        const min = Math.min(...lows);
        if (min < lineDuty) dutyRange = { min, max: lineDuty };
        if (known.length > 1) {
          trace.push({
            step: "tariff_classification_range",
            lineId: line.id,
            description: `Duty across the candidate codes: ${known
              .map((r) =>
                r.result.ratePct === null
                  ? `${r.code} ${r.result.amount.max} ${currency} minor units`
                  : `${r.code} ${r.result.ratePct}%`,
              )
              .join(", ")}. The quote charges the highest.`,
          });
        }
      }
    }

    // Import VAT / GST
    let importTaxRatePct = standardRateNotYetEffective
      ? 0
      : (regionalRatePct ?? destRule?.standardRatePct ?? 0);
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
    // Goods rates are evidenced for imports (and for VAT on the sale that replaces import VAT);
    // domestic and internal-market quotes keep the standard rate.
    if (destRule && !isDomestic && !parcelVatDeMinimis && !taxRateOverridden.has(line.id)) {
      const goodsRate = evaluateGoodsRate(
        pack.goodsRates[destRule.iso2] ?? [],
        { hs6: line.hs6, vertical: rawItem.vertical, verticalAttrs: rawItem.verticalAttrs },
        effectiveAt,
      );
      if (goodsRate.covered) taxRateOverridden.add(line.id);
      const goods = goodsRateOutputs(destRule, goodsRate, {
        lineId: line.id,
        ratePct: importTaxRatePct,
      });
      importTaxRatePct = goods.ratePct;
      trace.push(...goods.trace);
      unknowns.push(...goods.unknowns);
    }

    let lineImportTax = 0;
    let lineSalesVat = 0;
    if (destRule && !parcelVatDeMinimis && importTaxRatePct > 0) {
      if (isDomestic && rawItem.taxMode === "gross") {
        // Domestic gross price already includes local VAT
        domesticGrossLines++;
        lineImportTax = 0;
      } else if (saleVatOf(line.id)) {
        // VAT on the sale, not on the importation, on the amount the rule data composes (under
        // DDP it includes what is charged at checkout). Under a reverse charge the customer
        // accounts for it, so the seller collects none.
        const rule = saleVatOf(line.id);
        if (rule && !rule.reverseCharged) {
          lineSalesVat = percentOf(
            composeBase(saleVatBase(rule.rule, req.incoterms), { ...amounts, duty: lineDuty }),
            importTaxRatePct,
          );
        }
      } else {
        importBaseLines++;
        lineImportTax = percentOf(
          composeBase(importVatBase, {
            ...amounts,
            duty: lineDuty,
            ...(relatedCostsRule && { brokerage: relatedCostShares[i] ?? 0 }),
          }),
          importTaxRatePct,
        );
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
      ...(preference && { preference }),
      importTaxRatePct,
      importTax: money(lineImportTax, currency),
      salesVat: money(lineSalesVat, currency),
      unionHandlingFee: money(handlingFeeByLine.get(line.id) ?? 0, currency),
      lineLandedTotal: money(0, currency),
    });
  }

  if (transportRule) {
    const notices = customsValueTransportNotices(transportRule, {
      shipping: totalShipping,
      toEntry: shippingToEntry,
      currency,
      dutiable: shippingDutied,
      claims: tariffEvidenceClaims(jurisdiction, prepared, transportRule.claimPaths),
    });
    trace.push(...notices.trace);
    unknowns.push(...notices.unknowns);
  }

  // Origin surcharges: what the overlay leaves out.
  if (!isDomestic && destRule?.tariffJurisdiction) {
    for (const rule of rules.originSurcharges) {
      const notices = surchargeNotices(
        rule,
        {
          effectiveAt,
          modelledFrom: pack[rule.overlay].modelledFrom,
          jurisdiction: destRule.tariffJurisdiction,
          partyOf,
        },
        prepared,
      );
      unknowns.push(...notices.unknowns);
    }
  }

  if (relatedCostsRule) {
    const notices = importVatRelatedCostsNotices(relatedCostsRule, {
      amount: relatedCosts,
      currency,
      importVatCharged: lineOutputs.some((l) => l.importTax.amount > 0),
      // The rule's file label names the jurisdiction of its calculation evidence.
      claims: calculationClaimLinks(relatedCostsRule.label, relatedCostsRule.claimPaths).claims,
    });
    trace.push(...notices.trace);
    unknowns.push(...notices.unknowns);
  }

  // Step 6: Minimum collection thresholds on the tax itself (basis tax_amount)
  if (!isDomestic && destRule) {
    const minimum = minimumCollection({
      dest: destRule,
      effectiveAt,
      totalDuty: () => lineOutputs.reduce((acc, l) => acc + l.duty.amount, 0),
      totalImportVat: () => lineOutputs.reduce((acc, l) => acc + l.importTax.amount, 0),
      currency,
      fxRates,
    });
    if (minimum.dutyWaived) {
      for (const l of lineOutputs) {
        l.duty = money(0, currency);
        l.dutyMethod = "de_minimis_relief";
      }
    }
    if (minimum.vatWaived) {
      vatTaxAmountWaived = true;
      for (const l of lineOutputs) l.importTax = money(0, currency);
    }
    trace.push(...minimum.trace);
  }

  // Goods with no rule in rules/goods-rates are not mapped to reduced VAT/GST rates; say so
  // instead of silently charging the standard rate where a reduced rate may apply to imported
  // goods. Only lines that still carry VAT after any minimum-collection waiver are named.
  const importReducedRates = (destRule ? activeReducedRates(destRule, effectiveAt) : []).filter(
    (r) => r.appliesToImportGoods && !decidedCategories.has(r.category),
  );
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
        : regionalRatePct !== null
          ? warn("REDUCED_VAT_RATE_NOT_EVALUATED:regional", {
              lines: standardRateLines.map((l) => l.id).join(", "),
              iso2: destRule.iso2,
              ratePct: regionalRatePct,
              reducedRates: importReducedRates.map((r) => `${r.ratePct}% (${r.scope})`).join("; "),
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
  // VAT on the sale (sale_vat rules) is collected by the seller at checkout under any
  // Incoterm, never on delivery.
  const totalSalesVat = lineOutputs.reduce((acc, l) => acc + l.salesVat.amount, 0);

  const importCharges = totalDuty + handlingFeeTotal + totalImportTax + brokerageContractualMinor;
  const goodsAndShipping = subtotalAfterDiscount + totalShipping;

  const checkoutTotal =
    (req.incoterms === "DDP" ? goodsAndShipping + importCharges : goodsAndShipping) + totalSalesVat;
  const dueOnDelivery = req.incoterms === "DDP" ? 0 : importCharges;
  const landedTotal = checkoutTotal + dueOnDelivery;

  // Who bears duty and fees under DAP on an import whose VAT is charged on the sale: what the
  // rule data says the quote assumes.
  const dapAssumptions =
    req.incoterms !== "DDP" && totalDuty + handlingFeeTotal > 0
      ? saleVatRules.flatMap((s) => (s.rule.dapAssumption ? [s.rule.dapAssumption] : []))
      : [];

  const collectedAtCheckout = ["goods", "shipping"];
  if (totalSalesVat > 0) collectedAtCheckout.push("sales_vat");
  const expectedAtImport: string[] = [];

  if (req.incoterms === "DDP") {
    if (totalDuty > 0) collectedAtCheckout.push("duty");
    if (handlingFeeTotal > 0) collectedAtCheckout.push("union_handling_fee");
    if (totalImportTax > 0) collectedAtCheckout.push("import_tax");
    if (brokerageContractualMinor > 0) collectedAtCheckout.push("brokerage_contractual");
  } else {
    if (totalDuty > 0) expectedAtImport.push("duty");
    if (handlingFeeTotal > 0) expectedAtImport.push("union_handling_fee");
    if (totalImportTax > 0) expectedAtImport.push("import_tax");
    if (brokerageContractualMinor > 0) expectedAtImport.push("brokerage_contractual");
  }

  // Name the base actually used: VAT on the sale, VAT de minimis relief, or domestic and
  // internal-market gross pricing do not use the import valuation base.
  const salesVatLines = sellerSaleVatLines.length;
  const vatBaseSummary = reverseCharged?.rule.reverseCharge
    ? `${reverseCharged.rule.reverseCharge.summary}, no import VAT`
    : vatTaxAmountWaived
      ? "waived under VAT minimum collection threshold, no import VAT"
      : parcelVatDeMinimis
        ? "exempt under VAT de minimis relief, no import VAT"
        : domesticGrossLines === prepared.length && prepared.length > 0
          ? `${DOMESTIC_SUMMARY} gross price assumed to include local VAT, no import VAT`
          : salesVatLines === prepared.length && prepared.length > 0
            ? `charged as VAT on the sale (salesVat, base in the ${saleVatRules.map((s) => s.rule.trace.step).join(" or ")} step), no import VAT`
            : importBaseLines === 0
              ? "no import VAT charged"
              : isDomestic
                ? domesticGrossLines > 0
                  ? `${DOMESTIC_SUMMARY} gross lines assumed to include local VAT; engine-estimated base for net lines: ${destRule?.valuationBase}`
                  : `${DOMESTIC_SUMMARY} engine-estimated base: ${destRule?.valuationBase}`
                : salesVatLines > 0
                  ? `VAT on the sale for ${saleVatRules.map((s) => s.rule.name).join(" and ")} lines; estimated import VAT base for the others: ${destRule?.valuationBase}`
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
        reverseCharged ||
        vatTaxAmountWaived ||
        isDomestic ||
        importBaseLines === 0
          ? { verification: "unverified" as const }
          : {}),
      });
    }
  }

  // Ingested data the quote read: state its freshness (issue #73).
  const ingested = jurisdiction ? pack.tradeDefence?.[jurisdiction] : undefined;
  const source = jurisdiction ? TRADE_DEFENCE_SOURCE[jurisdiction] : undefined;
  if (ingested && source && jurisdiction) {
    trace.push({
      step: "duty_data_freshness",
      description: `${jurisdiction} anti-dumping and countervailing measures read from ${source.name} (${ingested.measures.length} in force or upcoming); last successful ingest ${ingested.lastSuccess ?? "never"}${ingested.stale ? `, older than the expected ${ingested.maxAgeHours} hours` : ""}.`,
      sourceUrl: source.url,
    });
    if (ingested.stale) {
      unknowns.push(
        warn("DUTY_DATA_STALE", {
          jurisdiction,
          source: source.name,
          lastSuccess: ingested.lastSuccess ?? "never",
          hours: ingested.maxAgeHours,
        }),
      );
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
      unionHandlingFee: money(handlingFeeTotal, currency),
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
      ...(dapAssumptions.length > 0 ? { assumptions: dapAssumptions } : {}),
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
    ...(ingested && { stale: ingested.stale ?? false }),
  };
}

/**
 * Claims in a jurisdiction's tariff evidence proving every path, linked on the tariff page of the
 * first line whose HS6 that evidence covers. Undefined unless every path is proven by a fact.
 */
function tariffEvidenceClaims(
  jurisdiction: string | null,
  lines: readonly PreparedLine[],
  paths: readonly string[],
) {
  if (!jurisdiction) return undefined;
  for (const line of lines) {
    if (!line.hs6) continue;
    const { claims, complete } = tariffClaimLinks(jurisdiction, line.hs6, paths);
    if (complete) return claims;
  }
  return undefined;
}
