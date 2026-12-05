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

export interface ComplianceGuide {
  slug: string;
  title: string;
  category: string;
  citation: string;
  sourceUrl: string;
  summary: string;
  bullets: string[];
  examplePayload: Record<string, unknown>;
}

export const COMPLIANCE_GUIDES: ComplianceGuide[] = [
  {
    slug: "fda-drop-ball-eyewear",
    title: "US FDA Drop Ball Impact Resistance & Class 1 Eyewear Codes",
    category: "US Compliance",
    citation: "21 CFR 801.410 & 21 CFR 886.5840–5850",
    sourceUrl:
      "https://www.ecfr.gov/current/title-21/chapter-I/subchapter-H/part-801/subpart-H/section-801.410",
    summary:
      "Every pair of eyeglasses and sunglasses imported into the United States must comply with FDA impact-resistance testing (Drop Ball) and declare the correct Class 1, 510(k)-exempt product code.",
    bullets: [
      "Use verified Class 1 product codes only: HQG (Rx lenses/spectacles), HQZ (frames only), HQY (non-Rx sunglasses), HOI (magnifying/reading spectacles). Never use HQJ or HQA (Class 2 surgical devices).",
      "Plastic, polycarbonate, and Trivex lenses may use statistical batch testing; glass lenses require individual testing (21 CFR 801.410(c)(3)).",
      "Foreign manufacturers and initial importers must hold an active FDA Establishment Registration and Device Listing (21 CFR Part 807).",
      "POST /v1/customs/requirements automatically emits carrier hints and pre-ship blockers if Establishment Registration or Drop Ball lot evidence is missing.",
    ],
    examplePayload: {
      origin: { country: "CH" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "USD",
      items: [
        {
          id: "rx_1",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 24000, currency: "USD" },
          vertical: "eyewear",
          verticalAttrs: { category: "rx_spectacles", lensMaterial: "polycarbonate" },
        },
      ],
    },
  },
  {
    slug: "eu-2026-low-value-duty",
    title: "EU 2026 €3 Low-Value Duty Per Distinct Tariff Subheading",
    category: "EU Customs",
    citation: "Regulation (EU) OJ:L_202600382",
    sourceUrl: "https://eur-lex.europa.eu/eli/reg/2026/382/oj",
    summary:
      "Starting July 1, 2026, EU parcels with intrinsic value <= €150 incur a temporary €3 customs duty assessed per distinct tariff subheading category — not a flat €3 per parcel — plus a €2 Union handling fee from November 1, 2026.",
    bullets: [
      "Two lines sharing the same subheading (e.g. two pairs of sunglasses under 9004.10) incur €3 total duty, allocated proportionally via shareOut().",
      "Two lines with different subheadings (e.g. sunglasses 9004.10 + unmounted Rx lenses 9001.50) incur €6 total duty (€3 × 2 categories).",
      "Import VAT in the destination EU member state still applies on CIF + Duty.",
      "Parcels with intrinsic value > €150 revert to standard MFN or preferential FTA rates (e.g. 0% under EU–Switzerland FTA with origin declaration).",
    ],
    examplePayload: {
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      shipping: { amount: 1000, currency: "EUR" },
      items: [
        {
          id: "sg",
          hs6: "900410",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 8000, currency: "EUR" },
        },
        {
          id: "lens",
          hs6: "900150",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 6000, currency: "EUR" },
        },
      ],
    },
  },
  {
    slug: "fta-origin-declarations",
    title: "Preferential Origin Declarations, EUR.1 Thresholds & EU MDR (MDCG 2025-8)",
    category: "Origin & Compliance",
    citation: "EU–CH FTA / PEM Convention & MDCG 2025-8",
    sourceUrl: "https://www.trade-tariff.service.gov.uk/xi/api/v2",
    summary:
      "How to claim 0% preferential duty under bilateral FTAs (EU–CH, UK–CH, Japan–CH EPA, CETA, USMCA) without risking post-clearance clawbacks, plus EU MDR Class I rules for prescription eyewear.",
    bullets: [
      "Consignments <= €6,000 can use an Invoice Origin Declaration; consignments > €6,000 require an Approved Exporter / REX authorization or a formal EUR.1 Movement Certificate.",
      "Israel-origin shipments into the EU require customs document code Y864 alongside the origin statement.",
      "Never pass null originCountry for DDP exports — missing origin triggers a blocking unknown rather than a silent 0% guess.",
      "Under EU MDR (MDCG 2025-8), individual prescription values alone do NOT make spectacles custom-made (Annex XIII); standard Rx eyewear is an ordinary Class I CE device requiring Declaration of Conformity, EU Authorised Rep (Art. 11), and EU Importer (Art. 13).",
    ],
    examplePayload: {
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      items: [
        {
          id: "eu_rx",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 22000, currency: "EUR" },
          vertical: "eyewear",
          verticalAttrs: { category: "rx_spectacles" },
        },
      ],
    },
  },
];
