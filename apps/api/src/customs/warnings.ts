/**
 * Every warning, unknown and blocker the engine can return, defined once. Emit sites call
 * `warn(key, params)`; the OpenAPI codes, the llms.txt section and the /docs/warnings page are
 * generated from this registry (warning-docs.ts).
 *
 * A key is the emitted code, or `CODE:variant` where one code has several triggers with
 * different messages or severities. A code may hold an upper-case slot (`MISSING_BUYER_ID_{FIELD}`)
 * for a family of codes. Templates interpolate `{slot}` values, which must be data (country,
 * amounts, line ids, HS codes): a template never names a country itself.
 */

export type WarningSeverity = "blocking" | "warning";

/** Who has to act on it. "us" means a gap in Muchas Bananas data or engine coverage. */
export type WarningAudience = "merchant" | "buyer" | "carrier" | "us";

export type WarningBasis =
  /**
   * The message states law. `claimPaths` are the rule data it states; a destination with a claims
   * file (rules/evidence/claims) must have a claim binding each of them. `*` in a `[key=*]`
   * selector stands for every element. Empty: no claim-level evidence exists for it yet, and warn()
   * labels an unknown unverified. With paths, whether the destination's claims prove it depends on
   * the destination, so the call site sets `verification` or `claims` (checked in warnings.test.ts).
   */
  | { kind: "law"; claimPaths: readonly string[] }
  /** A Muchas Bananas product decision, not a legal requirement. */
  | { kind: "policy"; note: string }
  /** A limit of the engine or its data. */
  | { kind: "engine"; note: string };

export interface WarningDef {
  /** unknowns[] (quote and requirements) or blockers[] (requirements). */
  output: "unknowns" | "blockers";
  severity: WarningSeverity;
  audience: WarningAudience;
  /** One line: what triggers it. */
  when: string;
  message: string;
  /** Blockers only: what to do about it. */
  remediation?: string;
  basis: WarningBasis;
  /** The release that added it. */
  since: string;
}

const LAW_UNEVIDENCED = { kind: "law", claimPaths: [] } as const;

const REQUIRES_HS6 = "The quote cannot price a line without an HS6 code.";
const IOSS_DUTY_EFFECT =
  "Lines {lines} qualify for a preferential rate. Outside IOSS they keep that rate; under IOSS they pay EUR 3 per item (Regulation (EU) 2026/382, Art. 2).";
const IOSS_VAT_EFFECT =
  "Under IOSS the importation is exempt from VAT and VAT on the sale is collected at checkout (salesVat); otherwise import VAT is due on importation (importTax), payable on delivery under DAP.";
const IOSS_ASSUMED = "Assumed non-IOSS; pass euIossImport.";
const GB_B2B_HMRC_TAIL =
  "HMRC says a seller whose business customer does not give a valid {iso2} VAT registration number treats the sale as business to consumer and accounts for the VAT, so the quote charges {iso2} VAT on the sale. If the customer gives a valid {iso2} VAT number, the customer accounts for the VAT by reverse charge (VATA 1994, s 7AA) and the seller charges none.";
const GB_SELLER_VAT_HEAD =
  "This {iso2} consignment has an intrinsic value of GBP 135 or less. {iso2} VAT is due on the sale, not on import: HMRC says the seller must register for {iso2} VAT, charge the VAT and account for it (VATA 1994, s 7(5B) and Sch 1A; {guidance}). No VAT is chargeable on the importation of these goods (s 37(A1)), and HMRC guidance describes no way for a carrier to account for this VAT on the seller's behalf.";

export const WARNINGS = {
  UNKNOWN_DESTINATION_COUNTRY: {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "The destination country is not in the rule pack (quote and requirements).",
    message: "Destination country {iso2} is not in the loaded RulePack.",
    basis: { kind: "engine", note: "The rule pack covers a fixed list of countries." },
    since: "1.0.0-rc.1",
  },
  "UNKNOWN_DESTINATION_COUNTRY:blocker": {
    output: "blockers",
    severity: "blocking",
    audience: "merchant",
    when: "Requirements: the destination country is not in the rule pack.",
    message: "No compliance rules loaded for destination {iso2}.",
    remediation: "Verify the destination country code or use a supported market.",
    basis: { kind: "engine", note: "The rule pack covers a fixed list of countries." },
    since: "1.0.0-rc.1",
  },
  MISSING_HS6: {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "A quote line has no hs6 and its vertical pack cannot classify it.",
    message: "Line {line} has no HS6 code and could not be deterministically classified.",
    basis: { kind: "engine", note: REQUIRES_HS6 },
    since: "1.0.0-rc.1",
  },
  MISSING_ORIGIN_VAT_RATE: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: 'A cross-border line has taxMode "gross", no origin.originVatRate, and the origin country is not in the rule pack.',
    message: 'Line {line} is marked taxMode="gross" but origin VAT rate for {origin} is unknown.',
    basis: { kind: "engine", note: "Origin VAT can only be stripped at a known rate." },
    since: "1.0.0-rc.1",
  },
  MISSING_ORIGIN_COUNTRY: {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "Quote: a cross-border line has no originCountry.",
    message:
      "Line {line} is missing country of origin (originCountry). FTA eligibility and origin-based surcharges cannot be verified.",
    basis: { kind: "engine", note: "Preferential and origin-based rates need the origin." },
    since: "1.0.0-rc.1",
  },
  "MISSING_ORIGIN_COUNTRY:requirements": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "Requirements: a DAP line has no originCountry (DDP gets the MISSING_ORIGIN_COUNTRY_DDP blocker).",
    message:
      "Line {line} is missing originCountry; preferential origin and surcharges cannot be evaluated.",
    basis: { kind: "engine", note: "Preferential and origin-based rates need the origin." },
    since: "1.0.0-rc.1",
  },
  "EU_IOSS_NOT_AVAILABLE:domestic": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "euIossImport is true on a domestic or intra-EU quote.",
    message:
      "euIossImport is true, but IOSS applies only to goods imported into the EU from outside it (Directive 2006/112/EC, Arts. 14(4)(2) and 369l); this quote is domestic or intra-EU. The flag is ignored.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  "EU_IOSS_NOT_AVAILABLE:non_eu": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "euIossImport is true on a quote to a destination outside the EU.",
    message:
      "euIossImport is true, but IOSS applies only to goods imported into the EU from outside it (Directive 2006/112/EC, Arts. 14(4)(2) and 369l); this quote is to a destination outside the EU. The flag is ignored.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  "EU_IOSS_NOT_AVAILABLE:b2b": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "euIossImport is true on an EU import with buyerType B2B.",
    message:
      "euIossImport is true, but IOSS covers only distance sales (buyerType B2C). The quote treats the import as non-IOSS.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  "EU_IOSS_NOT_AVAILABLE:before_start": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "euIossImport is true on an EU B2C import dated before 1 July 2021.",
    message:
      "euIossImport is true, but IOSS applies from 1 July 2021 (Directive (EU) 2017/2455, Art. 2, as amended by Council Decision (EU) 2020/1109, Art. 1). The quote treats the import as non-IOSS.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  "EU_IOSS_NOT_AVAILABLE:over_limit": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "euIossImport is true on an EU B2C import above EUR 150 intrinsic value.",
    message:
      "euIossImport is true, but IOSS covers only consignments with an intrinsic value up to EUR 150 (Directive 2006/112/EC, Art. 369l). The quote treats the import as non-IOSS.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  EU_LOW_VALUE_END_DATE_AMBIGUOUS: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "An EU B2C quote within EUR 150 is dated 1 July 2028, the day the EUR 3 duty may or may not still cover.",
    message:
      "Regulation (EU) 2026/382, Art. 2, applies the EUR 3 per-item duty 'until 1 July 2028'. The quote reads 30 June 2028 as the last day and applies the normal tariff on 1 July 2028; if that day is still covered, EUR 3 per item applies instead.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  EU_IOSS_EXCISE_ASSUMED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "An eligible IOSS import has lines in HS chapter 22 or 24, which may be excise goods.",
    message:
      "Lines {lines} are in HS chapter 22 or 24 and may be products subject to excise duty, which IOSS does not cover (Directive 2006/112/EC, Art. 369l). The quote treats them as non-IOSS: import VAT, and a preferential rate where one applies.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  EU_ITEM_GROUPING_ASSUMED_H1: {
    output: "unknowns",
    severity: "warning",
    audience: "carrier",
    when: "Lines charged the EU low-value duty share HS6 code and description but differ in origin.",
    message:
      "Lines {lines} share HS6 code and description but differ in origin. The quote counts them as separate items, as on an H1 declaration, which has origin and is required for goods subject to prohibitions and restrictions or excise duties. Declared on H6 or H7, which have no origin data element, they would form {fewer} fewer item(s) for the EUR 3 duty and the Union handling fee.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  "EU_IOSS_STATUS_UNKNOWN:duty": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "euIossImport is omitted on an EU B2C import within EUR 150 with lines that have a preferential rate, and VAT is not at stake.",
    message: `${IOSS_DUTY_EFFECT} ${IOSS_ASSUMED}`,
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  "EU_IOSS_STATUS_UNKNOWN:vat": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "euIossImport is omitted on an EU B2C import within EUR 150 that is charged VAT; no line has a preferential rate.",
    message: `${IOSS_VAT_EFFECT} ${IOSS_ASSUMED}`,
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  "EU_IOSS_STATUS_UNKNOWN:duty_and_vat": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "euIossImport is omitted on an EU B2C import within EUR 150 that is charged VAT and has lines with a preferential rate.",
    message: `${IOSS_DUTY_EFFECT} ${IOSS_VAT_EFFECT} ${IOSS_ASSUMED}`,
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  GB_LOW_VALUE_EXCISE_ASSUMED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A GB consignment of GBP 135 or less has lines in HS chapter 22 or 24, which may be excise goods.",
    message:
      "Lines {lines} are in HS chapter 22 or 24 and may be goods subject to excise duty. A consignment that contains excise goods is outside the GBP 135 point-of-sale rule and the reverse charge (VATA 1994, ss 7(5B)(d)(i) and 7AA(1)(e)(i)), so the quote charges import VAT on importation for the whole consignment. If none of the goods are subject to excise duty, {iso2} VAT is due on the sale instead and no import VAT is chargeable (s 37(A1)).",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.2",
  },
  GB_B2B_VAT_NUMBER_NOT_PROVIDED: {
    output: "unknowns",
    severity: "warning",
    audience: "buyer",
    when: "A B2B GB consignment of GBP 135 or less has no buyerIdsProvided.vat_number.",
    message: `buyerType is B2B, but no {iso2} VAT registration number was provided (buyerIdsProvided.vat_number). ${GB_B2B_HMRC_TAIL}`,
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.2",
  },
  GB_B2B_VAT_NUMBER_INVALID: {
    output: "unknowns",
    severity: "warning",
    audience: "buyer",
    when: "A B2B GB consignment of GBP 135 or less has a vat_number that does not match the GB format.",
    message: `buyerType is B2B, but the VAT number provided ("{provided}") does not match the {iso2} format {pattern}. ${GB_B2B_HMRC_TAIL}`,
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.2",
  },
  "GB_SELLER_VAT_REGISTRATION_REQUIRED:not_registered": {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "The seller owes VAT on a GB consignment of GBP 135 or less and gbSellerVatRegistered is false.",
    message: `${GB_SELLER_VAT_HEAD} The request says the seller is not registered for {iso2} VAT.`,
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.2",
  },
  "GB_SELLER_VAT_REGISTRATION_REQUIRED:unstated": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The seller owes VAT on a GB consignment of GBP 135 or less and gbSellerVatRegistered is omitted.",
    message: `${GB_SELLER_VAT_HEAD} The request does not say whether the seller is registered for {iso2} VAT; pass gbSellerVatRegistered: true if it is.`,
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.2",
  },
  MISSING_TARIFF_CELL: {
    output: "unknowns",
    severity: "warning",
    audience: "us",
    when: "A cross-border line's HS6 code is not in the destination's loaded tariff schedule.",
    message: "HS6 {hs6} not found in {jurisdiction} tariff schedule effective {date}.",
    basis: { kind: "engine", note: "The tariff data holds a few HS6 codes per jurisdiction." },
    since: "1.0.0-rc.1",
  },
  "MISSING_TARIFF_CELL:eu_low_value": {
    output: "unknowns",
    severity: "warning",
    audience: "us",
    when: "A line charged the EU low-value duty has an HS6 code that is not in the EU tariff schedule.",
    message:
      "HS6 {hs6} not found in {jurisdiction} tariff schedule effective {date}. The EUR 3 per-item duty was applied, but the code and any preferential rate that would replace it outside IOSS could not be checked.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  UNSUPPORTED_TARIFF_JURISDICTION: {
    output: "unknowns",
    severity: "warning",
    audience: "us",
    when: "The destination has no tariff schedule in the rule pack.",
    message: "No full tariff schedule loaded for {iso2}; duty rate could not be calculated.",
    basis: { kind: "engine", note: "Tariff schedules are loaded for a few jurisdictions only." },
    since: "1.0.0-rc.1",
  },
  US_CH99_ORIGIN_REQUIRED: {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "A line to a destination with Chapter 99 surcharges has no originCountry.",
    message:
      "{jurisdiction} Chapter 99 origin surcharges cannot be evaluated for line {line} without originCountry.",
    basis: { kind: "engine", note: "Chapter 99 surcharges depend on the origin." },
    since: "1.0.0-rc.1",
  },
  REDUCED_VAT_RATE_NOT_EVALUATED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "VAT is charged at the standard rate and the destination has reduced rates for imported goods.",
    message:
      "Lines {lines} were charged {taxName} at the {iso2} standard rate ({standardRatePct}%). {iso2} also has reduced rates for imported goods that the quote does not evaluate: {reducedRates}. Check whether one applies to these goods.",
    basis: {
      kind: "law",
      claimPaths: [
        "country.standardRatePct",
        "country.reducedRates[ratePct=*].ratePct",
        "country.reducedRates[ratePct=*].scope",
        "country.reducedRates[ratePct=*].appliesToImportGoods",
      ],
    },
    since: "1.0.0-rc.1",
  },
  "MISSING_BUYER_ID_{FIELD}": {
    output: "blockers",
    severity: "blocking",
    audience: "buyer",
    when: "The destination requires a buyer ID for this buyer type and buyerIdsProvided lacks it.",
    message: "{country} requires buyer {label} ({field}) for {buyerType} shipments.",
    remediation: "Collect {label} at checkout and pass buyerIdsProvided.{field}.",
    basis: { kind: "law", claimPaths: ["country.checkoutBuyerIds[field=*].required"] },
    since: "1.0.0-rc.1",
  },
  "INVALID_BUYER_ID_{FIELD}": {
    output: "blockers",
    severity: "blocking",
    audience: "buyer",
    when: "A buyer ID in buyerIdsProvided does not match the destination's format.",
    message: 'Provided {label} ("{provided}") does not match required format {pattern}.',
    remediation: "Prompt buyer to enter a valid {label}.",
    basis: { kind: "law", claimPaths: ["country.checkoutBuyerIds[field=*].pattern"] },
    since: "1.0.0-rc.1",
  },
  DAP_BUYER_CONSENT_REQUIRED: {
    output: "blockers",
    severity: "blocking",
    audience: "buyer",
    when: "A cross-border DAP shipment without dapConsentConfirmed: true.",
    message:
      "DAP shipments require explicit buyer acknowledgement that import duties, taxes, and carrier disbursement fees are payable upon delivery.",
    remediation: "Obtain buyer checkbox confirmation and set dapConsentConfirmed: true.",
    basis: {
      kind: "policy",
      note: "Muchas Bananas asks for the buyer's confirmation before a DAP shipment so import charges are not a surprise on delivery.",
    },
    since: "1.0.0-rc.1",
  },
  MISSING_ORIGIN_COUNTRY_DDP: {
    output: "blockers",
    severity: "blocking",
    audience: "merchant",
    when: "Requirements: a DDP line has no originCountry.",
    message:
      "Line {line} is missing originCountry; DDP exports require a declared country of origin on every SKU.",
    remediation: "Populate originCountry (ISO2) on the SKU before creating a DDP shipment.",
    basis: {
      kind: "policy",
      note: "Muchas Bananas requires an origin on every DDP line because the duty collected at checkout depends on it.",
    },
    since: "1.0.0-rc.1",
  },
  ORIGIN_PROOF_THRESHOLD_UNKNOWN: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A line qualifies for a preferential rate, the destination has no modelled origin-statement limit, and no REX or approved exporter number is given.",
    message:
      "{country} has no modelled value limit for origin statements under {programs}; the limit is set by the agreement. Check its origin rules: above that limit, an origin declaration needs an approved exporter or REX number, or the goods need a movement certificate.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  EYEWEAR_INVALID_ATTRS: {
    output: "blockers",
    severity: "blocking",
    audience: "merchant",
    when: "An eyewear line's verticalAttrs are missing or invalid.",
    message: "Eyewear vertical attributes are missing or invalid.",
    remediation:
      "Provide verticalAttrs.category (sunglasses, rx_spectacles, rx_lenses, rx_inserts, goggle_set, frames_only, or reading_glasses).",
    basis: { kind: "engine", note: "The eyewear rules need the product category." },
    since: "1.0.0-rc.1",
  },
  US_FDA_ESTABLISHMENT_REGISTRATION_MISSING: {
    output: "blockers",
    severity: "blocking",
    audience: "merchant",
    when: "US-bound eyewear with an FDA product code and no merchantCompliance.fdaEstablishmentRegistration.",
    message:
      "{iso2}-bound eyewear ({productCode}) requires an active FDA Establishment Registration / Device Listing number.",
    remediation:
      "Register the foreign manufacturer/initial importer with FDA DRLM and pass merchantCompliance.fdaEstablishmentRegistration.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  US_FDA_DROP_BALL_EVIDENCE_MISSING: {
    output: "blockers",
    severity: "blocking",
    audience: "merchant",
    when: "US-bound eyewear that needs impact-resistance testing and no merchantCompliance.dropBallLotEvidenceId.",
    message:
      "Missing Drop Ball impact-resistance lot evidence for {iso2}-bound eyewear line {line} ({productCode}).",
    remediation:
      "Attach a Drop Ball test certificate / lot evidence ID via merchantCompliance.dropBallLotEvidenceId before shipping.",
    basis: {
      kind: "policy",
      note: "The law requires the lenses to be tested; asking for the lot evidence before shipping is a Muchas Bananas check.",
    },
    since: "1.0.0-rc.1",
  },
  EU_MDR_DOC_MISSING: {
    output: "blockers",
    severity: "blocking",
    audience: "merchant",
    when: "EU-bound prescription eyewear without merchantCompliance.euDeclarationOfConformityId.",
    message:
      "EU-bound Rx eyewear line {line} requires a Class I EU Declaration of Conformity (MDCG 2025-8).",
    remediation:
      "Provide merchantCompliance.euDeclarationOfConformityId confirming CE Class I conformity.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  EU_MDR_AUTHORISED_REP_MISSING: {
    output: "blockers",
    severity: "blocking",
    audience: "merchant",
    when: "EU-bound prescription eyewear without merchantCompliance.euAuthorisedRep.",
    message:
      "Non-EU manufacturer shipping Class I Rx eyewear to the EU requires an EU Authorised Representative (MDR Art. 11).",
    remediation:
      "Appoint an EU Authorised Representative (EC REP) and pass merchantCompliance.euAuthorisedRep.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
  EU_MDR_IMPORTER_MISSING: {
    output: "blockers",
    severity: "blocking",
    audience: "merchant",
    when: "EU-bound prescription eyewear without merchantCompliance.euImporterName.",
    message:
      "EU-bound Class I Rx eyewear requires a designated EU Importer on packaging/documentation (MDR Art. 13).",
    remediation: "Designate an EU Importer and pass merchantCompliance.euImporterName.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.1",
  },
} as const satisfies Record<string, WarningDef>;

export type WarningKey = keyof typeof WARNINGS;

/** The `{slot}` names in a template. */
type Slots<S> = S extends `${string}{${infer Slot}}${infer Rest}` ? Slot | Slots<Rest> : never;

type CodePart<K> = K extends `${infer Code}:${string}` ? Code : K;
type Def<K extends WarningKey> = (typeof WARNINGS)[K];
type SlotsOf<K extends WarningKey> =
  | Slots<CodePart<K>>
  | Slots<Def<K>["message"]>
  | (Def<K> extends { remediation: infer R } ? Slots<R> : never);

export type WarningParams<K extends WarningKey> = Record<SlotsOf<K>, string | number>;

type Emitted<K extends WarningKey> = Def<K>["output"] extends "blockers"
  ? { code: string; message: string; remediation: string }
  : { code: string; message: string; severity: Def<K>["severity"]; verification?: "unverified" };

/** The emitted code of a key: the part before `:`, slots still unfilled. */
export function codeOf(key: WarningKey): string {
  return key.split(":")[0] as string;
}

function fill(template: string, params: Record<string, string | number>, key: string): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (_, slot: string) => {
    const value = params[slot];
    if (value === undefined) throw new Error(`warn("${key}"): no value for {${slot}}`);
    return String(value);
  });
}

/**
 * The code, message and severity (unknowns) or remediation (blockers) of one registry entry.
 * Callers spread it and add lineId and field. A law-kind unknown with no claim paths is labelled
 * unverified.
 */
export function warn<K extends WarningKey>(
  key: K,
  ...args: [SlotsOf<K>] extends [never] ? [] : [params: WarningParams<K>]
): Emitted<K> {
  const def: WarningDef = WARNINGS[key];
  const params = (args[0] ?? {}) as Record<string, string | number>;
  const code = fill(codeOf(key), params, key);
  const message = fill(def.message, params, key);
  if (def.output === "blockers") {
    return { code, message, remediation: fill(def.remediation ?? "", params, key) } as Emitted<K>;
  }
  return {
    code,
    message,
    severity: def.severity,
    ...(def.basis.kind === "law" &&
      def.basis.claimPaths.length === 0 && { verification: "unverified" as const }),
  } as Emitted<K>;
}
