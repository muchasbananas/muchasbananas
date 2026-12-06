import { claimsForOutput, linkResponseToClaims } from "./evidence-pack.js";
import { convertMoney } from "./money.js";
import {
  activeThreshold,
  getCountryRule,
  getTariffEntry,
  loadDefaultRulePack,
  type RulePack,
} from "./rulepack.js";
import {
  type Blocker,
  type CarrierHint,
  type CheckoutBuyerId,
  type RequiredDocument,
  type RequirementsRequest,
  RequirementsRequestSchema,
  type RequirementsResponse,
  type TraceStep,
  type UnknownItem,
} from "./schemas.js";
import { getVerticalPack, type ShipmentContext } from "./verticals/index.js";

export interface RequirementsOptions {
  rulePack?: RulePack;
}

export function evaluateShipmentRequirements(
  input: RequirementsRequest,
  options?: RequirementsOptions,
): RequirementsResponse {
  const req = RequirementsRequestSchema.parse(input);
  const pack = options?.rulePack ?? loadDefaultRulePack();
  const effectiveAt = req.asOf ?? pack.manifest.knownAt.slice(0, 10);
  const currency = req.currency.toUpperCase();
  const fxRates = pack.fx.rates;

  const checkoutFields: CheckoutBuyerId[] = [];
  const carrierHints: CarrierHint[] = [];
  const requiredDocuments: RequiredDocument[] = [];
  const blockers: Blocker[] = [];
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
    blockers.push({
      code: "UNKNOWN_DESTINATION_COUNTRY",
      message: `No compliance rules loaded for destination ${req.destination.country}.`,
      remediation: "Verify the destination country code or use a supported market.",
    });
  }

  // Compute goods subtotal in quote currency for threshold checks
  const goodsSubtotalMinor = req.items.reduce(
    (acc, item) =>
      acc +
      convertMoney(item.unitPrice.amount, item.unitPrice.currency, currency, fxRates) *
        item.quantity,
    0,
  );
  const discountMinor = req.discount
    ? convertMoney(req.discount.amount, req.discount.currency, currency, fxRates)
    : 0;
  const netGoodsValueMinor = Math.max(0, goodsSubtotalMinor - discountMinor);

  if (!isDomestic && destRule) {
    // 1. Checkout buyer ID fields (e.g., KR PCCC, EU/GB B2B VAT/EORI)
    for (const idSpec of destRule.checkoutBuyerIds) {
      if (idSpec.appliesTo === "ALL" || idSpec.appliesTo === req.buyerType) {
        checkoutFields.push(idSpec);

        const provided = req.buyerIdsProvided?.[idSpec.field];
        // Where the evidence marks the rule as our checkout policy, say so instead of
        // attributing it to the destination's law.
        const isPolicy = (code: string) => {
          const claims = claimsForOutput(destRule.iso2, code);
          return claims.length > 0 && claims.every((c) => c.kind === "policy");
        };
        const missingCode = `MISSING_BUYER_ID_${idSpec.field.toUpperCase()}`;
        const invalidCode = `INVALID_BUYER_ID_${idSpec.field.toUpperCase()}`;
        if (idSpec.required && !provided) {
          blockers.push({
            code: missingCode,
            message: isPolicy(missingCode)
              ? `Muchas Bananas checkout policy requires buyer ${idSpec.label} (${idSpec.field}) for ${req.buyerType} shipments to ${destRule.name}. This is our policy, not a legal requirement of ${destRule.name}.`
              : `${destRule.name} requires buyer ${idSpec.label} (${idSpec.field}) for ${req.buyerType} shipments.`,
            remediation: `Collect ${idSpec.label} at checkout and pass buyerIdsProvided.${idSpec.field}.`,
            sourceUrl: destRule.sourceUrl,
          });
        } else if (provided && idSpec.pattern) {
          const regex = new RegExp(idSpec.pattern);
          if (!regex.test(provided)) {
            blockers.push({
              code: invalidCode,
              message: isPolicy(invalidCode)
                ? `Provided ${idSpec.label} ("${provided}") does not match the format our checkout accepts (${idSpec.pattern}). This format check is Muchas Bananas policy, not a legal format of ${destRule.name}.`
                : `Provided ${idSpec.label} ("${provided}") does not match required format ${idSpec.pattern}.`,
              remediation: `Prompt buyer to enter a valid ${idSpec.label}.`,
              sourceUrl: destRule.sourceUrl,
            });
          }
        }
      }
    }

    // 2. DAP explicit buyer consent
    if (req.incoterms === "DAP") {
      checkoutFields.push({
        field: "dap_consent",
        label: "Buyer Acknowledgement of Import Duties & Taxes Due on Delivery (DAP)",
        appliesTo: "ALL",
        required: true,
      });

      if (!req.dapConsentConfirmed) {
        blockers.push({
          code: "DAP_BUYER_CONSENT_REQUIRED",
          message:
            "DAP shipments require explicit buyer acknowledgement that import duties, taxes, and carrier disbursement fees are payable upon delivery.",
          remediation: "Obtain buyer checkbox confirmation and set dapConsentConfirmed: true.",
        });
      }
    }

    // 3. Base cross-border documents (Commercial Invoice, CN23)
    requiredDocuments.push({
      code: "COMMERCIAL_INVOICE",
      name: "Commercial Invoice",
      required: true,
      reason: `Operational customs documentation requirement (unverified): cross-border shipments from ${req.origin.country} to ${destRule.iso2} normally require a commercial invoice; confirm destination and carrier rules.`,
      verification: "unverified",
    });

    const simplifiedEntry = activeThreshold(destRule.deMinimis.simplifiedEntry, effectiveAt);
    if (simplifiedEntry) {
      const valueInSimplCurr = convertMoney(
        netGoodsValueMinor,
        currency,
        simplifiedEntry.currency,
        fxRates,
      );
      if (valueInSimplCurr <= simplifiedEntry.amount) {
        requiredDocuments.push({
          code: "CN23",
          name: "CN23 Customs Declaration",
          required: false,
          reason:
            "Operational postal hint (unverified): postal carriers often require CN23 for parcels within low-value thresholds; check carrier rules and whether H7/postal conditions or prohibitions apply.",
          verification: "unverified",
        });
      }
    }

    // 4. Per-item origin, FTA proof, docCodes (e.g., IL Y864), and VerticalPack compliance
    let anyFtaEligible = false;
    const ftaPrograms = new Set<string>();

    const shipmentContext: ShipmentContext = {
      asOf: effectiveAt,
      originCountry: req.origin.country,
      destination: {
        country: destRule.iso2,
        region: req.destination.region ?? null,
        tariffJurisdiction: destRule.tariffJurisdiction,
      },
      incoterms: req.incoterms,
      buyerType: req.buyerType,
      merchantCompliance: req.merchantCompliance,
      rulePack: pack,
    };

    for (const item of req.items) {
      let resolvedHs6 = item.hs6 ?? null;
      const vPack = getVerticalPack(item.vertical);

      if (!resolvedHs6 && vPack?.classify && item.verticalAttrs) {
        resolvedHs6 = vPack.classify(item.verticalAttrs).hs6;
      }

      if (!item.originCountry) {
        if (req.incoterms === "DDP") {
          blockers.push({
            code: "MISSING_ORIGIN_COUNTRY_DDP",
            lineId: item.id,
            message: `Line ${item.id} is missing originCountry; DDP exports require a declared country of origin on every SKU.`,
            remediation: "Populate originCountry (ISO2) on the SKU before creating a DDP shipment.",
          });
        } else {
          unknowns.push({
            code: "MISSING_ORIGIN_COUNTRY",
            lineId: item.id,
            field: "originCountry",
            message: `Line ${item.id} is missing originCountry; preferential origin and surcharges cannot be evaluated.`,
            severity: "warning",
          });
        }
      }

      if (resolvedHs6 && item.originCountry && destRule.tariffJurisdiction) {
        const entry = getTariffEntry(pack, destRule.tariffJurisdiction, resolvedHs6, effectiveAt);
        const fta = entry?.ftaRates[item.originCountry];
        if (entry && fta && fta.ratePct < entry.mfnRatePct) {
          anyFtaEligible = true;
          ftaPrograms.add(fta.program);
          if (fta.docCode) {
            carrierHints.push({
              code: `FTA_DOC_CODE_${fta.docCode}`,
              label: `Customs Document Code (${fta.program})`,
              value: fta.docCode,
              sourceUrl: entry.sourceUrl,
            });
          }
        }
      }

      if (vPack) {
        const vResult = vPack.compliance(shipmentContext, item);
        carrierHints.push(...vResult.carrierHints);
        requiredDocuments.push(...vResult.requiredDocuments);
        blockers.push(...vResult.blockers);
        trace.push({
          step: "vertical_compliance",
          lineId: item.id,
          ruleId: `vertical:${vPack.id}`,
          description: `Evaluated compliance rules for vertical pack "${vPack.id}".`,
        });
      }
    }

    // 5. Origin proof document (Invoice Declaration vs. EUR.1)
    if (anyFtaEligible) {
      const threshold = destRule.originDeclarationThreshold;
      const exceedsThreshold =
        threshold !== null &&
        convertMoney(netGoodsValueMinor, currency, threshold.currency, fxRates) > threshold.amount;

      const programsLabel = [...ftaPrograms].join(", ");
      const hasExporterAuthorization = Boolean(req.merchantCompliance?.rexOrApprovedExporterNumber);
      if (threshold === null && !hasExporterAuthorization) {
        // The value limit for an origin statement by any exporter is set by each agreement, not by
        // the destination country, and it is not modelled here. Do not fall through to an
        // ordinary invoice declaration: above the agreement's limit it would be invalid.
        unknowns.push({
          code: "ORIGIN_PROOF_THRESHOLD_UNKNOWN",
          field: "merchantCompliance.rexOrApprovedExporterNumber",
          message: `${destRule.name} has no modelled value limit for origin statements under ${programsLabel}; the limit is set by the agreement. Check its origin rules: above that limit, an origin declaration needs an approved exporter or REX number, or the goods need a movement certificate.`,
          severity: "warning",
        });
        requiredDocuments.push({
          code: "PREFERENTIAL_ORIGIN_PROOF",
          name: "Proof of preferential origin (origin declaration or movement certificate, depending on the agreement and consignment value)",
          required: true,
          reason: `Required to claim preferential tariff treatment under ${programsLabel}. Which proof is valid depends on the agreement's value limit, which is not modelled for ${destRule.iso2}.`,
          sourceUrl: destRule.sourceUrl,
        });
      } else if (exceedsThreshold && !hasExporterAuthorization) {
        requiredDocuments.push({
          code: "EUR1_MOVEMENT_CERTIFICATE",
          name: "EUR.1 Movement Certificate (or Approved Exporter / REX Authorization)",
          required: true,
          reason: `Consignment exceeds invoice origin declaration threshold (${threshold.amount / 100} ${threshold.currency}) under ${programsLabel}.`,
          sourceUrl: destRule.sourceUrl,
        });
      } else {
        requiredDocuments.push({
          code: "ORIGIN_DECLARATION",
          name: "Invoice Origin Declaration",
          required: true,
          reason: `Required to claim preferential tariff treatment under ${programsLabel}.`,
          sourceUrl: destRule.sourceUrl,
        });
      }
    }

    trace.push({
      step: "requirements_evaluated",
      description: `Evaluated checkout fields, carrier hints, documents, and blockers for ${req.origin.country} -> ${destRule.iso2} (${req.incoterms}, ${req.buyerType}).`,
      sourceUrl: destRule.sourceUrl,
      readDate: destRule.readDate,
    });
  }

  // Deduplicate documents by code
  const dedupedDocs: RequiredDocument[] = [];
  const seenDocCodes = new Set<string>();
  for (const doc of requiredDocuments) {
    if (!seenDocCodes.has(doc.code)) {
      seenDocCodes.add(doc.code);
      dedupedDocs.push(doc);
    }
  }

  return linkResponseToClaims({
    rulesetVersion: pack.manifest.rulesetVersion,
    effectiveAt,
    knownAt: pack.manifest.knownAt,
    checkoutFields,
    carrierHints,
    requiredDocuments: dedupedDocs,
    blockers,
    trace,
    unknowns,
  });
}
