/**
 * The calculation rule catalogue: which rule types apply to a destination, with their parameters.
 * Data: rules/calculation/<JURISDICTION>.json. Each rule type is implemented once, as pure
 * functions in this folder; the quote engine runs the rules a destination's data lists. Adding a
 * country whose mechanisms already exist takes data and evidence only.
 *
 * Text in the data states the law of one jurisdiction (lead sentences, notes, citations). The
 * rule type builds the trace step around it; it never names a country itself.
 */
import { z } from "zod";
import {
  BuyerTypeSchema,
  CurrencyCodeSchema,
  Iso2Schema,
  IsoDateSchema,
  OriginProofSchema,
  QuoteLineOutputSchema,
} from "../schemas.js";
import { type DataWarningKey, dataWarningKey } from "../warnings.js";

/**
 * A key of an unknowns[] entry in the warning registry (warnings.ts). The data binds each warning
 * a rule type can emit to its code, which is part of the API.
 */
const WarningKeySchema = z.string().transform((k, ctx): DataWarningKey => {
  const key = dataWarningKey(k);
  if (key === null) {
    ctx.addIssue({
      code: "custom",
      message: `${k} is not an unknowns[] key of the warning registry`,
    });
    return z.NEVER;
  }
  return key;
});

const MoneySchema = z.object({
  amount: z.number().int().nonnegative(),
  currency: CurrencyCodeSchema,
});

const TraceTextSchema = z.object({
  /** The trace step name (part of the API output). */
  step: z.string().regex(/^[a-z0-9_]+$/),
  citation: z.string().min(1).optional(),
  sourceUrl: z.string().url().optional(),
});

/** What goes into an amount a tax is charged on. */
export const BaseComponentSchema = z.enum([
  "goods",
  "shipping",
  "duty",
  "handlingFee",
  "brokerage",
]);
export type BaseComponent = z.infer<typeof BaseComponentSchema>;

/** The parts of a line that identify an "item" for per-item amounts. */
export const ItemKeySchema = z.enum(["hs6", "description", "origin"]);
export type ItemKey = z.infer<typeof ItemKeySchema>;

/** Boolean request fields a rule may read (QuoteRequestSchema). */
const RequestFlagSchema = z.enum(["euIossImport", "gbSellerVatRegistered"]);
export type RequestFlag = z.infer<typeof RequestFlagSchema>;

/**
 * VAT on the sale instead of on the importation, for consignments up to an intrinsic value: the
 * importation is relieved and VAT is charged on the supply (IOSS, the UK low-value rules).
 */
export const SaleVatRuleSchema = z.object({
  type: z.literal("sale_vat"),
  id: z.string().min(1),
  /** Short name of the regime, used where only some lines fall under it ("the non-IOSS lines"). */
  name: z.string().min(1),
  /** The law the parameters come from. */
  basis: z.string().min(1),
  effectiveFrom: IsoDateSchema,
  effectiveTo: IsoDateSchema.nullable(),
  buyerTypes: z.array(BuyerTypeSchema).min(1),
  /** The consignment's intrinsic value (goods after discount) must not exceed this. */
  maxIntrinsicValue: MoneySchema,
  /**
   * Goods outside the regime, by HS prefix. "line": those lines are left out. "consignment": a
   * consignment containing them is left out entirely.
   */
  excludedGoods: z.object({
    hsPrefixes: z.array(z.string().regex(/^\d{2,6}$/)).min(1),
    scope: z.enum(["line", "consignment"]),
    note: z.string().min(1),
  }),
  /**
   * The regime applies only if the seller elects it, stated in this request field. Without it the
   * regime applies to every eligible consignment.
   */
  election: z.object({ requestField: RequestFlagSchema }).optional(),
  /** The seller must be registered for the VAT it collects; the request field says whether it is. */
  sellerRegistration: z
    .object({
      requestField: RequestFlagSchema,
      guidance: z.string().min(1),
      warnings: z.object({ notRegistered: WarningKeySchema, unstated: WarningKeySchema }),
    })
    .optional(),
  /** A business customer with a well-formed VAT number accounts for the VAT itself. */
  reverseCharge: z
    .object({
      buyerTypes: z.array(BuyerTypeSchema).min(1),
      /** The checkoutBuyerIds field whose pattern the customer's number must match. */
      buyerIdField: z.string().min(1),
      /** How the tax summary names the outcome. */
      summary: z.string().min(1),
      trace: TraceTextSchema.extend({ lead: z.string().min(1) }),
      warnings: z.object({ idMissing: WarningKeySchema, idInvalid: WarningKeySchema }),
    })
    .optional(),
  /** The taxable amount: these components, plus those charged at checkout under DDP. */
  base: z.object({
    components: z.array(BaseComponentSchema).min(1),
    atCheckoutUnderDdp: z.array(BaseComponentSchema),
  }),
  trace: TraceTextSchema.extend({
    /** First clause: why no VAT is due on the importation. */
    lead: z.string().min(1),
    /** Who collects the VAT on the sale, and when. */
    collection: z.string().min(1),
    /** Appended to the base sentence when components are added at checkout under DDP. */
    atCheckoutNote: z.string().min(1),
    notes: z.string().min(1).optional(),
    /** Appended to `notes` when brokerage is in the base. */
    brokerageNote: z.string().min(1).optional(),
  }),
  /** What the quote assumes under DAP about duty and fees on such an import (unverified). */
  dapAssumption: z.string().min(1).optional(),
  /** What the quote assumes in applying the rule; ends every trace step of the rule. */
  assumptions: z.string().min(1).optional(),
  warnings: z.object({
    excludedGoods: WarningKeySchema,
    notAvailableDomestic: WarningKeySchema.optional(),
    notAvailableElsewhere: WarningKeySchema.optional(),
    buyerType: WarningKeySchema.optional(),
    notInForce: WarningKeySchema.optional(),
    overLimit: WarningKeySchema.optional(),
    electionUnknownDuty: WarningKeySchema.optional(),
    electionUnknownDutyAndVat: WarningKeySchema.optional(),
    electionUnknownVat: WarningKeySchema.optional(),
  }),
});
export type SaleVatRule = z.infer<typeof SaleVatRuleSchema>;

/**
 * A flat customs duty per item that replaces ad valorem duty on low-value consignments. Its
 * amounts, dates and buyer types are the destination tariff's `lowValuePolicy`.
 */
export const FlatItemDutyRuleSchema = z.object({
  type: z.literal("flat_item_duty"),
  id: z.string().min(1),
  parameters: z.literal("tariff.lowValuePolicy"),
  /** The tariff evidence paths of the parameters; the trace links the claims that bind them. */
  claimPaths: z.array(z.string().min(1)),
  /** The kind of sale the rule covers, as the trace names it. */
  saleKind: z.string().min(1),
  dutyMethod: QuoteLineOutputSchema.shape.dutyMethod,
  /**
   * Lines with a preferential rate keep it, unless they fall under this sale_vat rule (by id).
   */
  preferenceKeepsRateOutside: z.string().min(1).optional(),
  items: z.object({
    keys: z.array(ItemKeySchema).min(1),
    /** The declaration assumption behind the keys, as the trace names it. */
    assumption: z.string().min(1),
    /** A key another declaration type leaves out; a warning says when that gives fewer items. */
    fewerWithout: ItemKeySchema.optional(),
  }),
  /** A day on which whether the rule still applies is unresolved. */
  endDateAmbiguousOn: IsoDateSchema.optional(),
  trace: TraceTextSchema,
  warnings: z.object({
    fewerItems: WarningKeySchema.optional(),
    endDateAmbiguous: WarningKeySchema.optional(),
    missingTariffCell: WarningKeySchema,
  }),
});
export type FlatItemDutyRule = z.infer<typeof FlatItemDutyRuleSchema>;

/** A fee per item. Its amount, dates and buyer types are the tariff's `handlingFeePolicy`. */
export const HandlingFeeRuleSchema = z.object({
  type: z.literal("handling_fee"),
  id: z.string().min(1),
  parameters: z.literal("tariff.handlingFeePolicy"),
  claimPaths: z.array(z.string().min(1)),
  name: z.string().min(1),
  saleKind: z.string().min(1),
  items: z.object({ keys: z.array(ItemKeySchema).min(1) }),
  trace: TraceTextSchema,
  /** The fee is part of the import VAT base of lines that pay import VAT. */
  importVatBase: TraceTextSchema.extend({ legalBasis: z.string().min(1) }),
  /** How the fee is taxed on lines under a sale_vat rule (by id). */
  underSaleVat: TraceTextSchema.extend({
    rule: z.string().min(1),
    lead: z.string().min(1),
    ddp: z.string().min(1),
    dap: z.string().min(1),
  }).optional(),
});
export type HandlingFeeRule = z.infer<typeof HandlingFeeRuleSchema>;

/**
 * Additional duties by origin from an overlay (the US Chapter 99 duties), with notices for what
 * the overlay leaves out.
 */
export const OriginSurchargesRuleSchema = z.object({
  type: z.literal("origin_surcharges"),
  id: z.string().min(1),
  overlay: z.literal("usCh99"),
  scopeNotice: z.object({
    warning: WarningKeySchema,
    params: z.record(z.string(), z.string()),
  }),
  /** Proposed measures not applied: a warning for lines of the named origins from `from`. */
  proposals: z.array(
    z.object({
      id: z.string().min(1),
      basis: z.string().min(1),
      from: IsoDateSchema,
      /** ISO2 countries, or a tariff jurisdiction for any of its countries. */
      origins: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),
      warning: WarningKeySchema,
      params: z.record(z.string(), z.string()),
    }),
  ),
});
export type OriginSurchargesRule = z.infer<typeof OriginSurchargesRuleSchema>;

/** A subdivision code (ISO 3166-2, without the country prefix): "ON", not "CA-ON". */
const RegionCodeSchema = z.string().regex(/^[A-Z0-9]{1,3}$/);

/**
 * A rate on import that depends on the buyer's region (a province or state): a row of the
 * destination's `reducedRates` replaces the standard rate for buyers resident in the regions it
 * lists. The rates and what they cover are the country data's (and its claims); this rule names
 * which region each row is for and the buyer types it applies to.
 */
export const RegionalRateRuleSchema = z.object({
  type: z.literal("regional_rate"),
  id: z.string().min(1),
  /** The law the region mapping and buyer types come from. */
  basis: z.string().min(1),
  /** How the trace names a region ("province"). */
  regionName: z.string().min(1),
  /** The `reducedRates` category this rule decides; the generic reduced-rate warning leaves it out. */
  decidesCategory: z.literal("provincial"),
  /** Buyer types charged the regional rate; others pay the standard rate (`otherBuyers` says why). */
  buyerTypes: z.array(BuyerTypeSchema).min(1),
  regions: z
    .array(
      z.object({
        codes: z.array(RegionCodeSchema).min(1),
        /** The `ratePct` of the destination's `reducedRates` row for these regions. */
        reducedRatePct: z.number().min(0),
      }),
    )
    .min(1),
  /** Regions where only the standard rate is charged on import. */
  standardOnly: z.object({ codes: z.array(RegionCodeSchema).min(1), note: z.string().min(1) }),
  /** Regions where a separate regional tax, which the quote does not compute, may be due. */
  separateTax: z.object({
    codes: z.array(RegionCodeSchema).min(1),
    note: z.string().min(1),
    warning: WarningKeySchema,
  }),
  /** Why the other buyer types pay the standard rate, and what the quote assumes. */
  otherBuyers: z.string().min(1),
  trace: TraceTextSchema.extend({
    /** What the quote assumes in charging the regional rate (unverified). */
    assumption: z.string().min(1),
  }),
  warnings: z.object({ regionMissing: WarningKeySchema, regionUnknown: WarningKeySchema }),
});
export type RegionalRateRule = z.infer<typeof RegionalRateRuleSchema>;

/**
 * How far the transport costs of a consignment are part of each base: the customs value (duty)
 * may include them only up to the place where the goods enter the customs territory, while the
 * import VAT base includes them to the destination. The request states the part of `shipping` up
 * to the place of entry (`shippingToEntry`, a commercial figure such as a carrier's
 * apportionment); without it the duty base keeps the whole shipping charge, an upper bound.
 */
export const CustomsValueTransportRuleSchema = z.object({
  type: z.literal("customs_value_transport"),
  id: z.string().min(1),
  basis: z.string().min(1),
  dutyBase: z.literal("to_place_of_entry"),
  importVatBase: z.literal("to_destination"),
  /** The tariff evidence paths of the parameters; the trace links the claims that bind them. */
  claimPaths: z.array(z.string().min(1)).min(1),
  trace: TraceTextSchema,
  warnings: z.object({ unstated: WarningKeySchema }),
});
export type CustomsValueTransportRule = z.infer<typeof CustomsValueTransportRuleSchema>;

/**
 * Costs the import VAT base includes beyond the valuation base: the carrier's charges related to
 * the transport up to the destination, which the request states as `carrierBrokerage.contractual`
 * (a commercial figure). They are spread over the lines that pay import VAT by customs value.
 */
export const ImportVatRelatedCostsRuleSchema = z.object({
  type: z.literal("import_vat_related_costs"),
  id: z.string().min(1),
  basis: z.string().min(1),
  /** What the base includes, in the law's terms (bound by a claim). */
  includes: z.literal("transport_and_related_services_to_destination"),
  /** The request amount the quote takes as such costs (a Muchas Bananas reading, bound by a policy claim). */
  requestAmount: z.literal("carrierBrokerage.contractual"),
  claimPaths: z.array(z.string().min(1)).min(1),
  trace: TraceTextSchema.extend({ lead: z.string().min(1) }),
  warnings: z.object({ unstated: WarningKeySchema }),
});
export type ImportVatRelatedCostsRule = z.infer<typeof ImportVatRelatedCostsRuleSchema>;

/**
 * What an agreement asks of the proof of preferential origin for the tariff preferences it
 * covers, and the questions of law a claim turns on. The quote names the proof, its text and its
 * conditions on each line whose origin has the preference (QuoteLineOutput.preference).
 */
export const OriginProofRuleSchema = z.object({
  type: z.literal("origin_proof"),
  id: z.string().min(1),
  /** The agreement and the origin rules that apply, as the line output names them. */
  agreement: z.string().min(1),
  /** First day the rule's statements hold (the origin rules they describe apply from then). */
  effectiveFrom: IsoDateSchema,
  /**
   * The tariff preferences (ftaRates keys) the rule covers. With `shippedFrom`, only for goods
   * shipped from that country. `originIndication` fills the origin into the declaration text.
   */
  covers: z
    .array(
      z.object({
        tariffKey: Iso2Schema,
        shippedFrom: Iso2Schema.optional(),
        originIndication: z.string().min(1).optional(),
      }),
    )
    .min(1),
  /** The proof that makes the preference apply, where the seller can give one. */
  proof: z
    .object({
      accepted: z.array(OriginProofSchema.exclude(["supplier_declaration", "none"])).min(1),
      /** The origin declaration text; `{origin}` stands for the cover's originIndication. */
      declarationText: z.string().includes("{origin}"),
      /** A condition with `hsPrefixes` applies to those goods only (a list rule, for example). */
      conditions: z
        .array(
          z.union([
            z.string().min(1),
            z.object({
              text: z.string().min(1),
              hsPrefixes: z.array(z.string().regex(/^\d{2,6}$/)).min(1),
            }),
          ]),
        )
        .min(1),
      /** Why a supplier's proof alone does not make the preference apply, and what to do. */
      supplierDeclarationOnly: z.string().min(1),
      /** Proof made out after export, and the repayment of duty already paid. */
      retrospective: z.string().min(1).optional(),
    })
    .optional(),
  /**
   * For goods of the origin shipped from a third country: the conditions that decide whether
   * the preference still applies, which the quote cannot check (PREFERENCE_INDIRECT_SHIPMENT).
   */
  indirect: z.object({ note: z.string().min(1) }).optional(),
  /** Questions of law the origin turns on that no source settles, by goods. */
  openQuestions: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9_]+$/),
        hsPrefixes: z.array(z.string().regex(/^\d{2,6}$/)).min(1),
        tariffKeys: z.array(Iso2Schema).min(1),
        question: z.string().min(1),
      }),
    )
    .default([]),
  citation: z.string().min(1),
  sourceUrl: z.string().url(),
});
export type OriginProofRule = z.infer<typeof OriginProofRuleSchema>;

export const CalculationRuleSchema = z.discriminatedUnion("type", [
  CustomsValueTransportRuleSchema,
  ImportVatRelatedCostsRuleSchema,
  SaleVatRuleSchema,
  FlatItemDutyRuleSchema,
  HandlingFeeRuleSchema,
  OriginSurchargesRuleSchema,
  RegionalRateRuleSchema,
  OriginProofRuleSchema,
]);
export type CalculationRule = z.infer<typeof CalculationRuleSchema>;

export const CalculationFileSchema = z
  .object({
    jurisdiction: z.string().regex(/^[A-Z]{2}$/),
    /** How the trace names the jurisdiction. */
    label: z.string().min(1),
    /** The destinations the rules apply to: a tariff jurisdiction's countries, or one country. */
    appliesTo: z.union([
      z.object({ tariffJurisdiction: z.string().regex(/^[A-Z]{2}$/) }),
      z.object({ country: Iso2Schema }),
    ]),
    /**
     * Goods moving between the countries of this tariff jurisdiction are not imported: the quote
     * treats them as domestic.
     */
    internalMarket: z.literal(true).optional(),
    rules: z.array(CalculationRuleSchema),
  })
  .superRefine((file, ctx) => {
    const ids = new Set<string>();
    for (const rule of file.rules) {
      if (ids.has(rule.id))
        ctx.addIssue({ code: "custom", message: `duplicate rule id ${rule.id}` });
      ids.add(rule.id);
    }
    const saleVat = new Set(file.rules.filter((r) => r.type === "sale_vat").map((r) => r.id));
    for (const rule of file.rules) {
      const ref =
        rule.type === "flat_item_duty"
          ? rule.preferenceKeepsRateOutside
          : rule.type === "handling_fee"
            ? rule.underSaleVat?.rule
            : undefined;
      if (ref !== undefined && !saleVat.has(ref)) {
        ctx.addIssue({ code: "custom", message: `${rule.id}: no sale_vat rule ${ref}` });
      }
    }
  });
export type CalculationFile = z.infer<typeof CalculationFileSchema>;

/** A rule with the label of the jurisdiction whose file holds it. */
export type Labelled<R> = R & { label: string };

/** The rules for a destination, by type. */
export interface DestinationRules {
  /** Goods moving between the destination and another country of its tariff jurisdiction are not imported. */
  internalMarket: boolean;
  saleVat: Labelled<SaleVatRule>[];
  flatItemDuty: Labelled<FlatItemDutyRule>[];
  handlingFee: Labelled<HandlingFeeRule>[];
  originSurcharges: Labelled<OriginSurchargesRule>[];
  regionalRate: Labelled<RegionalRateRule>[];
  customsValueTransport: Labelled<CustomsValueTransportRule>[];
  importVatRelatedCosts: Labelled<ImportVatRelatedCostsRule>[];
  originProof: Labelled<OriginProofRule>[];
}

/** Whether a file's `appliesTo` covers a destination country. */
function covers(file: CalculationFile, dest: { iso2: string; tariffJurisdiction: string | null }) {
  return "country" in file.appliesTo
    ? file.appliesTo.country === dest.iso2
    : dest.tariffJurisdiction !== null &&
        file.appliesTo.tariffJurisdiction === dest.tariffJurisdiction;
}

export function rulesFor(
  files: readonly CalculationFile[],
  dest: { iso2: string; tariffJurisdiction: string | null } | null,
): DestinationRules {
  const matched = dest ? files.filter((f) => covers(f, dest)) : [];
  const all = matched.flatMap((f) => f.rules.map((r) => ({ ...r, label: f.label })));
  const of = <T extends CalculationRule["type"]>(type: T) =>
    all.filter((r): r is Labelled<Extract<CalculationRule, { type: T }>> => r.type === type);
  return {
    internalMarket: matched.some((f) => f.internalMarket === true),
    saleVat: of("sale_vat"),
    flatItemDuty: of("flat_item_duty"),
    handlingFee: of("handling_fee"),
    originSurcharges: of("origin_surcharges"),
    regionalRate: of("regional_rate"),
    customsValueTransport: of("customs_value_transport"),
    importVatRelatedCosts: of("import_vat_related_costs"),
    originProof: of("origin_proof"),
  };
}

/** Every sale_vat rule in the catalogue, with whether it covers the destination. */
export function electiveSaleVatRules(
  files: readonly CalculationFile[],
  dest: { iso2: string; tariffJurisdiction: string | null } | null,
): { rule: SaleVatRule; coversDestination: boolean }[] {
  return files.flatMap((f) =>
    f.rules
      .filter((r): r is SaleVatRule => r.type === "sale_vat" && r.election !== undefined)
      .map((rule) => ({ rule, coversDestination: dest !== null && covers(f, dest) })),
  );
}
