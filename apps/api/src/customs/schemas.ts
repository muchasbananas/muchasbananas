import { z } from "zod";

export const Iso2Schema = z
  .string()
  .regex(/^[A-Z]{2}$/, "Must be a 2-letter uppercase ISO 3166-1 alpha-2 country code");

export const CurrencyCodeSchema = z
  .string()
  .regex(/^[A-Z]{3}$/, "Must be a 3-letter uppercase ISO 4217 currency code");

export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Must be an ISO date in YYYY-MM-DD format");

export const Hs6Schema = z
  .string()
  .regex(/^\d{6}$/, "Must be a 6-digit Harmonized System (HS6) code");

export const TariffJurisdictionSchema = z.enum(["EU", "GB", "US", "JP", "CA", "SG", "CH"]);
export type TariffJurisdiction = z.infer<typeof TariffJurisdictionSchema>;

export const IncotermsSchema = z.enum(["DDP", "DAP"]);
export type Incoterms = z.infer<typeof IncotermsSchema>;

export const BuyerTypeSchema = z.enum(["B2C", "B2B"]);
export type BuyerType = z.infer<typeof BuyerTypeSchema>;

export const TaxModeSchema = z.enum(["net", "gross"]);
export type TaxMode = z.infer<typeof TaxModeSchema>;

export const MoneyInputSchema = z.object({
  amount: z.number().int(),
  currency: CurrencyCodeSchema,
});
export type MoneyInput = z.infer<typeof MoneyInputSchema>;

export const MoneyOutputSchema = z.object({
  amount: z.number().int(),
  currency: CurrencyCodeSchema,
  decimals: z.number().int().min(0).max(3),
});
export type MoneyOutput = z.infer<typeof MoneyOutputSchema>;

// ---------------------------------------------------------------------------
// RulePack Schemas (Bitemporal)
// ---------------------------------------------------------------------------

export const FeedHealthEntrySchema = z.object({
  status: z.enum(["ok", "stale", "error"]),
  lastUpdated: z.string(),
  sourceUrl: z.string().url(),
});

export const ManifestSchema = z.object({
  rulesetVersion: z.string().min(1),
  knownAt: z.string().min(1),
  jurisdictions: z.array(TariffJurisdictionSchema),
  verticals: z.array(z.string()),
  feedHealth: z.record(z.string(), FeedHealthEntrySchema),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export const FtaRateSchema = z.object({
  ratePct: z.number().min(0),
  program: z.string().min(1),
  /** The proof of origin the preference needs, in words (shown in the trace). */
  proofRequired: z.string().optional(),
  docCode: z.string().optional(),
  /**
   * Set when the preference applies only to goods shipped from this country, e.g. the EU's 0 %
   * for goods of EU origin re-imported from Switzerland (TARIC measure "SWITZ 1007").
   */
  shippedFrom: Iso2Schema.optional(),
  /** First day the preference applies, when later than the entry's effectiveFrom. */
  effectiveFrom: IsoDateSchema.optional(),
});
export type FtaRate = z.infer<typeof FtaRateSchema>;

/** A declarable national code (EU/UK 10-digit commodity code, US 10-digit HTS statistical number). */
export const NationalCodeSchema = z.object({
  code: z.string().regex(/^\d{10}$/, "a declarable national code has 10 digits, no dots"),
  description: z.string().min(1),
});

export const TariffEntrySchema = z
  .object({
    hs6: Hs6Schema,
    description: z.string().min(1),
    /** Legacy single code of an entry not yet split into its declarable codes. */
    nationalCode: z.string().min(1).optional(),
    /**
     * The declarable national codes under this HS6 that the entry's rates were verified for. Every
     * listed code carries the same rates. A code not listed is not loaded.
     */
    nationalCodes: z.array(NationalCodeSchema).min(1).optional(),
    mfnRatePct: z.number().min(0),
    /**
     * Preferential rates keyed by origin: an ISO2 country, or "EU" for goods originating in any
     * EU member state (a preference of the EU as a party).
     */
    ftaRates: z.record(Iso2Schema, FtaRateSchema).default({}),
    sourceUrl: z.string().url(),
    readDate: IsoDateSchema,
    effectiveFrom: IsoDateSchema,
    effectiveTo: IsoDateSchema.nullable(),
  })
  .refine((e) => e.nationalCode || e.nationalCodes, {
    message: "a tariff entry needs nationalCode or nationalCodes",
  })
  .refine((e) => !e.nationalCodes || e.nationalCodes.every((c) => c.code.startsWith(e.hs6)), {
    message: "every national code must start with the entry's HS6",
  });
export type TariffEntry = z.infer<typeof TariffEntrySchema>;

/**
 * Temporary flat customs duty per item on low-value distance sales
 * (Council Regulation (EU) 2026/382, Art. 2; Delegated Regulation (EU) 2015/2446, Art. 1(24)).
 */
export const LowValuePolicySchema = z.object({
  id: z.string().min(1),
  citation: z.string().min(1),
  sourceUrl: z.string().url(),
  effectiveFrom: IsoDateSchema,
  effectiveTo: IsoDateSchema.nullable(),
  maxIntrinsicValue: MoneyInputSchema,
  perItemDuty: MoneyInputSchema,
  appliesToBuyerTypes: z.array(z.enum(["B2C", "B2B"])).min(1),
});
export type LowValuePolicy = z.infer<typeof LowValuePolicySchema>;

/**
 * Fee per item on goods sold in distance sales (Regulation (EU) 2026/2108, Art. 20(2);
 * amount set by Delegated Regulation (EU) 2026/2152, Art. 1).
 */
export const HandlingFeePolicySchema = z.object({
  id: z.string().min(1),
  citation: z.string().min(1),
  sourceUrl: z.string().url(),
  effectiveFrom: IsoDateSchema,
  effectiveTo: IsoDateSchema.nullable(),
  perItemFee: MoneyInputSchema,
  appliesToBuyerTypes: z.array(z.enum(["B2C", "B2B"])).min(1),
});
export type HandlingFeePolicy = z.infer<typeof HandlingFeePolicySchema>;

export const TariffFileSchema = z.object({
  jurisdiction: TariffJurisdictionSchema,
  sourceUrl: z.string().url(),
  readDate: IsoDateSchema,
  effectiveFrom: IsoDateSchema,
  effectiveTo: IsoDateSchema.nullable(),
  defaultCurrency: CurrencyCodeSchema,
  lowValuePolicy: LowValuePolicySchema.optional(),
  handlingFeePolicy: HandlingFeePolicySchema.optional(),
  entries: z.record(Hs6Schema, TariffEntrySchema),
});
export type TariffFile = z.infer<typeof TariffFileSchema>;

/**
 * How a Chapter 99 rate combines with the column 1 rate:
 * - add: the rate is added on top (e.g. +12.5 %).
 * - all_in: the total is the rate where column 1 is lower, and column 1 alone where it is equal or
 *   higher (HTSUS ch 99 subch III US note 52(k)).
 */
export const UsCh99StackModeSchema = z.enum(["add", "all_in"]);
export type UsCh99StackMode = z.infer<typeof UsCh99StackModeSchema>;

export const UsCh99RuleSchema = z.object({
  id: z.string().min(1),
  heading: z.string().min(1),
  title: z.string().min(1),
  origins: z.array(Iso2Schema).min(1),
  hsPrefixes: z.array(z.string().min(1)).min(1),
  ratePct: z.number().min(0),
  stackMode: UsCh99StackModeSchema,
  effectiveFrom: IsoDateSchema,
  effectiveTo: IsoDateSchema.nullable(),
  citation: z.string().min(1),
  sourceUrl: z.string().url(),
  readDate: IsoDateSchema,
});
export type UsCh99Rule = z.infer<typeof UsCh99RuleSchema>;

export const UsCh99OverlaySchema = z.object({
  sourceUrl: z.string().url(),
  readDate: IsoDateSchema,
  /**
   * First day the overlay models. Before it, other Chapter 99 duties applied (IEEPA duties until
   * 19 February 2026, the Section 122 surcharge from 24 February to 23 July 2026) that are not
   * loaded, so a US quote dated earlier returns the Chapter 99 duty as unknown.
   */
  modelledFrom: IsoDateSchema,
  /**
   * Origins verified to be absent from every origin-wide Chapter 99 action in force on the
   * overlay's read date (the economies of US note 52): no Chapter 99 duty applies to them unless a
   * rule names them. An origin neither here nor in a rule returns the Chapter 99 duty as unknown.
   */
  unlistedOrigins: z.array(Iso2Schema).default([]),
  rules: z.array(UsCh99RuleSchema),
});
export type UsCh99Overlay = z.infer<typeof UsCh99OverlaySchema>;

export const CitationSchema = z.object({
  id: z.string().min(1),
  authority: z.string().min(1),
  law: z.string().min(1),
  url: z.string().url(),
  readDate: IsoDateSchema,
  method: z.enum(["gov_api_ingest", "official_law"]),
  verbatimQuote: z.string().min(15),
  quoteVerifiedAt: IsoDateSchema.nullable(),
});
export type Citation = z.infer<typeof CitationSchema>;

export const CitationsRegistrySchema = z.object({
  readDate: IsoDateSchema,
  citations: z.record(z.string(), CitationSchema),
});
export type CitationsRegistry = z.infer<typeof CitationsRegistrySchema>;

export const OFFICIAL_GOV_DOMAIN_SUFFIXES: readonly string[] = [
  ".admin.ch",
  ".europa.eu",
  ".ris.bka.gv.at",
  ".legislatie.just.ro",
  ".anaf.ro",
  ".riksdagen.se",
  ".e-tar.lt",
  ".finlex.fi",
  ".vero.fi",
  ".gov.uk",
  ".usitc.gov",
  ".federalregister.gov",
  ".cbp.gov",
  ".fda.gov",
  ".ecfr.gov",
  ".govinfo.gov",
  ".federalregister.gov",
  ".customs.go.jp",
  ".nta.go.jp",
  ".cbsa-asfc.gc.ca",
  ".canada.ca",
  ".laws-lois.justice.gc.ca",
  ".gov.sg",
  ".iras.gov.sg",
  ".toll.no",
  ".skatteetaten.no",
  ".abf.gov.au",
  ".ato.gov.au",
  ".customs.govt.nz",
  ".ird.govt.nz",
  ".customs.go.kr",
  ".gov.il",
  // National statutes and tax-authority guidance cited on goods-rate pages
  ".gesetze-im-internet.de",
  ".boe.es",
  ".portaldasfinancas.gov.pt",
  ".lawreform.ie",
  // Electronic Irish Statute Book (Office of the Attorney General): Irish Acts and statutory instruments
  ".irishstatutebook.ie",
  ".revenue.ie",
  ".wetten.overheid.nl",
  ".riksdagen.se",
  ".finlex.fi",
  ".riigiteataja.ee",
  ".likumi.lv",
  ".e-tar.lt",
  ".retsinformation.dk",
  ".skat.dk",
  ".lovdata.no",
  ".pisrs.si",
  ".narodne-novine.nn.hr",
  ".njt.jog.gov.hu",
  ".nra.bg",
  ".dziennikustaw.gov.pl",
  ".e-sbirka.gov.cz",
  ".slov-lex.sk",
  ".minfin.fgov.be",
  ".impots.gouv.fr",
  ".pfi.public.lu",
  ".legilux.public.lu",
  ".normattiva.it",
  ".agenziaentrate.gov.it",
  ".legislation.mt",
  ".mtca.gov.mt",
  ".diavgeia.gov.gr",
];

export function isOfficialGovUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return OFFICIAL_GOV_DOMAIN_SUFFIXES.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix),
    );
  } catch {
    return false;
  }
}

export const DeMinimisThresholdSchema = z.object({
  amount: z.number().int().nonnegative(),
  currency: CurrencyCodeSchema,
  basis: z.enum(["intrinsic", "cif", "tax_amount"]),
  effectiveFrom: IsoDateSchema.optional(),
  effectiveTo: IsoDateSchema.nullable().optional(),
  /** Buyer types the relief is open to; absent means every buyer (e.g. own-use imports only). */
  appliesToBuyerTypes: z.array(BuyerTypeSchema).min(1).optional(),
  /**
   * The law restricts the relief to personal / own-use imports in a reasonable non-commercial
   * quantity. The API only sees `buyerType: "B2C"`, not whether customs will accept the goods and
   * quantity as personal use, so it warns and leaves relief trace steps conditional/unverified.
   */
  requiresPersonalUse: z.literal(true).optional(),
  /**
   * HS chapters, headings or subheadings the relief does not cover. The engine applies no
   * relief to a consignment containing such a line and returns a warning, because whether the
   * excluded goods count towards the threshold is not modelled.
   */
  excludedHsPrefixes: z
    .array(z.string().regex(/^\d{2,6}$/))
    .min(1)
    .optional(),
  /**
   * Shipments from the same supplier to the same importer this many hours apart or less are one
   * consignment. A quote sees one shipment only, so the engine warns when it applies the relief.
   */
  aggregatesShipmentsWithinHours: z.number().int().positive().optional(),
  /**
   * The relief exempts the consignment from every import tax, including the country's
   * `otherImportTaxes`, so the engine does not warn about those when it applies the relief.
   */
  coversOtherImportTaxes: z.literal(true).optional(),
  /**
   * Some discounts (e.g. vouchers or loyalty points) are not deducted from the value tested
   * against the threshold. The quote cannot tell which kind a request's discount is, so it warns
   * when it applies the relief to a discounted consignment.
   */
  someDiscountsNotDeducted: z.literal(true).optional(),
  /** Legacy registry citations. Absent for countries with claim-level evidence (rules/evidence). */
  citationIds: z.array(z.string().min(1)).min(1).optional(),
});
export type DeMinimisThreshold = z.infer<typeof DeMinimisThresholdSchema>;

export const CheckoutBuyerIdSchema = z.object({
  field: z.string().min(1),
  label: z.string().min(1),
  appliesTo: z.enum(["B2C", "B2B", "ALL"]),
  required: z.boolean(),
  pattern: z.string().optional(),
  citationIds: z.array(z.string().min(1)).min(1).optional(),
});
export type CheckoutBuyerId = z.infer<typeof CheckoutBuyerIdSchema>;

export const ReducedVatEntrySchema = z.object({
  ratePct: z.number().min(0),
  category: z.enum(["reduced", "super_reduced", "special", "zero", "provincial"]),
  label: z.string().min(1),
  scope: z.string().min(1),
  appliesToImportGoods: z.boolean(),
  /** Legacy registry citations. Absent for countries with claim-level evidence (rules/evidence). */
  citationIds: z.array(z.string().min(1)).min(1).optional(),
  /**
   * First day this rate applies to this scope. Absent: in force on every date the data covers.
   * A scheduled change is two entries: the old one with `effectiveTo`, the new one with
   * `effectiveFrom` (e.g. a rate for foodstuffs that changes on 1 January).
   */
  effectiveFrom: IsoDateSchema.optional(),
  /** Last day this rate applies (inclusive, as every effectiveTo in rules/). */
  effectiveTo: IsoDateSchema.nullable().optional(),
});
export type ReducedVatEntry = z.infer<typeof ReducedVatEntrySchema>;

/**
 * One country's VAT rate for imports of a class of goods, from rules/goods-rates/<ISO2>.json.
 * Goods are matched by HS6 prefix, optionally narrowed by product-vertical attributes the HS code
 * does not reveal (corrective or not). Every rule is proven by claims in the same file.
 */
export const GoodsRateRuleSchema = z
  .object({
    id: z.string().regex(/^[A-Z]{2}\.[a-z0-9.-]+$/),
    /** The goods covered, in words (shown in warnings and on the page). */
    goods: z.string().min(1),
    hsPrefixes: z.array(z.string().regex(/^\d{2,6}$/)).min(1),
    /**
     * Narrows the goods within `hsPrefixes`: the line must be of this vertical and match one of
     * the attribute sets (each key's value in the listed values). A line with no vertical
     * attributes cannot be decided, so the rule is reported as a possibility, not applied.
     */
    vertical: z
      .object({
        id: z.string().min(1),
        anyOf: z
          .array(z.record(z.string(), z.array(z.union([z.string(), z.boolean()])).min(1)))
          .min(1),
      })
      .optional(),
    /**
     * "reduced": the rate applies to every import of these goods. "conditional": it applies only
     * if `condition` holds, which the quote cannot verify, so the quote charges the standard rate
     * and warns. "standard": the law expressly leaves these goods at the standard rate.
     */
    kind: z.enum(["reduced", "conditional", "standard"]),
    ratePct: z.number().min(0),
    condition: z.string().min(1).optional(),
    /** Claims in the same file that prove the rule (rate, goods, condition, import). */
    claims: z.array(z.string().min(1)).min(1),
    effectiveFrom: IsoDateSchema,
    effectiveTo: IsoDateSchema.nullable(),
  })
  .superRefine((r, ctx) => {
    if ((r.kind === "conditional") !== (r.condition !== undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "condition is required for, and only for, kind conditional",
      });
    }
  });
export type GoodsRateRule = z.infer<typeof GoodsRateRuleSchema>;

export const CountryVatRuleSchema = z.object({
  iso2: Iso2Schema,
  name: z.string().min(1),
  currency: CurrencyCodeSchema,
  tariffJurisdiction: TariffJurisdictionSchema.nullable(),
  taxName: z.string().min(1),
  standardRatePct: z.number().min(0),
  /** Earliest date from which `standardRatePct` is known to apply, when proven by evidence. */
  standardRateEffectiveFrom: IsoDateSchema.optional(),
  /** Legacy registry citations. Absent for countries with claim-level evidence (rules/evidence). */
  standardRateCitationIds: z.array(z.string().min(1)).min(1).optional(),
  reducedRates: z.array(ReducedVatEntrySchema).default([]),
  taxNotes: z.string().optional(),
  valuationBase: z.enum(["cif_plus_duty", "fob_plus_duty", "cif", "goods_only"]),
  deMinimis: z.object({
    dutyRelief: DeMinimisThresholdSchema.nullable(),
    vatRelief: DeMinimisThresholdSchema.nullable(),
    simplifiedEntry: DeMinimisThresholdSchema.nullable(),
  }),
  /** Import taxes besides duty and VAT that the engine does not compute (e.g. Israeli purchase tax). */
  otherImportTaxes: z.array(z.string().min(1)).min(1).optional(),
  originDeclarationThreshold: MoneyInputSchema.nullable(),
  checkoutBuyerIds: z.array(CheckoutBuyerIdSchema),
  sourceUrl: z.string().url(),
  readDate: IsoDateSchema,
});
export type CountryVatRule = z.infer<typeof CountryVatRuleSchema>;

export const VatAndDeMinimisOverlaySchema = z.object({
  readDate: IsoDateSchema,
  sourceUrl: z.string().url(),
  countries: z.record(Iso2Schema, CountryVatRuleSchema),
});
export type VatAndDeMinimisOverlay = z.infer<typeof VatAndDeMinimisOverlaySchema>;

export const FdaProductCodeSchema = z.object({
  productCode: z.string().min(1),
  deviceName: z.string().min(1),
  regulationNumber: z.string().min(1),
  deviceClass: z.string().min(1),
  exempt510k: z.boolean(),
  dropBallRequired: z.boolean(),
  appliesTo: z.array(z.string()),
});
export type FdaProductCode = z.infer<typeof FdaProductCodeSchema>;

export const FdaEyewearOverlaySchema = z.object({
  sourceUrl: z.string().url(),
  readDate: IsoDateSchema,
  effectiveFrom: IsoDateSchema,
  effectiveTo: IsoDateSchema.nullable(),
  dropBallRegulation: z.object({
    citation: z.string().min(1),
    sourceUrl: z.string().url(),
    summary: z.string().min(1),
  }),
  productCodes: z.record(z.string(), FdaProductCodeSchema),
});
export type FdaEyewearOverlay = z.infer<typeof FdaEyewearOverlaySchema>;

export const FxSnapshotSchema = z.object({
  base: CurrencyCodeSchema,
  readDate: IsoDateSchema,
  knownAt: z.string().min(1),
  sourceUrl: z.string().url(),
  ecbCrossCheckUrl: z.string().url().optional(),
  rates: z.record(CurrencyCodeSchema, z.number().positive()),
});
export type FxSnapshot = z.infer<typeof FxSnapshotSchema>;

// ---------------------------------------------------------------------------
// API Request & Response Schemas
// ---------------------------------------------------------------------------

export const VerificationSchema = z.enum(["unverified"]);

/**
 * The proof of preferential origin the seller holds for a line. "origin_declaration": an origin
 * declaration (statement on origin) on the invoice travels with the goods. "movement_certificate":
 * a movement certificate (EUR.1) travels with them. "supplier_declaration": the seller holds only
 * its supplier's proof of the goods' origin; no proof of its own travels with the goods.
 * "none": no proof.
 */
export const OriginProofSchema = z.enum([
  "origin_declaration",
  "movement_certificate",
  "supplier_declaration",
  "none",
]);
export type OriginProof = z.infer<typeof OriginProofSchema>;

/** A claim on an evidenced page (country page or guide) that an output relies on. */
export const ClaimLinkSchema = z.object({
  id: z.string(),
  kind: z.enum(["fact", "policy"]),
  url: z.string().url(),
});
export type ClaimLink = z.infer<typeof ClaimLinkSchema>;

export const TraceStepSchema = z.object({
  step: z.string().min(1),
  lineId: z.string().optional(),
  ruleId: z.string().optional(),
  description: z.string().min(1),
  citation: z.string().optional(),
  sourceUrl: z.string().url().optional(),
  readDate: IsoDateSchema.optional(),
  effectiveFrom: IsoDateSchema.optional(),
  effectiveTo: IsoDateSchema.nullable().optional(),
  /**
   * "unverified": the legal statement in this step has no claim-level evidence yet
   * (AGENTS.md, "Verified and unverified pages").
   */
  verification: VerificationSchema.optional(),
  /** The evidenced claims this output relies on (sourceUrl is the first). */
  claims: z.array(ClaimLinkSchema).optional(),
});
export type TraceStep = z.infer<typeof TraceStepSchema>;

export const UnknownItemSchema = z.object({
  code: z.string().min(1),
  lineId: z.string().optional(),
  field: z.string().optional(),
  message: z.string().min(1),
  severity: z.enum(["warning", "blocking"]),
  /** Set when the message states legal rules that have no claim-level evidence yet. */
  verification: VerificationSchema.optional(),
  /** The claims the message relies on, where it states evidenced law (sourceUrl-free). */
  claims: z
    .array(z.object({ id: z.string(), kind: z.enum(["fact", "policy"]), url: z.string().url() }))
    .optional(),
});
export type UnknownItem = z.infer<typeof UnknownItemSchema>;

export const QuoteItemInputSchema = z.object({
  id: z.string().min(1),
  hs6: Hs6Schema.optional(),
  /**
   * The declarable national code for the destination (EU/UK commodity code or US HTS statistical
   * number, 10 digits; dots and spaces are ignored). Takes precedence over hs6 and vertical
   * classification; its first six digits are the HS6.
   */
  nationalCode: z
    .string()
    .transform((s) => s.replace(/[.\s]/g, ""))
    .pipe(z.string().regex(/^\d{10}$/, "nationalCode must have 10 digits"))
    .optional(),
  /** Overrides the request's preferentialOriginProof for this line. */
  preferentialOriginProof: z.boolean().optional(),
  /**
   * The proof of preferential origin the seller holds for this line. Overrides the line's
   * preferentialOriginProof and the request's originProof and preferentialOriginProof.
   */
  originProof: OriginProofSchema.optional(),
  description: z.string().optional(),
  originCountry: Iso2Schema.nullable().optional(),
  quantity: z.number().int().positive(),
  unitPrice: MoneyInputSchema,
  taxMode: TaxModeSchema.default("net"),
  /** Net mass of one unit, in grams (customs documents; specific duties per net mass). */
  netWeightGrams: z.number().positive().optional(),
  /** Gross mass of one unit with its packing, in grams (specific duties per gross mass, e.g. CH). */
  grossWeightGrams: z.number().positive().optional(),
  /** Volume of one unit, in litres (duties per litre or hectolitre). */
  volumeLitres: z.number().positive().optional(),
  /** Alcoholic strength by volume, in percent (duties per litre of pure alcohol). */
  alcoholByVolumePct: z.number().min(0).max(100).optional(),
  /**
   * The line's quantity in the national code's supplementary unit when it is not a count of
   * units (e.g. pairs). GET /v1/customs/inputs names the inputs a code needs.
   */
  supplementaryUnits: z.number().positive().optional(),
  vertical: z.string().optional(),
  verticalAttrs: z.record(z.string(), z.unknown()).optional(),
});
export type QuoteItemInput = z.infer<typeof QuoteItemInputSchema>;

export const CarrierBrokerageInputSchema = z.object({
  contractual: MoneyInputSchema.optional(),
  observedVariable: z
    .object({
      min: MoneyInputSchema,
      max: MoneyInputSchema,
      median: MoneyInputSchema,
      sampleSize: z.number().int().positive(),
    })
    .optional(),
  contingent: z
    .array(
      z.object({
        code: z.string().min(1),
        description: z.string().min(1),
        amount: MoneyInputSchema,
      }),
    )
    .optional(),
});
export type CarrierBrokerageInput = z.infer<typeof CarrierBrokerageInputSchema>;

export const QuoteRequestSchema = z.object({
  asOf: IsoDateSchema.optional(),
  origin: z.object({
    country: Iso2Schema,
    originVatRate: z.number().min(0).max(50).optional(),
  }),
  destination: z.object({
    country: Iso2Schema,
    region: z.string().nullable().optional(),
  }),
  incoterms: IncotermsSchema.default("DDP"),
  buyerType: BuyerTypeSchema.default("B2C"),
  currency: CurrencyCodeSchema,
  discount: MoneyInputSchema.optional(),
  shipping: MoneyInputSchema.optional(),
  /**
   * The part of `shipping` that pays for transport up to the place where the goods enter the
   * destination's customs territory (for example a carrier's apportionment). A commercial figure
   * the quote does not check; capped at `shipping`. Where the destination's customs value includes
   * transport only up to that place (EU), the duty base uses it instead of the whole charge.
   */
  shippingToEntry: MoneyInputSchema.optional(),
  /**
   * Whether a proof of preferential origin (for example the origin declaration on the invoice)
   * travels with the goods. Unset: unknown, so the quote charges the MFN rate, returns the range
   * down to the preferential rate (`dutyRange`) and warns (PREFERENCE_PROOF_UNKNOWN). Before
   * release 0.4.0 an unset value meant true.
   */
  preferentialOriginProof: z.boolean().optional(),
  /**
   * The proof of preferential origin the seller holds, for every line (a line's own originProof or
   * preferentialOriginProof overrides it). Takes precedence over preferentialOriginProof; true
   * there means a proof travels with the goods without naming which.
   */
  originProof: OriginProofSchema.optional(),
  carrierBrokerage: CarrierBrokerageInputSchema.optional(),
  /** Whether the import is VAT-exempt under the EU Import One-Stop Shop (Directive 2006/112/EC, Art. 143(1)(ca)). */
  euIossImport: z.boolean().optional(),
  /**
   * Whether the seller is registered for UK VAT. For GB consignments of GBP 135 or less the seller
   * owes UK VAT on the sale (VATA 1994, s 7(5B)) and must register for it (Sch 1A).
   */
  gbSellerVatRegistered: z.boolean().optional(),
  /** Buyer identifiers collected at checkout, keyed by the country's checkoutBuyerIds field. */
  buyerIdsProvided: z.record(z.string(), z.string()).optional(),
  /** Line ids key every per-line result, so they must be unique. */
  items: z
    .array(QuoteItemInputSchema)
    .min(1)
    .superRefine((items, ctx) => {
      const seen = new Set<string>();
      items.forEach((item, index) => {
        if (seen.has(item.id)) {
          ctx.addIssue({
            code: "custom",
            path: [index, "id"],
            message: `Duplicate line id "${item.id}"; each item needs a unique id.`,
          });
        }
        seen.add(item.id);
      });
    }),
});
export type QuoteRequest = z.infer<typeof QuoteRequestSchema>;

/**
 * The tariff preference a line's origin can claim at the destination, and whether the quote
 * applied it. Present on lines whose duty comes from the tariff and whose origin has a lower
 * preferential rate there.
 */
export const LinePreferenceSchema = z.object({
  /** "applied": the line is charged the preferential rate. "unknown": the rate turns on a fact the request does not establish (dutyRange shows both). */
  status: z.enum(["applied", "not_applied", "unknown"]),
  reason: z.enum([
    "proof_stated",
    "proof_unknown",
    "no_proof",
    "supplier_declaration_only",
    "proof_not_accepted",
    "indirect_shipment",
  ]),
  program: z.string(),
  /** The origin the preference is for: a country, or a party such as "EU" for any of its members. */
  origin: z.string(),
  ratePct: z.number(),
  /** The proof the request states for the line; "unspecified" for preferentialOriginProof true. */
  proofStated: z.union([OriginProofSchema, z.literal("unspecified")]).nullable(),
  /** The proof the tariff names for the preference. */
  proofRequired: z.string().optional(),
  /** What the agreement asks of the proof, where the rule data has it (rules/calculation). */
  proof: z
    .object({
      ruleId: z.string(),
      agreement: z.string(),
      accepted: z.array(OriginProofSchema),
      /** The origin declaration text to put on the invoice, with the origin filled in. */
      declarationText: z.string(),
      conditions: z.array(z.string()),
      retrospective: z.string().optional(),
      citation: z.string(),
      sourceUrl: z.string().url(),
    })
    .optional(),
  /** Questions of law the preference turns on that the quote cannot settle (also in unknowns[]). */
  openQuestions: z.array(z.string()).optional(),
  verification: VerificationSchema.optional(),
});
export type LinePreference = z.infer<typeof LinePreferenceSchema>;

export const QuoteLineOutputSchema = z.object({
  id: z.string(),
  hs6: Hs6Schema.nullable(),
  nationalCode: z.string().nullable(),
  originCountry: Iso2Schema.nullable(),
  quantity: z.number().int().positive(),
  unitNet: MoneyOutputSchema,
  subtotal: MoneyOutputSchema,
  originVatStripped: MoneyOutputSchema,
  discount: MoneyOutputSchema,
  customsValueNet: MoneyOutputSchema,
  allocatedShipping: MoneyOutputSchema,
  dutyRatePct: z.number().nullable(),
  /**
   * Set when the line's classification is unclear between national codes with different duty:
   * the lowest and highest duty across `candidateCodes`. `duty` is the highest (a policy choice:
   * quote the upper bound), and an unknowns[] entry names the codes and the rulings.
   */
  dutyRange: z.object({ min: MoneyOutputSchema, max: MoneyOutputSchema }).optional(),
  /** The national codes the line could be declared under, when more than one. */
  candidateCodes: z.array(z.string()).optional(),
  dutyMethod: z.enum([
    "mfn",
    "fta",
    "ch99_stacked",
    "eu_low_value_per_item",
    "de_minimis_relief",
    "domestic",
    "unknown",
  ]),
  duty: MoneyOutputSchema,
  preference: LinePreferenceSchema.optional(),
  importTaxRatePct: z.number(),
  importTax: MoneyOutputSchema,
  /**
   * VAT on the sale, collected by the seller at checkout; no VAT is due on the importation.
   * EU IOSS imports, and GB consignments of GBP 135 or less (VATA 1994, ss 7(5B) and 37(A1)).
   */
  salesVat: MoneyOutputSchema,
  unionHandlingFee: MoneyOutputSchema,
  lineLandedTotal: MoneyOutputSchema,
});
export type QuoteLineOutput = z.infer<typeof QuoteLineOutputSchema>;

export const CarrierBrokerageOutputSchema = z.object({
  contractual: MoneyOutputSchema.nullable(),
  observedVariable: z
    .object({
      min: MoneyOutputSchema,
      max: MoneyOutputSchema,
      median: MoneyOutputSchema,
      sampleSize: z.number().int().positive(),
    })
    .nullable(),
  contingent: z.array(
    z.object({
      code: z.string(),
      description: z.string(),
      amount: MoneyOutputSchema,
    }),
  ),
});
export type CarrierBrokerageOutput = z.infer<typeof CarrierBrokerageOutputSchema>;

export const QuoteTotalsOutputSchema = z.object({
  subtotalBeforeDiscount: MoneyOutputSchema,
  discount: MoneyOutputSchema,
  subtotal: MoneyOutputSchema,
  originVatStripped: MoneyOutputSchema,
  shipping: MoneyOutputSchema,
  duty: MoneyOutputSchema,
  unionHandlingFee: MoneyOutputSchema,
  importTax: MoneyOutputSchema,
  salesVat: MoneyOutputSchema,
  brokerageContractual: MoneyOutputSchema,
  checkoutTotal: MoneyOutputSchema,
  dueOnDelivery: MoneyOutputSchema,
  landedTotal: MoneyOutputSchema,
});
export type QuoteTotalsOutput = z.infer<typeof QuoteTotalsOutputSchema>;

export const CollectionOutputSchema = z.object({
  collectedAtCheckout: z.array(z.string()),
  expectedAtImport: z.array(z.string()),
  payer: z.enum(["merchant", "buyer", "mixed"]),
  /** Facts the split depends on that the request does not establish (unverified statements). */
  assumptions: z.array(z.string()).optional(),
});
export type CollectionOutput = z.infer<typeof CollectionOutputSchema>;

export const QuoteResponseSchema = z.object({
  basis: z.literal("estimate"),
  rulesetVersion: z.string(),
  effectiveAt: IsoDateSchema,
  knownAt: z.string(),
  incoterms: IncotermsSchema,
  buyerType: BuyerTypeSchema,
  currency: CurrencyCodeSchema,
  lines: z.array(QuoteLineOutputSchema),
  totals: QuoteTotalsOutputSchema,
  collection: CollectionOutputSchema,
  carrierBrokerage: CarrierBrokerageOutputSchema.optional(),
  trace: z.array(TraceStepSchema),
  unknowns: z.array(UnknownItemSchema),
  /**
   * Set when the quote read ingested duty data (duty_data_freshness in the trace): true when that
   * source had not ingested successfully within its expected interval.
   */
  stale: z.boolean().optional(),
});
export type QuoteResponse = z.infer<typeof QuoteResponseSchema>;

// ---------------------------------------------------------------------------
// Requirements & Compliance Schemas
// ---------------------------------------------------------------------------

export const CarrierHintSchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  value: z.string().min(1),
  citation: z.string().optional(),
  sourceUrl: z.string().url().optional(),
  /** The evidenced claims this output relies on (sourceUrl is the first). */
  claims: z.array(ClaimLinkSchema).optional(),
  /** Present when no evidenced claim proves this output. */
  verification: VerificationSchema.optional(),
});
export type CarrierHint = z.infer<typeof CarrierHintSchema>;

export const RequiredDocumentSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  required: z.boolean(),
  reason: z.string().min(1),
  citation: z.string().optional(),
  sourceUrl: z.string().url().optional(),
  claims: z.array(ClaimLinkSchema).optional(),
  verification: VerificationSchema.optional(),
});
export type RequiredDocument = z.infer<typeof RequiredDocumentSchema>;

export const BlockerSchema = z.object({
  code: z.string().min(1),
  lineId: z.string().optional(),
  message: z.string().min(1),
  remediation: z.string().min(1),
  citation: z.string().optional(),
  sourceUrl: z.string().url().optional(),
  /** The evidenced claims this output relies on (sourceUrl is the first). */
  claims: z.array(ClaimLinkSchema).optional(),
  verification: VerificationSchema.optional(),
});
export type Blocker = z.infer<typeof BlockerSchema>;

export const RequirementsRequestSchema = z.object({
  asOf: IsoDateSchema.optional(),
  origin: z.object({
    country: Iso2Schema,
    originVatRate: z.number().min(0).max(50).optional(),
  }),
  destination: z.object({
    country: Iso2Schema,
    region: z.string().nullable().optional(),
  }),
  incoterms: IncotermsSchema.default("DDP"),
  buyerType: BuyerTypeSchema.default("B2C"),
  currency: CurrencyCodeSchema,
  shipping: MoneyInputSchema.optional(),
  discount: MoneyInputSchema.optional(),
  buyerIdsProvided: z.record(z.string(), z.string()).optional(),
  dapConsentConfirmed: z.boolean().optional(),
  merchantCompliance: z
    .object({
      fdaEstablishmentRegistration: z.string().optional(),
      dropBallLotEvidenceId: z.string().optional(),
      euAuthorisedRep: z.string().optional(),
      euImporterName: z.string().optional(),
      euDeclarationOfConformityId: z.string().optional(),
      rexOrApprovedExporterNumber: z.string().optional(),
    })
    .optional(),
  items: z.array(QuoteItemInputSchema).min(1),
});
export type RequirementsRequest = z.infer<typeof RequirementsRequestSchema>;

export const RequirementsResponseSchema = z.object({
  rulesetVersion: z.string(),
  effectiveAt: IsoDateSchema,
  knownAt: z.string(),
  checkoutFields: z.array(CheckoutBuyerIdSchema),
  carrierHints: z.array(CarrierHintSchema),
  requiredDocuments: z.array(RequiredDocumentSchema),
  blockers: z.array(BlockerSchema),
  trace: z.array(TraceStepSchema),
  unknowns: z.array(UnknownItemSchema),
});
export type RequirementsResponse = z.infer<typeof RequirementsResponseSchema>;

// ---------------------------------------------------------------------------
// Customs Documents Schemas
// ---------------------------------------------------------------------------

export const PartyAddressSchema = z.object({
  name: z.string().min(1),
  company: z.string().optional(),
  street: z.string().min(1),
  city: z.string().min(1),
  postalCode: z.string().min(1),
  country: Iso2Schema,
  email: z.string().email().optional(),
  phone: z.string().optional(),
  taxId: z.string().optional(),
  eori: z.string().optional(),
});
export type PartyAddress = z.infer<typeof PartyAddressSchema>;

export const CustomsDocumentsRequestSchema = z.object({
  orderId: z.string().min(1),
  invoiceNumber: z.string().min(1),
  asOf: IsoDateSchema.optional(),
  shipper: PartyAddressSchema,
  consignee: PartyAddressSchema,
  quoteRequest: QuoteRequestSchema,
  merchantCompliance: RequirementsRequestSchema.shape.merchantCompliance,
});
export type CustomsDocumentsRequest = z.infer<typeof CustomsDocumentsRequestSchema>;

export const CommercialInvoiceLineSchema = z.object({
  lineId: z.string(),
  description: z.string(),
  hs6: Hs6Schema.nullable(),
  nationalCode: z.string().nullable(),
  originCountry: Iso2Schema.nullable(),
  quantity: z.number().int().positive(),
  unitValueNet: MoneyOutputSchema,
  lineValueNet: MoneyOutputSchema,
  netWeightGrams: z.number().positive().nullable(),
});

export const CustomsDocumentsBundleSchema = z.object({
  rulesetVersion: z.string(),
  effectiveAt: IsoDateSchema,
  knownAt: z.string(),
  commercialInvoice: z.object({
    invoiceNumber: z.string(),
    orderId: z.string(),
    date: IsoDateSchema,
    incoterms: IncotermsSchema,
    currency: CurrencyCodeSchema,
    shipper: PartyAddressSchema,
    consignee: PartyAddressSchema,
    lines: z.array(CommercialInvoiceLineSchema),
    goodsSubtotalNet: MoneyOutputSchema,
    shipping: MoneyOutputSchema,
    totalInvoiceValue: MoneyOutputSchema,
  }),
  cn23: z.object({
    category: z.literal("sale_of_goods"),
    totalNetWeightGrams: z.number().nonnegative(),
    totalCustomsValue: MoneyOutputSchema,
    items: z.array(
      z.object({
        description: z.string(),
        quantity: z.number().int().positive(),
        netWeightGrams: z.number().nonnegative(),
        value: MoneyOutputSchema,
        hs6: Hs6Schema.nullable(),
        originCountry: Iso2Schema.nullable(),
      }),
    ),
  }),
  originDeclaration: z
    .object({
      eligible: z.boolean(),
      program: z.string(),
      statementText: z.string(),
      /**
       * null: undetermined. The destination has no modelled value limit for origin statements
       * (the limit is set by each agreement), and no approved-exporter or REX number was given.
       */
      requiresFormalCertificate: z.boolean().nullable(),
      exporterRef: z.string().nullable(),
      coveredLineIds: z.array(z.string()),
    })
    .nullable(),
  fdaDropBallCertificate: z
    .object({
      regulation: z.literal("21 CFR 801.410"),
      fdaEstablishmentRegistration: z.string().nullable(),
      lotEvidenceId: z.string().nullable(),
      coveredLines: z.array(
        z.object({
          lineId: z.string(),
          productCode: z.string(),
          testingMethod: z.enum(["statistical_batch", "individual_glass"]),
        }),
      ),
      declarationText: z.string(),
    })
    .nullable(),
  blockers: z.array(BlockerSchema),
});
export type CustomsDocumentsBundle = z.infer<typeof CustomsDocumentsBundleSchema>;
