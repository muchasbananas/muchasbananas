import { convertMoney, money } from "./money.js";
import { quoteLandedCost } from "./quote.js";
import { evaluateShipmentRequirements } from "./requirements.js";
import { getCountryRule, getTariffEntry, loadDefaultRulePack, type RulePack } from "./rulepack.js";
import {
  type CustomsDocumentsBundle,
  type CustomsDocumentsRequest,
  CustomsDocumentsRequestSchema,
} from "./schemas.js";
import {
  EyewearAttrsSchema,
  isPrescriptionEyewear,
  resolveFdaProductCode,
} from "./verticals/eyewear.js";

export interface DocumentsOptions {
  rulePack?: RulePack;
}

export function buildCustomsDocuments(
  input: CustomsDocumentsRequest,
  options?: DocumentsOptions,
): CustomsDocumentsBundle {
  const req = CustomsDocumentsRequestSchema.parse(input);
  const pack = options?.rulePack ?? loadDefaultRulePack();
  const effectiveAt = req.asOf ?? req.quoteRequest.asOf ?? pack.manifest.knownAt.slice(0, 10);

  const quote = quoteLandedCost({ ...req.quoteRequest, asOf: effectiveAt }, { rulePack: pack });
  const requirements = evaluateShipmentRequirements(
    {
      asOf: effectiveAt,
      origin: req.quoteRequest.origin,
      destination: req.quoteRequest.destination,
      incoterms: req.quoteRequest.incoterms,
      buyerType: req.quoteRequest.buyerType,
      currency: req.quoteRequest.currency,
      shipping: req.quoteRequest.shipping,
      discount: req.quoteRequest.discount,
      merchantCompliance: req.merchantCompliance,
      items: req.quoteRequest.items,
    },
    { rulePack: pack },
  );

  const currency = quote.currency;
  const destRule = getCountryRule(pack, req.quoteRequest.destination.country);

  const invoiceLines = quote.lines.map((qLine, idx) => {
    const rawItem = req.quoteRequest.items[idx];
    return {
      lineId: qLine.id,
      description: rawItem?.description ?? `Item ${qLine.id} (HS ${qLine.hs6 ?? "unclassified"})`,
      hs6: qLine.hs6,
      nationalCode: qLine.nationalCode,
      originCountry: qLine.originCountry,
      quantity: qLine.quantity,
      unitValueNet: qLine.unitNet,
      lineValueNet: qLine.customsValueNet,
      netWeightGrams: rawItem?.netWeightGrams ?? null,
    };
  });

  const cn23Items = invoiceLines.map((line) => ({
    description: line.description,
    quantity: line.quantity,
    netWeightGrams: (line.netWeightGrams ?? 0) * line.quantity,
    value: line.lineValueNet,
    hs6: line.hs6,
    originCountry: line.originCountry,
  }));

  const totalNetWeightGrams = cn23Items.reduce((acc, item) => acc + item.netWeightGrams, 0);

  // Origin Declaration (if any lines qualify for FTA)
  const ftaLineIds: string[] = [];
  const ftaPrograms = new Set<string>();
  const ftaOrigins = new Set<string>();

  if (destRule?.tariffJurisdiction) {
    for (const qLine of quote.lines) {
      if (qLine.hs6 && qLine.originCountry) {
        const entry = getTariffEntry(pack, destRule.tariffJurisdiction, qLine.hs6, effectiveAt);
        const fta = entry?.ftaRates[qLine.originCountry];
        if (entry && fta && fta.ratePct < entry.mfnRatePct) {
          ftaLineIds.push(qLine.id);
          ftaPrograms.add(fta.program);
          ftaOrigins.add(qLine.originCountry);
        }
      }
    }
  }

  let originDeclaration: CustomsDocumentsBundle["originDeclaration"] = null;
  if (ftaLineIds.length > 0 && destRule) {
    const threshold = destRule.originDeclarationThreshold;
    const exceedsThreshold =
      threshold !== null &&
      convertMoney(quote.totals.subtotal.amount, currency, threshold.currency, pack.fx.rates) >
        threshold.amount;

    const exporterRef = req.merchantCompliance?.rexOrApprovedExporterNumber ?? null;
    const originList = [...ftaOrigins].join("/");
    const programList = [...ftaPrograms].join(", ");

    originDeclaration = {
      eligible: true,
      program: programList,
      requiresFormalCertificate: exporterRef ? false : threshold === null ? null : exceedsThreshold,
      exporterRef,
      coveredLineIds: ftaLineIds,
      statementText: `The exporter of the products covered by this document${exporterRef ? ` (customs authorization No. ${exporterRef})` : ""} declares that, except where otherwise clearly indicated, these products are of ${originList} preferential origin.`,
    };
  }

  // FDA Drop Ball Certificate (for US-bound eyewear lines requiring Drop Ball)
  let fdaDropBallCertificate: CustomsDocumentsBundle["fdaDropBallCertificate"] = null;
  if (req.quoteRequest.destination.country === "US") {
    const coveredLines: {
      lineId: string;
      productCode: string;
      testingMethod: "statistical_batch" | "individual_glass";
    }[] = [];

    for (const item of req.quoteRequest.items) {
      if (item.vertical?.toLowerCase() === "eyewear" && item.verticalAttrs) {
        const parsed = EyewearAttrsSchema.safeParse(item.verticalAttrs);
        if (parsed.success) {
          const code = resolveFdaProductCode(parsed.data);
          const fdaRecord = pack.fdaEyewear.productCodes[code];
          if (fdaRecord?.dropBallRequired) {
            coveredLines.push({
              lineId: item.id,
              productCode: code,
              // 21 CFR 801.410(c)(3): only glass lenses for prescription use are tested one by one.
              testingMethod:
                parsed.data.lensMaterial === "glass" && isPrescriptionEyewear(parsed.data)
                  ? "individual_glass"
                  : "statistical_batch",
            });
          }
        }
      }
    }

    if (coveredLines.length > 0) {
      fdaDropBallCertificate = {
        regulation: "21 CFR 801.410",
        fdaEstablishmentRegistration: req.merchantCompliance?.fdaEstablishmentRegistration ?? null,
        lotEvidenceId: req.merchantCompliance?.dropBallLotEvidenceId ?? null,
        coveredLines,
        declarationText:
          "We hereby certify that the lenses in the eyewear items listed above meet the impact-resistance requirements of U.S. FDA 21 CFR 801.410 (Drop Ball Test).",
      };
    }
  }

  return {
    rulesetVersion: pack.manifest.rulesetVersion,
    effectiveAt,
    knownAt: pack.manifest.knownAt,
    commercialInvoice: {
      invoiceNumber: req.invoiceNumber,
      orderId: req.orderId,
      date: effectiveAt,
      incoterms: req.quoteRequest.incoterms,
      currency,
      shipper: req.shipper,
      consignee: req.consignee,
      lines: invoiceLines,
      goodsSubtotalNet: quote.totals.subtotal,
      shipping: quote.totals.shipping,
      totalInvoiceValue: money(
        quote.totals.subtotal.amount + quote.totals.shipping.amount,
        currency,
      ),
    },
    cn23: {
      category: "sale_of_goods",
      totalNetWeightGrams,
      totalCustomsValue: quote.totals.subtotal,
      items: cn23Items,
    },
    originDeclaration,
    fdaDropBallCertificate,
    blockers: requirements.blockers,
  };
}
