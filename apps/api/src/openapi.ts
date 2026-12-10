import { loadDefaultRulePack } from "./customs/rulepack.js";
import { openApiWarningSchemas, WARNINGS_PAGE_URL } from "./customs/warning-docs.js";
import { APP_VERSION } from "./version.js";

export function buildOpenApiSpec() {
  const pack = loadDefaultRulePack();

  return {
    openapi: "3.1.0",
    info: {
      title: "Muchas Bananas API",
      version: APP_VERSION,
      "x-ruleset-version": pack.manifest.rulesetVersion,
      description:
        'Open-source, API-first cross-border commerce platform — Landed Cost, Tariffs, VAT/GST, De Minimis & Compliance. Informational estimates (`basis: "estimate"`); each response and trace step is labelled `verified` (backed by claim-level primary sources) or `unverified` (evidence pending).',
      license: {
        name: "AGPL-3.0-only",
        url: "https://github.com/MuchasBananas/muchasbananas/blob/main/LICENSE",
      },
    },
    servers: [
      {
        url: "https://api.muchasbananas.com",
        description: "Production Cloudflare Edge API",
      },
    ],
    tags: [
      {
        name: "Customs",
        description: "Landed cost quotes, compliance requirements, tariffs, and country rules",
      },
      { name: "Meta", description: "Coverage, health, and OpenAPI specification" },
    ],
    paths: {
      "/v1/customs/quote": {
        post: {
          tags: ["Customs"],
          summary: "Calculate landed cost quote",
          description:
            "Computes per-line and total landed cost using integer minor-unit math, origin VAT stripping, FX, MFN/FTA/Chapter 99 duty, CIF+Duty VAT/GST, and 3-way de minimis. For EU destinations it also applies the EU low-value customs duty and the Union handling fee per item when buyerType is B2C; the API treats B2C as a distance sale and B2B as not, which approximates the legal test. See https://muchasbananas.com/customs/compliance/eu-2026-low-value-duty for how the quote applies them and what it does not cover. In a cross-border quote to a destination with a loaded tariff schedule, a line whose HS6 code is not in the tariff data gets a MISSING_TARIFF_CELL unknown, unless the parcel is within a duty de minimis (a line charged the EU low-value duty keeps that dutyMethod and amount but is still flagged). Domestic and intra-EU quotes charge no customs duty and never check the code. Import VAT/GST uses the destination's standard rate unless a goods-rate rule covers the line (see https://muchasbananas.com/customs/goods-rates/{iso2}). A rule matches the line's HS6 code and, where the code does not decide it, the vertical attributes (for eyewear: verticalAttrs.category). A reduced rate that applies to every import of the goods is applied (trace step goods_rate_applied); a rate the law ties to a condition the request does not establish (a prescription, a disability) is not applied: the line keeps the standard rate and gets a REDUCED_VAT_RATE_CONDITIONAL warning naming the condition and the lower rate. Where the law leaves the goods at the standard rate, trace step goods_rate_standard says so. Lines no rule covers keep the REDUCED_VAT_RATE_NOT_EVALUATED warning where reduced rates for imported goods exist and VAT is charged. Where a destination's low-value relief has conditions the request does not establish, unknowns[] carries warnings: DE_MINIMIS_EXCLUDED_GOODS (a line's HS code may hold goods the relief excludes, so no relief was applied), DE_MINIMIS_EXCLUSION_NOT_EVALUATED (a line has no HS code, so the exclusion could not be checked), DE_MINIMIS_DISCOUNT_MAY_NOT_COUNT (the relief was applied after a discount the destination may not deduct), and SPLIT_CONSIGNMENT_NOT_EVALUATED (the destination combines packages sent within a time window). OTHER_IMPORT_TAXES_NOT_EVALUATED names import taxes besides duty and VAT that the quote does not compute.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/QuoteRequest" },
                example: {
                  asOf: "2026-12-05",
                  origin: { country: "CH", originVatRate: 8.1 },
                  destination: { country: "DE", region: null },
                  incoterms: "DDP",
                  buyerType: "B2C",
                  currency: "EUR",
                  discount: { amount: 2000, currency: "EUR" },
                  shipping: { amount: 1200, currency: "EUR" },
                  items: [
                    {
                      id: "line_1",
                      hs6: "900490",
                      originCountry: "CH",
                      quantity: 1,
                      unitPrice: { amount: 22000, currency: "EUR" },
                      taxMode: "net",
                    },
                  ],
                },
              },
            },
          },
          responses: {
            "200": {
              description:
                "Landed cost estimate with trace[] citations and explicit unknowns[]. Each line has a dutyMethod (mfn, fta, ch99_stacked, eu_low_value_per_item, de_minimis_relief, domestic, unknown), a nationalCode when one declarable code is known, and, where the classification or a preference cannot be settled, candidateCodes and a dutyRange {min, max}: duty is then the maximum. A line whose origin has a lower preferential rate at the destination has a preference object: whether it applied (status, reason), under which program, the proof stated, and where the rule data has it, the origin declaration text with the origin filled in, its conditions (value limits, validity, the origin rule for the goods), the retrospective route and the citation. For the US, Chapter 99 is modelled from 24 July 2026 for the US note 52 duties of the origins loaded (all-in headings such as 9903.05.74 set the total rate; others add to the column 1 rate) and for Section 301 List 4A; other dates and origins return a blocking unknown. Each line also has a unionHandlingFee, an importTax and a salesVat. salesVat is VAT on the sale, collected by the seller at checkout where no VAT is due on the importation: for EU imports under IOSS, and for GB low-value consignments (see the gb_low_value_* trace steps and the GB_* unknowns[] codes). In those cases importTax is zero; salesVat is included in checkoutTotal for DDP and DAP and never in dueOnDelivery. Every trace step, and every unknowns[] entry that states legal rules, carries verification: unverified until claim-level evidence exists. Steps and warnings that rest on claim-level evidence instead list those claims in claims[] (id, kind, url of the claim on its page). Tariff and Chapter 99 steps list the claims[] they rest on (links to the tariff page anchors with quoted, archived sources) and drop the label when every value they use is evidenced. collection.assumptions lists facts the collection split depends on that the request does not establish.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      unknowns: {
                        type: "array",
                        description: `Every code, its severity and who must act: ${WARNINGS_PAGE_URL}`,
                        items: { $ref: "#/components/schemas/UnknownItem" },
                      },
                    },
                  },
                },
              },
            },
            "400": {
              description:
                "Validation error, line limit exceeded, or unsupported_currency (the quote needs an exchange rate the FX table does not have)",
            },
            "429": { description: "Anonymous rate limit or 20 unique HS6/day cap exceeded" },
          },
        },
      },
      "/v1/customs/requirements": {
        post: {
          tags: ["Customs"],
          summary: "Evaluate shipment compliance & checkout requirements",
          description:
            "Returns required checkout buyer IDs (e.g. KR PCCC, EU B2B VAT/EORI), DAP consent, carrier/EDI hints (e.g. IL Y864, US openFDA codes), required documents, and pre-ship blockers. A hint, document or blocker that an evidenced page proves lists those claims in `claims` (its sourceUrl is the first claim); one that no evidenced claim proves carries verification: unverified.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RequirementsRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Shipment requirements and compliance blockers",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      blockers: {
                        type: "array",
                        description: `Every code and who must act: ${WARNINGS_PAGE_URL}`,
                        items: { $ref: "#/components/schemas/Blocker" },
                      },
                      unknowns: {
                        type: "array",
                        items: { $ref: "#/components/schemas/UnknownItem" },
                      },
                    },
                  },
                },
              },
            },
            "400": { description: "Validation error" },
          },
        },
      },
      "/v1/customs/tariffs/{jurisdiction}/{hs}": {
        get: {
          tags: ["Customs"],
          summary: "Normalized tariff lookup",
          parameters: [
            {
              name: "jurisdiction",
              in: "path",
              required: true,
              schema: { type: "string", enum: ["EU", "GB", "US", "JP", "CA", "SG", "CH"] },
            },
            {
              name: "hs",
              in: "path",
              required: true,
              schema: { type: "string", example: "900410" },
            },
            {
              name: "asOf",
              in: "query",
              required: false,
              schema: { type: "string", format: "date", example: "2026-12-05" },
            },
          ],
          responses: {
            "200": { description: "Normalized MFN, FTA origins, low-value policy, and source URL" },
            "404": { description: "Tariff entry not found" },
          },
        },
      },
      "/v1/customs/inputs": {
        get: {
          tags: ["Customs"],
          summary: "Optional quote inputs a goods code needs for an exact duty",
          description:
            "Lists the optional line inputs (netWeightGrams, grossWeightGrams, volumeLitres, alcoholByVolumePct, supplementaryUnits, nationalCode, originCountry) that the duty measures of a code can need, so an integration can collect them before quoting. A quote without a needed input returns a dutyRange or an unknown duty, with an INPUT_REQUIRED entry naming the field.",
          parameters: [
            {
              name: "code",
              in: "query",
              required: true,
              schema: { type: "string", example: "9004101000" },
              description: "HS6 or 10-digit national code; dots and spaces are ignored.",
            },
            {
              name: "to",
              in: "query",
              required: true,
              schema: { type: "string", example: "DE" },
              description: "Destination country (ISO 3166-1 alpha-2).",
            },
            {
              name: "from",
              in: "query",
              required: false,
              schema: { type: "string", example: "CH" },
              description:
                "Origin country of the goods. Without it, inputs of every origin's measures are listed.",
            },
            {
              name: "asOf",
              in: "query",
              required: false,
              schema: { type: "string", format: "date" },
            },
          ],
          responses: {
            "200": {
              description:
                "jurisdiction, hs6, nationalCode, effectiveAt, loaded (false when no duty data is loaded for the code), nationalCodes in force, and inputs[] of { field, reason, measures }",
            },
            "400": { description: "Invalid code, country or date" },
            "404": { description: "Destination not in the rule pack, or without a tariff" },
          },
        },
      },
      "/v1/customs/countries/{iso2}": {
        get: {
          tags: ["Customs"],
          summary: "Country VAT/GST, valuation base & 3-way de minimis lookup",
          parameters: [
            {
              name: "iso2",
              in: "path",
              required: true,
              schema: { type: "string", example: "DE" },
            },
          ],
          responses: {
            "200": {
              description:
                'Country tax and de minimis metadata. `verification` is "claim_level_evidence" when every value is backed by a pinpointed, quoted, archived official source (or labelled as Muchas Bananas policy) in `evidence.claims` (legacy `citations` is then empty), or "unverified" when it is not. Each evidence item gives `snapshotSha256` (SHA-256 of the archived copy), `snapshotUrl` (that copy, gzipped), `viewerUrl` (the quote highlighted in the archived copy) and, only where a screenshot is kept, `captureUrl` (a PNG). `captureUrl` is optional.',
            },
            "404": { description: "Country not found" },
          },
        },
      },
      "/v1/customs/coverage": {
        get: {
          tags: ["Meta"],
          summary: "RulePack coverage, version, and feed freshness health",
          responses: {
            "200": { description: "Coverage metadata and feed health status" },
          },
        },
      },
    },
    components: {
      schemas: {
        ...openApiWarningSchemas(),
        Money: {
          type: "object",
          required: ["amount", "currency"],
          properties: {
            amount: {
              type: "integer",
              description: "Integer minor units (e.g. 22000 for €220.00)",
            },
            currency: { type: "string", pattern: "^[A-Z]{3}$", example: "EUR" },
          },
        },
        QuoteRequest: {
          type: "object",
          required: ["origin", "destination", "currency", "items"],
          properties: {
            asOf: { type: "string", format: "date" },
            origin: {
              type: "object",
              required: ["country"],
              properties: {
                country: { type: "string", pattern: "^[A-Z]{2}$" },
                originVatRate: { type: "number" },
              },
            },
            destination: {
              type: "object",
              required: ["country"],
              properties: {
                country: { type: "string", pattern: "^[A-Z]{2}$" },
                region: {
                  type: ["string", "null"],
                  description:
                    "The buyer's region (ISO 3166-2 subdivision code, with or without the country prefix: ON or CA-ON). Where the destination's rate on import depends on it (a regional_rate rule), the quote charges that region's rate, and warns when it is missing.",
                },
              },
            },
            incoterms: { type: "string", enum: ["DDP", "DAP"], default: "DDP" },
            buyerType: { type: "string", enum: ["B2C", "B2B"], default: "B2C" },
            currency: { type: "string", pattern: "^[A-Z]{3}$" },
            discount: { $ref: "#/components/schemas/Money" },
            shipping: { $ref: "#/components/schemas/Money" },
            shippingToEntry: {
              $ref: "#/components/schemas/Money",
              description:
                "The part of shipping that pays for transport up to the place where the goods enter the destination's customs territory (for example a carrier's apportionment). A commercial figure the quote does not check, capped at shipping. Where the customs value includes transport only up to that place (EU), the duty base uses it; without it the duty base keeps the whole shipping charge and a CUSTOMS_VALUE_TRANSPORT_UNSTATED warning says so.",
            },
            preferentialOriginProof: {
              type: "boolean",
              description:
                "Whether a proof of preferential origin (for example a movement certificate EUR.1 or an origin declaration on the commercial invoice) travels with the goods for every line. A line's own preferentialOriginProof overrides it. false: a line whose origin qualifies for a preference pays the MFN rate and gets a PREFERENCE_NOT_CLAIMED warning. Unset (since 0.4.0; before, unset meant true): the proof is unknown, so the line pays the MFN rate, dutyRange reaches down to the preferential rate, and a PREFERENCE_PROOF_UNKNOWN warning names the preference and its proof.",
            },
            originProof: {
              type: "string",
              enum: ["origin_declaration", "movement_certificate", "supplier_declaration", "none"],
              description:
                "The proof of preferential origin the seller holds, for every line (a line's own originProof or preferentialOriginProof overrides it); it takes precedence over preferentialOriginProof. origin_declaration or movement_certificate: that proof travels with the goods, and a line whose origin has a preference is charged the preferential rate if the agreement accepts that proof (otherwise PREFERENCE_PROOF_NOT_ACCEPTED). supplier_declaration: the seller holds only its supplier's proof of origin, so no proof travels: the line pays the MFN rate and a PREFERENCE_SUPPLIER_PROOF_ONLY warning says what proof to make out. none: as preferentialOriginProof false. Each such line reports preference {status, reason, program, origin, ratePct, proofStated, proof {agreement, accepted, declarationText, conditions, retrospective, citation, sourceUrl}, openQuestions}. Questions of origin law no source settles are named in ORIGIN_RULE_OPEN_QUESTION warnings, not decided.",
            },
            euIossImport: {
              type: "boolean",
              description:
                "EU only. Whether the goods are imported under the Import One-Stop Shop (IOSS). It decides whether a line with a preferential rate pays the EU low-value duty instead, and whether VAT is reported as import VAT (importTax) or as IOSS sales VAT collected at checkout (salesVat) (see https://muchasbananas.com/customs/compliance/eu-2026-low-value-duty). If omitted where it matters, the quote assumes non-IOSS and adds an unknowns[] warning.",
            },
            gbSellerVatRegistered: {
              type: "boolean",
              description:
                "GB only. Whether the seller is registered for UK VAT. For a GB low-value consignment, UK VAT is due on the sale and reported as salesVat, not as importTax, and the seller must be registered to charge it. If this is false, the quote adds a blocking GB_SELLER_VAT_REGISTRATION_REQUIRED entry to unknowns[]; if omitted, a warning with the same code.",
            },
            buyerIdsProvided: {
              type: "object",
              additionalProperties: { type: "string" },
              description:
                "Buyer identifiers collected at checkout, keyed by the destination's checkoutBuyerIds field (for example vat_number). For a GB low-value consignment with buyerType B2B, a vat_number moves the VAT to the customer by reverse charge; the number is checked against the GB checkoutBuyerIds format only, not for registration. Without a number, or with one that does not match, the quote treats the sale as B2C and adds a GB_B2B_VAT_NUMBER_NOT_PROVIDED or GB_B2B_VAT_NUMBER_INVALID warning.",
            },
            items: {
              type: "array",
              minItems: 1,
              items: {
                type: "object",
                required: ["id", "quantity", "unitPrice"],
                properties: {
                  id: { type: "string" },
                  hs6: { type: "string", pattern: "^\\d{6}$" },
                  nationalCode: {
                    type: "string",
                    example: "9004.10.91.00",
                    description:
                      "The 10-digit code the line is declared under in the destination tariff (EU TARIC or CN code, UK commodity code or US statistical reporting number; dots and spaces are ignored). It takes precedence over hs6 and over the vertical's classification. A code the rule pack has not verified returns a blocking NATIONAL_CODE_NOT_LOADED entry and no duty.",
                  },
                  originCountry: { type: ["string", "null"] },
                  preferentialOriginProof: {
                    type: "boolean",
                    description: "Overrides the request's preferentialOriginProof for this line.",
                  },
                  originProof: {
                    type: "string",
                    enum: [
                      "origin_declaration",
                      "movement_certificate",
                      "supplier_declaration",
                      "none",
                    ],
                    description:
                      "The proof of preferential origin the seller holds for this line; overrides the line's preferentialOriginProof and the request's originProof. One order can mix lines of different origins and proofs.",
                  },
                  quantity: { type: "integer", minimum: 1 },
                  unitPrice: { $ref: "#/components/schemas/Money" },
                  taxMode: { type: "string", enum: ["net", "gross"], default: "net" },
                  netWeightGrams: {
                    type: "number",
                    exclusiveMinimum: 0,
                    description: "Net mass of one unit, in grams.",
                  },
                  grossWeightGrams: {
                    type: "number",
                    exclusiveMinimum: 0,
                    description: "Gross mass of one unit with its packing, in grams.",
                  },
                  volumeLitres: {
                    type: "number",
                    exclusiveMinimum: 0,
                    description: "Volume of one unit, in litres.",
                  },
                  alcoholByVolumePct: { type: "number", minimum: 0, maximum: 100 },
                  supplementaryUnits: {
                    type: "number",
                    exclusiveMinimum: 0,
                    description:
                      "The line's quantity in the national code's supplementary unit when it is not a count of units (e.g. pairs).",
                  },
                  vertical: { type: "string", example: "eyewear" },
                  verticalAttrs: {
                    type: "object",
                    description:
                      "For vertical eyewear: category (sunglasses, rx_spectacles, reading_glasses, rx_lenses, plano_lenses, rx_inserts, goggle_set, frames_only), lensMaterial, lensTint, isPrescription, frameMaterial, lensOpticallyWorked, lensDesign (single_vision, multifocal) and insertHasLenses. Where the sources leave the code open between candidates, the line returns candidateCodes, a dutyRange and a CLASSIFICATION_UNCLEAR warning naming the rulings; pass the missing attribute or a nationalCode to settle it.",
                  },
                },
              },
            },
          },
        },
        RequirementsRequest: {
          type: "object",
          required: ["origin", "destination", "currency", "items"],
          properties: {
            asOf: { type: "string", format: "date" },
            origin: {
              type: "object",
              required: ["country"],
              properties: { country: { type: "string" } },
            },
            destination: {
              type: "object",
              required: ["country"],
              properties: { country: { type: "string" } },
            },
            incoterms: { type: "string", enum: ["DDP", "DAP"], default: "DDP" },
            buyerType: { type: "string", enum: ["B2C", "B2B"], default: "B2C" },
            currency: { type: "string" },
            buyerIdsProvided: { type: "object", additionalProperties: { type: "string" } },
            dapConsentConfirmed: { type: "boolean" },
            merchantCompliance: { type: "object" },
            items: { type: "array", minItems: 1, items: { type: "object" } },
          },
        },
      },
    },
  };
}
