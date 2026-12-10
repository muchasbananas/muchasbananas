import citationsJson from "../../../../rules/citations.json";
import manifest from "../../../../rules/manifest.json";
import fdaEyewear from "../../../../rules/overlays/fda-eyewear.json";
import usCh99 from "../../../../rules/overlays/us-ch99.json";
import vatAndDeMinimis from "../../../../rules/overlays/vat-and-deminimis.json";
import caTariffs from "../../../../rules/tariffs/ca.json";
import chTariffs from "../../../../rules/tariffs/ch.json";
import euTariffs from "../../../../rules/tariffs/eu.json";
import gbTariffs from "../../../../rules/tariffs/gb.json";
import jpTariffs from "../../../../rules/tariffs/jp.json";
import sgTariffs from "../../../../rules/tariffs/sg.json";
import usTariffs from "../../../../rules/tariffs/us.json";

export const RULES_MANIFEST = manifest;
export const CITATIONS = citationsJson.citations as Record<
  string,
  {
    id: string;
    authority: string;
    law: string;
    url: string;
    readDate: string;
    method: "gov_api_ingest" | "official_law";
    verbatimQuote: string;
    quoteVerifiedAt: string | null;
  }
>;
export const VAT_COUNTRIES = vatAndDeMinimis.countries;
export const US_CH99_RULES = usCh99.rules;
export const FDA_EYEWEAR = fdaEyewear;

export const TARIFF_FILES = {
  EU: euTariffs,
  GB: gbTariffs,
  US: usTariffs,
  JP: jpTariffs,
  CA: caTariffs,
  SG: sgTariffs,
  CH: chTariffs,
} as const;

export type TariffJurKey = keyof typeof TARIFF_FILES;

export function formatMinor(amount: number, currency: string): string {
  const zeroDec = currency === "JPY" || currency === "KRW";
  const value = zeroDec ? amount : amount / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: zeroDec ? 0 : 2,
    maximumFractionDigits: zeroDec ? 0 : 2,
  }).format(value);
}

export interface GuideSource {
  label: string;
  url: string;
}

export interface ComplianceGuide {
  slug: string;
  /** Must not state legal specifics: it is reused outside the labelled page (index, llms.txt). */
  title: string;
  /** Neutral one-line description for listings and metadata; no legal claims. */
  teaser: string;
  category: string;
  /**
   * "unverified" until every statement on the guide carries claim-level evidence
   * (AGENTS.md, "Verified and unverified pages").
   */
  evidenceStatus: "unverified";
  summary: string;
  bullets: string[];
  sources: GuideSource[];
  examplePayload: Record<string, unknown>;
}

export const UNVERIFIED_LABEL = "Unverified — evidence pending";

/**
 * Guides taken down until they meet the citation standard. Their URLs stay live as notices;
 * `replacedBy` names the evidenced guide that replaces one.
 */
export const WITHDRAWN_GUIDES: { slug: string; title: string; replacedBy?: string }[] = [
  {
    slug: "fda-drop-ball-eyewear",
    title: "US FDA Drop Ball Impact Resistance & Class 1 Eyewear Codes",
    replacedBy: "us-fda-eyewear",
  },
  {
    slug: "fta-origin-declarations",
    title: "Preferential Origin Declarations, EUR.1 Thresholds & EU MDR (MDCG 2025-8)",
  },
];

const COMMISSION_GUIDANCE_URL =
  "https://taxation-customs.ec.europa.eu/document/download/053e5b4e-f0be-4f20-9a23-3e3b659a6676_en?filename=Guidance_5_October_2026.pdf";

export const COMPLIANCE_GUIDES: ComplianceGuide[] = [
  {
    slug: "eu-2026-low-value-duty",
    title: "EU Low-Value Customs Duty and Union Handling Fee",
    category: "EU Customs",
    teaser:
      "How the quote applies the EU low-value customs duty and the Union handling fee, the legal sources, and what the quote does not cover.",
    evidenceStatus: "unverified",
    summary:
      "From 1 July 2026 until 1 July 2028, goods sold in distance sales in a consignment with an intrinsic value of €150 or less pay a customs duty of €3 per item, unless they are imported outside IOSS and benefit from preferential measures. From 1 November 2026, goods sold in distance sales also pay a €2 Union handling fee per item, at any consignment value.",
    bullets: [
      "€3 duty: Council Regulation (EU) 2026/382, Art. 2, applies it from 1 July 2026 until 1 July 2028 per item in a consignment with an intrinsic value of €150 or less, where the import is exempt from VAT under IOSS (Directive 2006/112/EC, Art. 143(1)(ca)) or the goods are 'goods in postal consignment'. Delegated Regulation (EU) 2015/2446, Art. 1(24), as amended by Delegated Regulation (EU) 2026/1022, defines those as distance-sale goods in such a consignment, excluding IOSS goods and goods which benefit from preferential measures.",
      "End date of the €3 duty (unresolved): Art. 2 of Regulation (EU) 2026/382 applies it 'until 1 July 2028'. The quote reads 30 June 2028 as the last day and applies the normal tariff from 1 July 2028, with an EU_LOW_VALUE_END_DATE_AMBIGUOUS warning on quotes dated 1 July 2028. That reading is not settled. Recital 2 of the same regulation says 'Until 1 July 2021, the import VAT was also exempted' for an exemption whose replacement took effect on 1 July 2021; Regulation (EU) 2026/2108, Art. 285, runs one regime 'Until 30 June 2028' and the next 'From 1 July 2028'; the Commission's guidance (§ 3.1) says the duty 'will apply until 1 July 2028' and the normal rate 'after that date'.",
      "Union handling fee: Regulation (EU) 2026/2108, Art. 20(2), charges it per item on goods sold in distance sales. Delegated Regulation (EU) 2026/2152 sets it at €2 per item (Art. 1) from 1 November 2026 (Art. 2). The Commission's guidance (§ 3.2) confirms it also applies to consignments above €150.",
      "Distance sale: both charges depend on a distance sale of imported goods as defined in Art. 14(4)(2) of Directive 2006/112/EC: goods dispatched or transported by or on behalf of the supplier (including where the supplier intervenes indirectly) from a third territory or third country to a customer in a member state who is a non-taxable person, or a taxable person or non-taxable legal person whose intra-Community acquisitions are not subject to VAT (point (a)), where the goods are neither new means of transport nor goods supplied after assembly or installation, with or without a trial run, by or on behalf of the supplier (point (b)). The API does not apply this test. It approximates it with buyerType: B2C is treated as a distance sale and B2B is not. Sales that do not fit that approximation, such as a sale to a public body that is not registered for VAT, a sale where the customer arranges transport without the supplier's involvement, or goods the supplier installs or assembles, can be quoted wrongly.",
      "Item: one or more goods in a consignment sharing the same tariff classification, description and, if the data requirements of the relevant customs declaration provide for it, origin (Delegated Regulation (EU) 2015/2446, Art. 1(61), inserted by Delegated Regulation (EU) 2026/1022). The Commission's guidance (§ 5.2) notes that the H6 and H7 low-value declarations have no country-of-origin data element and the H1 standard declaration has one, and that in practice both charges apply per declaration line, irrespective of quantity.",
      "How the quote counts items: it groups lines by HS6 code, description and origin, the count on an H1 declaration. H7 is optional and cannot be used for goods subject to prohibitions and restrictions or excise duties, which need H1 (Delegated Regulation (EU) 2015/2446, Art. 143a, as replaced by Delegated Regulation (EU) 2026/1022, Art. 1(10); guidance § 6.2); the quote cannot tell which declaration will be used. Where lines differ only in origin, it returns an EU_ITEM_GROUPING_ASSUMED_H1 warning saying how many fewer items an H6 or H7 declaration would give. A declaration that classifies goods more finely than HS6 can have more items than the quote counts.",
      "Example (buyerType B2C, consignment of €150 or less, no preference): two pairs of identical sunglasses under 9004.10 from the same origin, declared together on one declaration line, are one item, so €3 duty and €2 handling fee. Identical goods may also be declared on separate lines, and then each line is an item (Delegated Regulation (EU) 2026/1022, recital 4; guidance § 5.2: both charges apply per declaration line, irrespective of quantity), so €6 duty and €4 handling fee. The quote assumes identical goods are grouped on one line. Sunglasses (9004.10) and unmounted Rx lenses (9001.50) are two items in any case, so €6 duty and €4 handling fee.",
      "IOSS and preferences: under IOSS, every item in a consignment of €150 or less pays €3, whether or not a preference exists. Outside IOSS, goods that benefit from preferential measures are excluded from the €3 duty and pay the preferential tariff; the Commission's guidance (§ 5.4) says the preference must be claimed in an H1 declaration. Both pay the handling fee. The quote treats a non-IOSS line as benefiting from a preference when the tariff data has a lower preferential rate for its origin and the request states a proof of origin that travels with the goods (originProof origin_declaration or movement_certificate, or preferentialOriginProof true). Pass euIossImport; if it is omitted and a preferential rate exists, the quote assumes non-IOSS and returns an unknowns[] warning.",
      "Consignments above €150 pay the normal tariff (MFN or preferential). The handling fee still applies to distance sales. For buyerType B2B the quote charges neither the €3 duty nor the handling fee.",
      "VAT on the handling fee: the Commission's guidance (§ 9.2) treats the fee as an incidental expense that forms part of the VAT taxable amount (Directive 2006/112/EC, Arts. 73, 78 first paragraph (b) and 86(1)(b)). Under IOSS the importation is exempt from VAT, so no import VAT is due on the fee; where the fee is charged to the consumer at the moment of sale, it forms part of the taxable amount declared in the IOSS VAT return (§ 9.2.1). Under the special arrangements and the standard procedure, the fee forms part of the taxable amount on which import VAT is charged (§§ 9.2.2–9.2.3). The quote adds each line's fee share to the import VAT base unless the line is under IOSS. Under IOSS the IOSS holder or its indirect representative declares the goods and pays the fee to customs (§ 6.4); the request does not say whether or when the fee is passed on to the consumer, so the quote assumes it follows the Incoterm: included in the sales VAT base for DDP (charged at checkout), left out for DAP. If the seller charges the fee at checkout under DAP, it belongs in that base.",
      "VAT on IOSS goods: an IOSS importation is exempt from import VAT (Directive 2006/112/EC, Art. 143(1)(ca)); VAT on the sale becomes chargeable when the payment has been accepted (Art. 369n), which the Commission's guidance (§ 4.1) describes as the time the payment confirmation, payment authorisation message or commitment for payment from the customer is received by or on behalf of the supplier, regardless of when the money is actually paid. It is declared in the IOSS return. IOSS covers only distance sales of goods other than products subject to excise duty, in consignments of €150 or less (Art. 369l), and applies from 1 July 2021 (Directive (EU) 2017/2455, Art. 2, as amended by Council Decision (EU) 2020/1109, Art. 1). The quote treats a line as IOSS when euIossImport is true, buyerType is B2C, the consignment is €150 or less, asOf is 1 July 2021 or later, and the HS6 code is outside chapters 22 and 24, which it treats as possible excise goods because it has no excise mapping (with an EU_IOSS_EXCISE_ASSUMED warning); otherwise it returns EU_IOSS_NOT_AVAILABLE. For IOSS lines importTax is zero and VAT on the sale is reported as salesVat, at the destination's rate, on the goods and shipping charged plus, for DDP, the duty, handling fee and contractual brokerage charged at checkout (Arts. 73 and 78(b); brokerage that is a repayment of expenditure in the customer's name is excluded under Art. 79(c), which the request cannot show). salesVat is part of checkoutTotal under DDP and DAP and never part of dueOnDelivery. If euIossImport is omitted for a B2C consignment of €150 or less, the quote assumes non-IOSS and returns an EU_IOSS_STATUS_UNKNOWN warning.",
      "Import VAT base: the taxable amount is the customs value (Directive 2006/112/EC, Art. 85) plus, in so far as not already included, duties and charges due by reason of importation (Art. 86(1)(a)) and incidental expenses such as transport and insurance up to the first place of destination in the member state of importation, or to a further place of destination in the EU if known when the chargeable event occurs (Art. 86(1)(b)). The quote adds the whole allocated shipping charge for destinations whose valuation base includes transport; it does not split transport by place of destination.",
    ],
    sources: [
      {
        label: "Council Regulation (EU) 2026/382, Art. 2 and recital 2",
        url: "https://eur-lex.europa.eu/eli/reg/2026/382/oj",
      },
      {
        label:
          "Commission Delegated Regulation (EU) 2026/1022, recital 4 and Art. 1(1) and (10) (amending Delegated Regulation (EU) 2015/2446, Arts. 1(24), 1(61) and 143a)",
        url: "https://eur-lex.europa.eu/eli/reg_del/2026/1022/oj",
      },
      {
        label: "Regulation (EU) 2026/2108, Arts. 20(2), 20(5) and 285",
        url: "https://eur-lex.europa.eu/eli/reg/2026/2108/oj",
      },
      {
        label: "Commission Delegated Regulation (EU) 2026/2152, Arts. 1–2",
        url: "https://eur-lex.europa.eu/eli/reg_del/2026/2152/oj",
      },
      {
        label:
          "Council Directive 2006/112/EC (consolidated version of 14 April 2025), Arts. 14(4)(2), 73, 78, 79(c), 85, 86, 143(1)(ca), 369l and 369n",
        url: "https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02006L0112-20250414",
      },
      {
        label:
          "European Commission, 'The temporary EUR 3 customs duty and the Union handling fee' (version of 5 October 2026), §§ 3.1, 3.2, 4.1, 5.2, 5.4, 6.2, 6.4 and 9.2",
        url: COMMISSION_GUIDANCE_URL,
      },
      {
        label:
          "Council Directive (EU) 2017/2455, Art. 2 (amendments to Directive 2006/112/EC, including IOSS), as amended by Council Decision (EU) 2020/1109",
        url: "https://eur-lex.europa.eu/eli/dir/2017/2455/oj",
      },
      {
        label:
          "Council Decision (EU) 2020/1109, Art. 1 (IOSS amendments 'with effect from 1 July 2021')",
        url: "https://eur-lex.europa.eu/eli/dec/2020/1109/oj",
      },
    ],
    examplePayload: {
      asOf: "2026-12-05",
      origin: { country: "CN" },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      euIossImport: true,
      shipping: { amount: 1000, currency: "EUR" },
      items: [
        {
          id: "sg",
          hs6: "900410",
          originCountry: "CN",
          quantity: 1,
          unitPrice: { amount: 8000, currency: "EUR" },
        },
        {
          id: "lens",
          hs6: "900150",
          originCountry: "CN",
          quantity: 1,
          unitPrice: { amount: 6000, currency: "EUR" },
        },
      ],
    },
  },
];

// ---------------------------------------------------------------------------
// Claim-level evidence (AGENTS.md citation standard)
// ---------------------------------------------------------------------------

import capturesJson from "../../../../rules/evidence/captures.json";
import evidenceSourcesJson from "../../../../rules/evidence/sources.json";
import {
  type CapturesManifest,
  CapturesManifestSchema,
  type CountryEvidence,
  CountryEvidenceSchema,
  type EvidenceSource,
  EvidenceSourceSchema,
  type GuideEvidence,
  GuideEvidenceSchema,
  type ServedSource,
  servedEvidence,
  type TariffEvidence,
  TariffEvidenceSchema,
} from "../../../api/src/customs/evidence";
import { CALCULATION_EVIDENCE } from "../../../api/src/customs/evidence-pack";
import { GOODS_RATE_EVIDENCE } from "../../../api/src/customs/goods-rates";

export const EVIDENCE_SOURCES: Record<string, EvidenceSource> = Object.fromEntries(
  Object.entries(evidenceSourcesJson.sources).map(([id, s]) => [id, EvidenceSourceSchema.parse(s)]),
);
export const EVIDENCE_CAPTURES: CapturesManifest = CapturesManifestSchema.parse(capturesJson);

const claimFiles = import.meta.glob<{ default: unknown }>(
  "../../../../rules/evidence/claims/*.json",
  { eager: true },
);

/** Countries whose page meets the citation standard, keyed by ISO2. */
export const COUNTRY_EVIDENCE: Record<string, CountryEvidence> = Object.fromEntries(
  Object.values(claimFiles).map((m) => {
    const doc = CountryEvidenceSchema.parse(m.default);
    return [doc.country, doc];
  }),
);

const tariffClaimFiles = import.meta.glob<{ default: unknown }>(
  "../../../../rules/evidence/tariffs/*.json",
  { eager: true },
);

/** Tariff jurisdictions with claim-level evidence for the entries they cover, keyed EU, GB, US. */
export const TARIFF_EVIDENCE: Record<string, TariffEvidence> = Object.fromEntries(
  Object.values(tariffClaimFiles).map((m) => {
    const doc = TariffEvidenceSchema.parse(m.default);
    return [doc.jurisdiction, doc];
  }),
);

const guideFiles = import.meta.glob<{ default: unknown }>(
  "../../../../rules/evidence/guides/*.json",
  { eager: true },
);

/** Compliance guides whose every statement carries claim-level evidence (verified pages). */
export const EVIDENCE_GUIDES: GuideEvidence[] = Object.values(guideFiles).map((m) =>
  GuideEvidenceSchema.parse(m.default),
);

/** Every live guide, for listings: evidenced guides first, then unverified ones. */
export const GUIDE_LISTING: {
  slug: string;
  title: string;
  teaser: string;
  category: string;
  verified: boolean;
}[] = [
  ...EVIDENCE_GUIDES.map((g) => ({ ...g, verified: true })),
  ...COMPLIANCE_GUIDES.map((g) => ({ ...g, verified: false })),
];

/** Calculation rules whose parameters carry claim-level evidence, keyed by jurisdiction. */
export { CALCULATION_EVIDENCE };

/** Every cited source with its archived snapshot, as served under /evidence/. */
export const SERVED_EVIDENCE: Record<string, ServedSource> = servedEvidence(
  [
    ...Object.values(COUNTRY_EVIDENCE),
    ...Object.values(TARIFF_EVIDENCE),
    ...EVIDENCE_GUIDES,
    ...Object.values(GOODS_RATE_EVIDENCE),
    ...Object.values(CALCULATION_EVIDENCE),
  ],
  EVIDENCE_SOURCES,
  EVIDENCE_CAPTURES,
);
