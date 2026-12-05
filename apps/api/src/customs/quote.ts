import { convertMoney, money, percentOf, shareOut, stripIncludedVat } from "./money.js";
import {
  getActiveLowValuePolicy,
  getActiveUsCh99Rules,
  getCountryRule,
  getTariffEntry,
  isEffectiveAt,
  loadDefaultRulePack,
  type RulePack,
} from "./rulepack.js";
import {
  type CarrierBrokerageOutput,
  type QuoteLineOutput,
  type QuoteRequest,
  QuoteRequestSchema,
  type QuoteResponse,
  type TraceStep,
  type UnknownItem,
} from "./schemas.js";
import { type DestinationContext, getVerticalPack } from "./verticals/index.js";

export interface QuoteOptions {
  rulePack?: RulePack;
}

interface PreparedLine {
  id: string;
  hs6: string | null;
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
      const originVatRate = req.origin.originVatRate ?? originRule?.standardRatePct;
      if (originVatRate === undefined) {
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
        trace.push({
          step: "origin_vat_strip",
          lineId: item.id,
          description: `Stripped ${originVatRate}% origin VAT (${req.origin.country}) from gross unit price before export.`,
          sourceUrl: originRule?.sourceUrl,
          readDate: originRule?.readDate,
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

  // Step 3: Evaluate EU 2026 Low-Value Policy (OJ:L_202600382) if applicable
  const euLowValuePolicy =
    !isDomestic && destRule?.tariffJurisdiction === "EU"
      ? getActiveLowValuePolicy(pack, "EU", effectiveAt)
      : null;

  let euLowValueActive = false;
  let unionHandlingFee = 0;
  const euLowValueDutyByLine = new Map<string, number>();

  if (euLowValuePolicy) {
    const parcelIntrinsicInPolicyCurrency = convertMoney(
      subtotalAfterDiscount,
      currency,
      euLowValuePolicy.maxIntrinsicValue.currency,
      fxRates,
    );

    if (parcelIntrinsicInPolicyCurrency <= euLowValuePolicy.maxIntrinsicValue.amount) {
      euLowValueActive = true;

      // Group lines by distinct tariff subheading category (HS6)
      const groups = new Map<string, PreparedLine[]>();
      for (const line of prepared) {
        const key = line.hs6 ?? `unknown:${line.id}`;
        const existing = groups.get(key);
        if (existing) {
          existing.push(line);
        } else {
          groups.set(key, [line]);
        }
      }

      const perSubheadingDutyQuote = convertMoney(
        euLowValuePolicy.perSubheadingDuty.amount,
        euLowValuePolicy.perSubheadingDuty.currency,
        currency,
        fxRates,
      );

      for (const [subheading, groupLines] of groups.entries()) {
        const shares = shareOut(
          perSubheadingDutyQuote,
          groupLines.map((l) => l.customsValueNet),
        );
        for (let i = 0; i < groupLines.length; i++) {
          const gl = groupLines[i];
          if (gl) {
            euLowValueDutyByLine.set(gl.id, shares[i] ?? 0);
          }
        }
        trace.push({
          step: "eu_low_value_duty",
          ruleId: euLowValuePolicy.id,
          description: `EU low-value parcel <= €150: assessed €3 temporary customs duty for distinct subheading category ${subheading}.`,
          citation: euLowValuePolicy.citation,
          sourceUrl: euLowValuePolicy.sourceUrl,
          effectiveFrom: euLowValuePolicy.effectiveFrom,
          effectiveTo: euLowValuePolicy.effectiveTo,
        });
      }

      if (
        euLowValuePolicy.unionHandlingFee &&
        isEffectiveAt(
          effectiveAt,
          euLowValuePolicy.unionHandlingFee.effectiveFrom,
          euLowValuePolicy.unionHandlingFee.effectiveTo,
        )
      ) {
        unionHandlingFee = convertMoney(
          euLowValuePolicy.unionHandlingFee.amount,
          euLowValuePolicy.unionHandlingFee.currency,
          currency,
          fxRates,
        );
        trace.push({
          step: "eu_union_handling_fee",
          ruleId: `${euLowValuePolicy.id}:handling`,
          description: "EU low-value parcel <= €150: assessed €2 Union handling fee.",
          citation: euLowValuePolicy.citation,
          sourceUrl: euLowValuePolicy.sourceUrl,
          effectiveFrom: euLowValuePolicy.unionHandlingFee.effectiveFrom,
          effectiveTo: euLowValuePolicy.unionHandlingFee.effectiveTo,
        });
      }
    }
  }

  // Step 4: Parcel-level duty & VAT de minimis checks (intrinsic / cif)
  let parcelDutyDeMinimis = false;
  let parcelVatDeMinimis = false;

  if (!isDomestic && destRule) {
    const dutyThreshold = destRule.deMinimis.dutyRelief;
    if (dutyThreshold && !euLowValueActive && dutyThreshold.basis !== "tax_amount") {
      const basisVal =
        dutyThreshold.basis === "cif"
          ? subtotalAfterDiscount + totalShipping
          : subtotalAfterDiscount;
      const basisConverted = convertMoney(basisVal, currency, dutyThreshold.currency, fxRates);
      if (basisConverted <= dutyThreshold.amount) {
        parcelDutyDeMinimis = true;
        trace.push({
          step: "duty_de_minimis",
          description: `Parcel value is within ${destRule.iso2} duty de minimis (${dutyThreshold.basis}).`,
          sourceUrl: destRule.sourceUrl,
          readDate: destRule.readDate,
        });
      }
    }

    const vatThreshold = destRule.deMinimis.vatRelief;
    if (vatThreshold && vatThreshold.basis !== "tax_amount") {
      const basisVal =
        vatThreshold.basis === "cif"
          ? subtotalAfterDiscount + totalShipping
          : subtotalAfterDiscount;
      const basisConverted = convertMoney(basisVal, currency, vatThreshold.currency, fxRates);
      if (basisConverted <= vatThreshold.amount) {
        parcelVatDeMinimis = true;
        trace.push({
          step: "vat_de_minimis",
          description: `Parcel value is within ${destRule.iso2} ${destRule.taxName} de minimis (${vatThreshold.basis}).`,
          sourceUrl: destRule.sourceUrl,
          readDate: destRule.readDate,
        });
      }
    }
  }

  // Step 5: Compute per-line duty and import tax
  const lineOutputs: QuoteLineOutput[] = [];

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
    } else if (euLowValueActive) {
      dutyRatePct = null;
      dutyMethod = "eu_low_value_per_subheading";
      lineDuty = euLowValueDutyByLine.get(line.id) ?? 0;
      if (line.hs6 && destRule?.tariffJurisdiction) {
        const entry = getTariffEntry(pack, destRule.tariffJurisdiction, line.hs6, effectiveAt);
        if (entry) {
          nationalCode = entry.nationalCode;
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
    let importTaxRatePct = destRule?.standardRatePct ?? 0;
    if (rawItem.vertical && destRule) {
      const vPack = getVerticalPack(rawItem.vertical);
      const override = vPack?.taxOverride?.(rawItem, destContext);
      if (override) {
        importTaxRatePct = override.ratePct;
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
    if (destRule && !parcelVatDeMinimis && importTaxRatePct > 0) {
      if (isDomestic && rawItem.taxMode === "gross") {
        // Domestic gross price already includes local VAT
        lineImportTax = 0;
      } else {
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
      lineLandedTotal: money(
        line.customsValueNet + line.allocatedShipping + lineDuty + lineImportTax,
        currency,
      ),
    });
  }

  // Step 6: Parcel-level tax_amount de minimis (e.g., Switzerland CHF 5 minimum collection threshold)
  if (!isDomestic && destRule) {
    const dutyTaxAmountThreshold = destRule.deMinimis.dutyRelief;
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
            l.lineLandedTotal = money(
              l.customsValueNet.amount + l.allocatedShipping.amount + l.importTax.amount,
              currency,
            );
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

    const vatTaxAmountThreshold = destRule.deMinimis.vatRelief;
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
          for (const l of lineOutputs) {
            l.importTax = money(0, currency);
            l.lineLandedTotal = money(
              l.customsValueNet.amount + l.allocatedShipping.amount + l.duty.amount,
              currency,
            );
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

  const importCharges = totalDuty + unionHandlingFee + totalImportTax + brokerageContractualMinor;
  const goodsAndShipping = subtotalAfterDiscount + totalShipping;

  const checkoutTotal =
    req.incoterms === "DDP" ? goodsAndShipping + importCharges : goodsAndShipping;
  const dueOnDelivery = req.incoterms === "DDP" ? 0 : importCharges;
  const landedTotal = checkoutTotal + dueOnDelivery;

  const collectedAtCheckout = ["goods", "shipping"];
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

  if (destRule) {
    trace.push({
      step: "destination_tax_summary",
      description: `Evaluated ${destRule.name} (${destRule.iso2}) ${destRule.taxName} (${destRule.standardRatePct}%, base: ${destRule.valuationBase}) under ${req.incoterms}.`,
      sourceUrl: destRule.sourceUrl,
      readDate: destRule.readDate,
    });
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
      brokerageContractual: money(brokerageContractualMinor, currency),
      checkoutTotal: money(checkoutTotal, currency),
      dueOnDelivery: money(dueOnDelivery, currency),
      landedTotal: money(landedTotal, currency),
    },
    collection: {
      collectedAtCheckout,
      expectedAtImport,
      payer: req.incoterms === "DDP" ? "merchant" : "buyer",
    },
    ...(carrierBrokerageOut ? { carrierBrokerage: carrierBrokerageOut } : {}),
    trace,
    unknowns,
  };
}
