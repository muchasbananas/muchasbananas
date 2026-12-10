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
  "REDUCED_VAT_RATE_NOT_EVALUATED:regional": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "Tax is charged at the rate for the buyer's region and the destination has other reduced rates for imported goods.",
    message:
      "Lines {lines} were charged the {iso2} rate for the buyer's region ({ratePct}%). {iso2} also has reduced rates for imported goods that the quote does not evaluate: {reducedRates}. Check whether one applies to these goods.",
    basis: {
      kind: "law",
      claimPaths: [
        "country.reducedRates[ratePct=*].ratePct",
        "country.reducedRates[ratePct=*].scope",
        "country.reducedRates[ratePct=*].appliesToImportGoods",
      ],
    },
    since: "0.4.0",
  },
  "REDUCED_VAT_RATE_NOT_EVALUATED:historical": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The destination has reduced VAT rates for imported goods, and the quote date is earlier than the loaded ruleset snapshot.",
    message:
      "Lines {lines} were charged {taxName} at the {iso2} standard rate ({standardRatePct}%). Historical reduced-rate scopes in force on {effectiveAt} are not modelled (this ruleset snapshot is from {readDate}); check official {iso2} reduced rates in force on {effectiveAt}.",
    basis: {
      kind: "engine",
      note: "Historical reduced-rate scopes before the ruleset readDate are not modelled.",
    },
    since: "1.0.0-rc.6",
  },
  REDUCED_VAT_RATE_CONDITIONAL: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A goods-rate rule matches the line, but the law ties the lower VAT rate to a condition the request does not establish (such as a prescription or disability).",
    message:
      "Line {line} was charged {taxName} at {standardRatePct}%. A lower {iso2} rate applies only in cases the request does not establish: {possible}.",
    basis: {
      kind: "law",
      claimPaths: ["country.standardRatePct"],
    },
    since: "1.0.0-rc.9",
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
  "MISSING_BUYER_ID_{FIELD}:policy": {
    output: "blockers",
    severity: "blocking",
    audience: "buyer",
    when: "A buyer ID required by Muchas Bananas checkout policy (not destination law) is missing.",
    message:
      "Muchas Bananas checkout policy requires buyer {label} ({field}) for {buyerType} shipments to {country}. This is our policy, not a legal requirement of {country}.",
    remediation: "Collect {label} at checkout and pass buyerIdsProvided.{field}.",
    basis: {
      kind: "policy",
      note: "Collecting this buyer ID at checkout is a Muchas Bananas policy, not a legal requirement.",
    },
    since: "1.0.0-rc.5",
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
  "INVALID_BUYER_ID_{FIELD}:policy": {
    output: "blockers",
    severity: "blocking",
    audience: "buyer",
    when: "A provided buyer ID does not match the format accepted by Muchas Bananas checkout policy.",
    message:
      'Provided {label} ("{provided}") does not match the format our checkout accepts ({pattern}). This format check is Muchas Bananas policy, not a legal format of {country}.',
    remediation: "Prompt buyer to enter a valid {label}.",
    basis: {
      kind: "policy",
      note: "The format check is a Muchas Bananas checkout policy, not a legal format.",
    },
    since: "1.0.0-rc.5",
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
  "HISTORICAL_RULES_NOT_MODELLED:origin_vat": {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "A cross-border gross line is dated before the loaded origin standard VAT rate took effect and no origin.originVatRate was passed.",
    message:
      'The {iso2} standard {taxName} rate loaded ({standardRatePct}%) took effect on {effectiveFrom}, after the quote date ({effectiveAt}). Origin VAT stripping for taxMode="gross" before {effectiveFrom} is unsupported unless origin.originVatRate is supplied explicitly; gross price was left unstripped.',
    basis: {
      kind: "engine",
      note: "Historical origin standard VAT rates before standardRateEffectiveFrom are not in the ruleset.",
    },
    since: "1.0.0-rc.6",
  },
  "HISTORICAL_RULES_NOT_MODELLED:dest_vat": {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "The quote date is earlier than the loaded destination standard VAT rate's effectiveFrom date.",
    message:
      "The {iso2} standard {taxName} rate loaded ({standardRatePct}%) took effect on {effectiveFrom}, after the quote date ({effectiveAt}). Historical {iso2} {taxName} calculation before {effectiveFrom} is unsupported in this ruleset; {taxName} was left at 0 and the landed total is incomplete.",
    basis: {
      kind: "engine",
      note: "Historical destination standard VAT rates before standardRateEffectiveFrom are not in the ruleset.",
    },
    since: "1.0.0-rc.6",
  },
  "HISTORICAL_RULES_NOT_MODELLED:de_minimis": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The quote date is earlier than the destination ruleset readDate and de minimis thresholds lack effective dates.",
    message:
      "The quote date ({effectiveAt}) is earlier than the {iso2} rules loaded ({readDate}), and historical {iso2} de minimis thresholds are not dated in this ruleset. Undated de minimis reliefs were not applied; verify the rules in force on {effectiveAt}.",
    basis: {
      kind: "engine",
      note: "Undated de minimis reliefs are not back-projected before readDate.",
    },
    since: "1.0.0-rc.6",
  },
  "HISTORICAL_RULES_NOT_MODELLED:de_minimis_blocking": {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "Same as HISTORICAL_RULES_NOT_MODELLED:de_minimis when the destination standard rate is also not yet effective.",
    message:
      "The quote date ({effectiveAt}) is earlier than the {iso2} rules loaded ({readDate}), and historical {iso2} de minimis thresholds are not dated in this ruleset. Undated de minimis reliefs were not applied; verify the rules in force on {effectiveAt}.",
    basis: {
      kind: "engine",
      note: "Undated de minimis reliefs are not back-projected before readDate.",
    },
    since: "1.0.0-rc.6",
  },
  DE_MINIMIS_EXCLUDED_GOODS: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A line has an HS code under a prefix excluded from the destination's low-value relief.",
    message:
      "Lines {lines} have HS codes under {prefixes}, which may hold goods the {iso2} {reliefs} low-value relief excludes. No {reliefs} relief was applied to this consignment; check the goods and whether the rest of the consignment still qualifies.",
    basis: {
      kind: "law",
      claimPaths: ["country.deMinimis.vatRelief.excludedHsPrefixes.0"],
    },
    since: "1.0.0-rc.5",
  },
  DE_MINIMIS_EXCLUSION_NOT_EVALUATED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A low-value relief with HS exclusions was applied, but one or more lines had no HS code.",
    message:
      "Lines {lines} have no HS code, so the quote could not check them against the goods the {iso2} low-value relief excludes. The relief was applied; it does not apply if these lines hold excluded goods.",
    basis: {
      kind: "engine",
      note: "Lines without an HS code cannot be checked against excluded HS prefixes.",
    },
    since: "1.0.0-rc.5",
  },
  DE_MINIMIS_DISCOUNT_MAY_NOT_COUNT: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A discount was deducted before testing a destination low-value relief that does not deduct all discount types.",
    message:
      "The quote deducted the discount before testing the {iso2} low-value relief. {iso2} does not deduct some discounts (for example vouchers, loyalty points or compensation for an earlier order) from the value it tests; if this discount is one of them, the value before the discount counts and the relief applied here may not apply.",
    basis: {
      kind: "law",
      claimPaths: [
        "country.deMinimis.dutyRelief.someDiscountsNotDeducted",
        "country.deMinimis.vatRelief.someDiscountsNotDeducted",
      ],
    },
    since: "1.0.0-rc.5",
  },
  DE_MINIMIS_PERSONAL_USE_NOT_EVALUATED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A destination low-value relief limited to personal imports for own use was applied using buyerType B2C as a stand-in.",
    message:
      "{iso2} low-value relief applies only to personal imports for own use in a reasonable quantity, not commercial imports. The quote used buyerType B2C as a stand-in and did not verify personal-use eligibility or quantity; if customs treats the consignment as commercial (for example because of high item quantities), the relief applied here does not apply.",
    basis: {
      kind: "law",
      claimPaths: [
        "country.deMinimis.dutyRelief.requiresPersonalUse",
        "country.deMinimis.vatRelief.requiresPersonalUse",
      ],
    },
    since: "1.0.0-rc.5",
  },
  SPLIT_CONSIGNMENT_NOT_EVALUATED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A destination low-value relief aggregates shipments sent within a time window, and the quote sees only this shipment.",
    message:
      "{iso2} treats packages sent by the same supplier to the same importer up to {hours} hours apart as one consignment and taxes their combined value. The quote sees this shipment only: if other packages to this buyer were or will be sent within that window, the relief applied here may not apply.",
    basis: {
      kind: "law",
      claimPaths: [
        "country.deMinimis.dutyRelief.aggregatesShipmentsWithinHours",
        "country.deMinimis.vatRelief.aggregatesShipmentsWithinHours",
      ],
    },
    since: "1.0.0-rc.5",
  },
  OTHER_IMPORT_TAXES_NOT_EVALUATED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The destination may levy additional import taxes (such as purchase tax or excise) that the quote does not compute.",
    message:
      "{iso2} may also levy {taxes} on these goods. The quote does not compute it, and where those taxes enter the {taxName} base, omitting them can also understate {taxName} as well as total landed cost.",
    basis: {
      kind: "law",
      claimPaths: ["country.otherImportTaxes.0"],
    },
    since: "1.0.0-rc.5",
  },
  NATIONAL_CODE_HS6_MISMATCH: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A line passes both hs6 and nationalCode, and nationalCode does not start with hs6.",
    message:
      "nationalCode {nationalCode} does not start with hs6 {hs6}; the quote uses the national code.",
    basis: {
      kind: "engine",
      note: "When both codes are supplied and disagree, the more specific national code takes precedence.",
    },
    since: "1.0.0-rc.10",
  },
  DUTY_DATA_STALE: {
    output: "unknowns",
    severity: "warning",
    audience: "us",
    when: "The quote read ingested duty data whose source has not ingested successfully within its expected interval.",
    message:
      "The {jurisdiction} {source} data was last ingested successfully at {lastSuccess}, more than {hours} hours ago. Measures published since then are not reflected.",
    basis: { kind: "engine", note: "Ingested duty data is refreshed by scheduled runs." },
    since: "1.0.0-rc.26",
  },
  TRADE_DEFENCE_MEASURE: {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "An anti-dumping or countervailing measure of the destination tariff applies, or may apply, to a line's code and origin.",
    message:
      "{jurisdiction} {measures} for goods of {origin} under {codeText}. The duty depends on the exporter and the exact code, which the quote does not price.",
    basis: {
      kind: "engine",
      note: "Trade-defence measures are read from the ingested tariff (EU TARIC) but not priced.",
    },
    since: "1.0.0-rc.25",
  },
  NATIONAL_CODE_NOT_LOADED: {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "A line passes a nationalCode that is not among the declarable codes loaded under its HS6.",
    message:
      "National code {nationalCode} is not among the {jurisdiction} codes loaded under HS6 {hs6} ({loaded}), so its rates are not verified.",
    basis: {
      kind: "engine",
      note: "The rule pack only verifies rates for the declarable national codes loaded under each HS6.",
    },
    since: "1.0.0-rc.10",
  },
  "INPUT_REQUIRED:range": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A line's duty depends on a quantity input the request does not give, and the duty is bounded without it.",
    message:
      "Line {line}: the {jurisdiction} duty on {codeText} depends on {fields}, which the request does not give. The duty is between {min} and {max} {currency} minor units; the quote charges the upper bound. Pass {fields} on the line for an exact duty.",
    basis: {
      kind: "engine",
      note: "Specific and compound duties are charged per quantity (mass, volume, units); GET /v1/customs/inputs lists the inputs a code needs.",
    },
    since: "0.3.0",
  },
  "INPUT_REQUIRED:unknown": {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "A line's duty depends on a quantity input the request does not give, and the duty has no upper bound without it.",
    message:
      "Line {line}: the {jurisdiction} duty on {codeText} depends on {fields}, which the request does not give, so the duty is unknown. Pass {fields} on the line.",
    basis: {
      kind: "engine",
      note: "Specific and compound duties are charged per quantity (mass, volume, units); GET /v1/customs/inputs lists the inputs a code needs.",
    },
    since: "0.3.0",
  },
  "INPUT_REQUIRED:national_code": {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "The duty differs between the national codes under the line's HS6, and the line gives only the HS6.",
    message:
      "Line {line}: {jurisdiction} measures under HS6 {hs6} are attached to national codes ({codes}), so the duty depends on the code. Pass nationalCode on the line.",
    basis: {
      kind: "engine",
      note: "Duties are set per national code (CN8/TARIC10, UK10, HTS10, ...); an HS6 alone does not identify them.",
    },
    since: "0.3.0",
  },
  DUTY_NOT_EVALUATED: {
    output: "unknowns",
    severity: "blocking",
    audience: "us",
    when: "A duty measure the engine cannot evaluate applies to the line: an unparsed duty text, a currency missing from the FX table, or preferences that cannot be compared without evaluating them.",
    message: "Line {line}: the {jurisdiction} duty on {codeText} is unknown. {reason}",
    basis: {
      kind: "engine",
      note: "The evaluator never approximates a duty it cannot represent exactly; it returns unknown.",
    },
    since: "0.3.0",
  },
  CLASSIFICATION_UNCLEAR: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A vertical classifier returns several candidate national codes whose duty rates may differ.",
    message:
      "Line {line} could be declared under {candidates} in the {jurisdiction} tariff.{note} The quote returns the duty range across these codes and charges the highest; pass nationalCode once the code is settled (for example by a binding ruling).",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
  CLASSIFICATION_ASSUMED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A vertical classifier picks one national code subject to an explicit classification note.",
    message: "Line {line} is classified under {candidate}. {note}",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
  PREFERENCE_NOT_CLAIMED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The origin qualifies for a preferential tariff rate, but preferentialOriginProof is false.",
    message:
      "Origin {origin} qualifies for {program} at {ratePct}% on {codeText}, but no proof of origin is declared (preferentialOriginProof is false), so the MFN rate applies.{proofNote}",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
  PREFERENCE_PROOF_UNKNOWN: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The origin qualifies for a preferential tariff rate, and the request does not set preferentialOriginProof.",
    message:
      "Origin {origin} qualifies for {program} at {ratePct}% on {codeText} only if a proof of origin is presented. The request does not say whether one travels with the goods (preferentialOriginProof is not set), and carriers clear without the preference when it is missing, so the quote charges the MFN rate {mfnRatePct}% and returns the range down to {ratePct}% (dutyRange). Set preferentialOriginProof to true only if the proof travels with the goods, for example the origin declaration on the commercial invoice.{proofNote}",
    basis: LAW_UNEVIDENCED,
    since: "0.4.0",
  },
  "PREFERENCE_PROOF_UNKNOWN:flat_item_duty": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A line charged a flat duty per item would keep its preferential rate if the request stated the proof of origin.",
    message:
      "Origin {origin} qualifies for {program} at {ratePct}% on {codeText} only if a proof of origin is presented. A line with that preference keeps its rate instead of the flat duty per item, but the request does not say whether the proof travels with the goods (preferentialOriginProof is not set), so the quote charges the flat duty. Set preferentialOriginProof to true only if the proof travels with the goods.{proofNote}",
    basis: LAW_UNEVIDENCED,
    since: "0.4.0",
  },
  PREFERENCE_SUPPLIER_PROOF_ONLY: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The origin qualifies for a preferential tariff rate, and the request states that the seller holds only its supplier's proof of origin (originProof supplier_declaration).",
    message:
      "Origin {origin} qualifies for {program} at {ratePct}% on {codeText} only if a proof of origin travels with the goods. The request states that the seller holds only its supplier's proof of origin (originProof is supplier_declaration), so the quote charges the MFN rate {mfnRatePct}%.{note}",
    basis: LAW_UNEVIDENCED,
    since: "0.6.0",
  },
  PREFERENCE_PROOF_NOT_ACCEPTED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The origin qualifies for a preferential tariff rate, but the proof the request states is not one the agreement's rule data accepts.",
    message:
      "Origin {origin} qualifies for {program} at {ratePct}% on {codeText}, but the stated proof ({proof}) is not one the agreement provides for ({accepted}), so the quote charges the MFN rate {mfnRatePct}%.",
    basis: LAW_UNEVIDENCED,
    since: "0.6.0",
  },
  ORIGIN_RULE_OPEN_QUESTION: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A preference the line claims or could claim turns on a question of the origin rules that no source settles (origin_proof rule data, openQuestions).",
    message:
      "{program}: whether line {line} ({codeText}) is of {origin} preferential origin turns on a question the sources do not settle. {question} The quote takes the origin the request states (originCountry) and does not decide the question.",
    basis: LAW_UNEVIDENCED,
    since: "0.6.0",
  },
  REGIONAL_RATE_REGION_MISSING: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The destination's rate on import depends on the buyer's region, and the request has no destination.region.",
    message:
      "The {iso2} rate on import depends on the buyer's {regionName}: {options}. The request has no destination.region, so the quote charges the {standardRatePct}% {taxName} only. Pass the {regionName} code (ISO 3166-2, for example ON).",
    basis: LAW_UNEVIDENCED,
    since: "0.4.0",
  },
  REGIONAL_RATE_REGION_UNKNOWN: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "destination.region is not a region the destination's regional rate rule knows.",
    message:
      "destination.region {region} is not an {iso2} {regionName} code the rule data knows ({known}), so the quote charges the {standardRatePct}% {taxName} only.",
    basis: { kind: "engine", note: "The rule data lists every region code it accepts." },
    since: "0.4.0",
  },
  REGIONAL_TAX_NOT_EVALUATED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A separate regional tax that the quote does not compute may be due in the buyer's region.",
    message: "{regionName} {region}: {note}",
    basis: LAW_UNEVIDENCED,
    since: "0.4.0",
  },
  CUSTOMS_VALUE_TRANSPORT_UNSTATED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The destination's customs value includes transport only up to the place of entry, and the request does not state that part of the shipping charge.",
    message:
      "The customs value includes transport costs only up to the place where the goods enter the customs territory; transport after entry is not part of it. The request does not state that part of the shipping charge (shippingToEntry), so the duty is charged on the whole shipping charge, an upper bound. The import VAT base includes transport to the destination either way.",
    basis: LAW_UNEVIDENCED,
    since: "0.4.0",
  },
  IMPORT_VAT_RELATED_COSTS_UNSTATED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "The destination's import VAT base includes costs related to the transport, and the request states no carrier charges.",
    message:
      "{lead} The request states no carrier charges (carrierBrokerage.contractual), such as the carrier's clearance fee, so the import VAT base leaves them out and the import VAT may be understated.",
    basis: LAW_UNEVIDENCED,
    since: "0.4.0",
  },
  PREFERENCE_INDIRECT_SHIPMENT: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "Goods of preferential origin are shipped via a third country, so non-alteration and origin proof cannot be checked.",
    message:
      "Goods of {origin} origin shipped from {shippedFrom}: {program} ({ratePct}%) applies only if the goods were not altered in {shippedFrom} and stayed under customs supervision there (the agreement's non-alteration rule), and the claim is backed by a proof of origin the importer can obtain from the exporter in the origin country. The quote cannot check this, so it returns the range from {ratePct}% to the MFN rate {mfnRatePct}% and charges the MFN rate.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
  "PREFERENCE_INDIRECT_SHIPMENT:conditions": {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "Goods of preferential origin are shipped via a third country, and the agreement's rule data states the conditions that decide whether the preference still applies.",
    message:
      "Goods of {origin} origin shipped from {shippedFrom}: {program} ({ratePct}%) applies only if conditions the quote cannot check are met, so it charges the MFN rate {mfnRatePct}% and returns the range down to {ratePct}%. {note}",
    basis: LAW_UNEVIDENCED,
    since: "0.6.0",
  },
  "US_CH99_NOT_MODELLED:ieepa": {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "A quote to the US is dated before 20 February 2026, when IEEPA tariffs applied.",
    message:
      "On {effectiveAt} IEEPA duties applied to most origins; the Supreme Court held on 20 February 2026 that IEEPA does not authorise tariffs. They are not loaded, so the Chapter 99 duty is unknown. The rule pack models Chapter 99 from {modelledFrom}.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
  "US_CH99_NOT_MODELLED:sec122": {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "A quote to the US is dated between 20 February 2026 and 23 July 2026, during the temporary Section 122 surcharge.",
    message:
      "Between 20 February and 23 July 2026 the IEEPA duties had ended and a temporary Section 122 surcharge applied from 24 February 2026. It is not loaded, so the Chapter 99 duty is unknown. The rule pack models Chapter 99 from {modelledFrom}.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
  US_CH99_ORIGIN_NOT_MODELLED: {
    output: "unknowns",
    severity: "blocking",
    audience: "merchant",
    when: "A US-bound line has an origin whose Chapter 99 note 52 duty is not loaded in the rule pack.",
    message:
      "The rule pack does not model the Chapter 99 duties for origin {origin} on HS6 {hs6}. {jurisdiction} note 52 imposes additional duties on all products of 60 economies (headings 9903.05.20–9903.05.84); only some are loaded, so the duty is unknown.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
  US_CH99_IN_TRANSIT_EXCEPTION: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A US-bound quote is dated during the 24–27 July 2026 in-transit window for note 52 duties.",
    message:
      "Goods loaded onto a vessel and in transit before 24 July 2026 and entered before 28 July 2026 are not subject to the note 52 duties ({citation}, DATES). The quote assumes they do not qualify.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
  US_CH99_SCOPE: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A cross-border US quote is dated on or after the Chapter 99 modelledFrom date.",
    message:
      "Chapter 99 is modelled for the {jurisdiction} note 52 duties of the origins loaded and for Section 301 List 4A ({list4aOrigin}). Product-specific Chapter 99 measures (for example Section 232) and exclusions are not evaluated.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
  US_SECTION301_PROPOSED: {
    output: "unknowns",
    severity: "warning",
    audience: "merchant",
    when: "A US-bound quote dated on or after 3 December 2026 includes an origin covered by USTR's proposed excess-capacity Section 301 action.",
    message:
      "On 3 December 2026 USTR proposed further Section 301 action for some origins of lines {lines}. For {exampleOrigins} it proposes a tariff of up to 15 % net of MFN rates and existing Section 301 tariffs (an all-in ceiling, not an addition to note 52). These are proposals only; the quote does not apply them.",
    basis: LAW_UNEVIDENCED,
    since: "1.0.0-rc.10",
  },
} as const satisfies Record<string, WarningDef>;

export type WarningKey = keyof typeof WARNINGS;

/** A warning key read from rule data, checked to name an unknowns[] entry when the data loads. */
export type DataWarningKey = WarningKey & { readonly __boundInData: true };

/** Checks a key read from rule data: it must name an unknowns[] entry of the registry. */
export function dataWarningKey(key: string): DataWarningKey | null {
  if (!(key in WARNINGS)) return null;
  return WARNINGS[key as WarningKey].output === "unknowns" ? (key as DataWarningKey) : null;
}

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
/**
 * A key bound in rule data (rules/calculation): the data loader checks that it names an unknowns
 * entry. Its slots are filled from `params`; a missing slot throws.
 */
export function warn(
  key: DataWarningKey,
  params: Record<string, string | number>,
): { code: string; message: string; severity: WarningSeverity; verification?: "unverified" };
export function warn<K extends WarningKey>(
  key: K,
  ...args: [SlotsOf<K>] extends [never] ? [] : [params: WarningParams<K>]
): Emitted<K>;
export function warn(
  key: WarningKey,
  ...args: [] | [params: Record<string, string | number>]
): unknown {
  const def: WarningDef = WARNINGS[key];
  const params = (args[0] ?? {}) as Record<string, string | number>;
  const code = fill(codeOf(key), params, key);
  const message = fill(def.message, params, key);
  if (def.output === "blockers") {
    return { code, message, remediation: fill(def.remediation ?? "", params, key) };
  }
  return {
    code,
    message,
    severity: def.severity,
    ...(def.basis.kind === "law" &&
      def.basis.claimPaths.length === 0 && { verification: "unverified" as const }),
  };
}
