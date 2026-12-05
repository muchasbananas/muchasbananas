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
    slug: "eu-2026-low-value-duty",
    title: "EU €3 Per-Item Duty on Low-Value Distance Sales and €2 Union Handling Fee",
    category: "EU Customs",
    citation:
      "Council Regulation (EU) 2026/382, Art. 2; Delegated Regulation (EU) 2015/2446, Art. 1(24) and 1(61), as amended by Delegated Regulation (EU) 2026/1022; Regulation (EU) 2026/2108, Art. 20(2); Delegated Regulation (EU) 2026/2152, Art. 1",
    sourceUrl: "https://eur-lex.europa.eu/eli/reg/2026/382/oj",
    summary:
      "From 1 July 2026 until 1 July 2028, goods sold B2C as distance sales in a consignment with an intrinsic value of €150 or less pay a €3 customs duty per item instead of the tariff rate. From 1 November 2026, B2C distance sales of any value also pay a €2 Union handling fee per item.",
    bullets: [
      "An item is all goods in the consignment that share the same tariff classification, description and origin (Delegated Regulation (EU) 2015/2446, Art. 1(61)). Example (B2C, consignment ≤ €150, no preferential rate claimed): two pairs of identical sunglasses under 9004.10 from the same origin are one item, so €3 duty and €2 handling fee.",
      "In the same situation, sunglasses (9004.10) and unmounted Rx lenses (9001.50) are two items, so €6 duty and €4 handling fee.",
      "Goods imported under the Import One-Stop Shop (IOSS) always pay €3 per item. Goods outside IOSS that qualify for a preferential rate keep that rate instead. Pass euIossImport in the quote request; if it is omitted and a preferential rate applies, the quote assumes non-IOSS and returns an unknowns[] warning.",
      "B2B imports are not distance sales: they pay the normal tariff, and the quote adds no Union handling fee for them.",
      "Consignments with an intrinsic value above €150 pay the normal MFN or preferential tariff; the €2 handling fee per item still applies to B2C distance sales.",
      "The quote groups items by HS6 code, description and origin. The customs declaration may classify goods at a finer level, which can increase the item count.",
      "Import VAT in the destination member state is computed on customs value plus duty. The Commission's customs guidance on the EUR 3 duty (version of 5 October 2026, section 9.2) says the handling fee forms part of the VAT taxable amount (Directive 2006/112/EC, Art. 86(1)(b)). The quote does not yet add the fee to the VAT base, so it understates import VAT; it flags this in unknowns[].",
    ],
    examplePayload: {
      asOf: "2026-12-05",
      origin: { country: "CH" },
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
];
