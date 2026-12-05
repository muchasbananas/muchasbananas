import type { APIRoute } from "astro";
import { llmsWarningLines } from "../../../api/src/customs/warning-docs";
import { COMPLIANCE_GUIDES, RULES_MANIFEST, UNVERIFIED_LABEL, VAT_COUNTRIES } from "../lib/rules";

export const GET: APIRoute = () => {
  const lines = [
    "# Muchas Bananas",
    "",
    "> Open-source (MIT), API-first cross-border commerce platform for landed cost, normalized government tariffs, 38-country VAT/GST & de minimis, and compliance checklists.",
    "",
    `- Website: https://muchasbananas.com`,
    `- API Base URL: https://api.muchasbananas.com/v1`,
    `- OpenAPI 3.1 Spec: https://api.muchasbananas.com/v1/openapi.json`,
    `- Interactive Docs: https://muchasbananas.com/docs`,
    `- RulePack Version: ${RULES_MANIFEST.rulesetVersion}`,
    `- Known At: ${RULES_MANIFEST.knownAt}`,
    "",
    "## Endpoints",
    "- POST https://api.muchasbananas.com/v1/customs/quote — Full per-line & total landed cost (integer minor units, origin VAT stripping, FX, MFN/FTA/US Ch.99 duty, the EU low-value customs duty and Union handling fee (see https://muchasbananas.com/customs/compliance/eu-2026-low-value-duty), optional euIossImport flag, optional gbSellerVatRegistered flag and buyerIdsProvided (for example vat_number) for GB low-value consignments, VAT on the sale reported as salesVat, CIF+Duty VAT, trace[] citations, unknowns[])",
    "- POST https://api.muchasbananas.com/v1/customs/requirements — Checkout buyer IDs (KR PCCC, EU B2B VAT/EORI), DAP consent, carrier hints, required documents, and vertical compliance blockers",
    "- GET  https://api.muchasbananas.com/v1/customs/tariffs/:jurisdiction/:hs — Normalized tariff lookup (EU, GB, US, JP, CA, SG, CH; 4-6 HS6 codes per jurisdiction so far; other codes return 404 tariff_not_found)",
    "- GET  https://api.muchasbananas.com/v1/customs/countries/:iso2 — 38-country VAT/GST, valuation base, and 3-way de minimis lookup",
    "- GET  https://api.muchasbananas.com/v1/customs/coverage — RulePack version, coverage counts, verticals, and feed health",
    "",
    "## Compliance Guides",
    ...COMPLIANCE_GUIDES.map(
      (g) =>
        `- https://muchasbananas.com/customs/compliance/${g.slug} — ${g.title}${g.evidenceStatus === "unverified" ? ` (${UNVERIFIED_LABEL})` : ""}`,
    ),
    "",
    ...llmsWarningLines(),
    "",
    `## Supported Countries (${Object.keys(VAT_COUNTRIES).length})`,
    Object.keys(VAT_COUNTRIES).sort().join(", "),
    "",
  ];

  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
