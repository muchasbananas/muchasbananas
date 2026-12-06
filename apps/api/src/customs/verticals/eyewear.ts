import { z } from "zod";
import { guideClaimLinks, guidePageUrl } from "../evidence-pack.js";
import type { Blocker, CarrierHint, QuoteItemInput, RequiredDocument } from "../schemas.js";
import type {
  DestinationContext,
  ReducedVatRule,
  ShipmentContext,
  VerticalClassification,
  VerticalComplianceResult,
  VerticalPack,
} from "./types.js";

export const EyewearAttrsSchema = z.object({
  category: z.enum([
    "sunglasses",
    "rx_spectacles",
    "rx_lenses",
    "rx_inserts",
    "goggle_set",
    "frames_only",
    "reading_glasses",
  ]),
  lensTint: z.enum(["tinted", "clear", "photochromic", "none"]).optional(),
  lensMaterial: z.enum(["plastic", "polycarbonate", "trivex", "glass", "none"]).optional(),
  isPrescription: z.boolean().optional(),
  frameMaterial: z.enum(["plastic", "metal", "other"]).optional(),
});

export type EyewearAttrs = z.infer<typeof EyewearAttrsSchema>;

const EU_MDR_CITATION = "EU MDR (EU) 2017/745 & MDCG 2025-8";
const EU_MDR_SOURCE_URL =
  "https://health.ec.europa.eu/medical-devices-sector/new-regulations/guidance-mdcg-endorsed-documents-and-other-guidance_en";

export function resolveFdaProductCode(attrs: EyewearAttrs): "HQG" | "HQZ" | "HQY" | "HOI" {
  switch (attrs.category) {
    case "frames_only":
      return "HQZ";
    case "reading_glasses":
      return "HOI";
    case "rx_spectacles":
    case "rx_lenses":
    case "rx_inserts":
      return "HQG";
    case "sunglasses":
      return attrs.isPrescription ? "HQG" : "HQY";
    case "goggle_set":
      return attrs.isPrescription ? "HQG" : "HQY";
  }
}

export function classifyEyewear(rawAttrs: unknown): VerticalClassification {
  const attrs = EyewearAttrsSchema.parse(rawAttrs);

  switch (attrs.category) {
    case "sunglasses":
      // Tinted sunglasses map to 9004.10; clear/photochromic non-tinted fall under 9004.90
      if (attrs.lensTint === "clear" || attrs.lensTint === "photochromic") {
        return {
          hs6: "900490",
          nationalHint: { EU: "9004901000", GB: "9004901000", US: "9004.90.0000" },
          description: "Photochromic or clear eyewear",
        };
      }
      return {
        hs6: "900410",
        nationalHint: { EU: "9004109100", GB: "9004109100", US: "9004.10.0000" },
        description: "Sunglasses",
      };

    case "rx_spectacles":
    case "rx_inserts":
    case "goggle_set":
    case "reading_glasses":
      return {
        hs6: "900490",
        nationalHint: { EU: "9004901000", GB: "9004901000", US: "9004.90.0000" },
        description: "Corrective or protective spectacles / eyewear",
      };

    case "rx_lenses":
      return {
        hs6: "900150",
        nationalHint: { EU: "9001504100", GB: "9001504100", US: "9001.50.0000" },
        description: "Unmounted prescription spectacle lenses (non-glass)",
      };

    case "frames_only":
      return {
        hs6: "900311",
        nationalHint: { EU: "9003110000", GB: "9003110000", US: "9003.11.0000" },
        description: "Spectacle frames of plastics",
      };
  }
}

const FDA_GUIDE = "us-fda-eyewear";

/**
 * Categories the guide proves are eyeglasses or sunglasses under 21 CFR 801.410(c)(1). Reading
 * glasses are left out: the guide cites no classification of them (21 CFR 886.5840).
 */
const FITTED_EYEWEAR = new Set<EyewearAttrs["category"]>(["rx_spectacles", "sunglasses"]);

export function isPrescriptionEyewear(attrs: EyewearAttrs): boolean {
  return (
    attrs.isPrescription === true ||
    attrs.category === "rx_spectacles" ||
    attrs.category === "rx_lenses" ||
    attrs.category === "rx_inserts"
  );
}

/**
 * Guide claims that prove a category's product code, or null where the guide leaves the mapping
 * open: frames sold alone (the frame's purpose is not in the attributes), complete prescription
 * eyeglasses (a frame and lenses, two codes), inserts, goggles, reading glasses, and clear
 * non-prescription lenses.
 */
export function productCodeClaims(attrs: EyewearAttrs, code: string): string[] | null {
  if (attrs.category === "rx_lenses" && code === "HQG") {
    return ["cls.rxlens.code", "cls.map.rxlenses", "cls.rxlens.class", "cls.rxlens.510k"];
  }
  const sunLens = attrs.lensTint === "tinted" || attrs.lensTint === "photochromic";
  if (attrs.category === "sunglasses" && !attrs.isPrescription && sunLens && code === "HQY") {
    return ["cls.sun.code", "cls.map.sunglasses", "cls.sun.class", "cls.sun.510k"];
  }
  return null;
}

/** Links an output to guide claims, or labels it unverified and keeps its legacy source. */
function proofOf(
  claimIds: string[] | null,
  legacySourceUrl: string,
): Pick<CarrierHint, "sourceUrl" | "claims" | "verification"> {
  if (!claimIds) return { sourceUrl: legacySourceUrl, verification: "unverified" };
  const claims = guideClaimLinks(FDA_GUIDE, claimIds);
  return { sourceUrl: claims[0]?.url, claims };
}

/** How 21 CFR 801.410(c)(3) has the lenses tested, as far as the attributes tell. */
function lensTesting(attrs: EyewearAttrs): { rule: string; claims: string[] } {
  const glassRule =
    "each finished glass lens for prescription use individually, apart from raised multifocal and certain special lenses, and laminated glass lenses by sampling";
  const batchRule = "a statistically significant sample of lenses from each production batch";
  if (!isPrescriptionEyewear(attrs)) return { rule: batchRule, claims: ["imp.batch"] };
  if (attrs.lensMaterial === "glass") {
    return { rule: glassRule, claims: ["imp.glass", "imp.special", "imp.batch"] };
  }
  if (attrs.lensMaterial === undefined) {
    return {
      rule: `for glass lenses, ${glassRule}; for other lenses, ${batchRule}`,
      claims: ["imp.glass", "imp.special", "imp.batch"],
    };
  }
  return { rule: batchRule, claims: ["imp.batch"] };
}

function isMedicalDeviceEyewear(attrs: EyewearAttrs): boolean {
  return (
    attrs.category === "rx_spectacles" ||
    attrs.category === "rx_lenses" ||
    attrs.category === "rx_inserts" ||
    attrs.category === "reading_glasses" ||
    attrs.isPrescription === true
  );
}

export const eyewearVerticalPack: VerticalPack<EyewearAttrs> = {
  id: "eyewear",

  classify(attrs: EyewearAttrs): VerticalClassification {
    return classifyEyewear(attrs);
  },

  taxOverride(_item: QuoteItemInput, _dest: DestinationContext): ReducedVatRule | null {
    // Standard VAT rates apply unless a jurisdiction-specific verified reduced rate is explicitly modeled.
    return null;
  },

  compliance(shipment: ShipmentContext, item: QuoteItemInput): VerticalComplianceResult {
    const carrierHints: CarrierHint[] = [];
    const requiredDocuments: RequiredDocument[] = [];
    const blockers: Blocker[] = [];

    const parsed = EyewearAttrsSchema.safeParse(item.verticalAttrs);
    if (!parsed.success) {
      blockers.push({
        code: "EYEWEAR_INVALID_ATTRS",
        lineId: item.id,
        message: "Eyewear vertical attributes are missing or invalid.",
        remediation:
          "Provide verticalAttrs.category (sunglasses, rx_spectacles, rx_lenses, rx_inserts, goggle_set, frames_only, or reading_glasses).",
      });
      return { carrierHints, requiredDocuments, blockers };
    }

    const attrs = parsed.data;
    const fdaOverlay = shipment.rulePack.fdaEyewear;
    const destCountry = shipment.destination.country.toUpperCase();
    const isEuDest = shipment.destination.tariffJurisdiction === "EU";

    // --- US FDA rules, linked to the evidenced guide where it proves them ---
    if (destCountry === "US") {
      const productCodeKey = resolveFdaProductCode(attrs);
      const fdaRecord = fdaOverlay.productCodes[productCodeKey];

      if (fdaRecord) {
        carrierHints.push({
          code: "US_FDA_PRODUCT_CODE",
          label: "FDA Product Code (Class 1, 510(k)-exempt)",
          value: `${fdaRecord.productCode} (${fdaRecord.regulationNumber} — ${fdaRecord.deviceName})`,
          citation: fdaRecord.regulationNumber,
          ...proofOf(productCodeClaims(attrs, productCodeKey), fdaOverlay.sourceUrl),
        });

        // No evidenced source states this code; kept until the guide proves or drops it.
        carrierHints.push({
          code: "US_FDA_INTENDED_USE",
          label: "FDA Intended Use Code",
          value: "081.001 (Standard Medical Device Import — Class 1 Exempt)",
          citation: fdaRecord.regulationNumber,
          sourceUrl: fdaOverlay.sourceUrl,
          verification: "unverified",
        });

        // Who must register when a seller outside the US ships to consumers is an open question
        // in the guide, so this blocker is not proven for every seller.
        if (!shipment.merchantCompliance?.fdaEstablishmentRegistration) {
          blockers.push({
            code: "US_FDA_ESTABLISHMENT_REGISTRATION_MISSING",
            lineId: item.id,
            message: `US-bound eyewear (${fdaRecord.productCode}) requires an active FDA Establishment Registration / Device Listing number. Unverified: the guide's registration section lists what the sources leave open for a seller outside the United States.`,
            remediation:
              "Register the foreign manufacturer/initial importer with FDA DRLM and pass merchantCompliance.fdaEstablishmentRegistration.",
            citation: "21 CFR Part 807",
            sourceUrl: `${guidePageUrl(FDA_GUIDE)}#registration`,
            verification: "unverified",
          });
        }

        if (fdaRecord.dropBallRequired) {
          const testing = lensTesting(attrs);
          const fitted = FITTED_EYEWEAR.has(attrs.category);
          requiredDocuments.push({
            code: "FDA_DROP_BALL_CERT",
            name: "Impact-resistance test results for the lenses (21 CFR 801.410)",
            required: true,
            reason:
              `Eyeglasses and sunglasses must be fitted with impact-resistant lenses, and the lenses must be tested: ${testing.rule}. ` +
              "An importer for resale counts as the lens manufacturer and must make the test results available to FDA on request. " +
              "The ACE filer must send an Affirmation of Compliance for impact-resistant lenses. " +
              "FDA guidance says a certificate should accompany each lot.",
            citation: fdaOverlay.dropBallRegulation.citation,
            // Proven only for complete eyeglasses and sunglasses; the guide leaves loose lenses,
            // inserts and reading glasses open.
            ...proofOf(
              fitted
                ? ["imp.rule", ...testing.claims, "imp.importer", "ent.irc", "imp.certificate"]
                : null,
              fdaOverlay.dropBallRegulation.sourceUrl,
            ),
          });

          // Asking for lot evidence before shipping is our check, not a legal requirement.
          if (!shipment.merchantCompliance?.dropBallLotEvidenceId) {
            blockers.push({
              code: "US_FDA_DROP_BALL_EVIDENCE_MISSING",
              lineId: item.id,
              message: `Missing Drop Ball impact-resistance lot evidence for US-bound eyewear line ${item.id} (${fdaRecord.productCode}).`,
              remediation:
                "Attach a Drop Ball test certificate / lot evidence ID via merchantCompliance.dropBallLotEvidenceId before shipping to the US.",
              citation: fdaOverlay.dropBallRegulation.citation,
              sourceUrl: fdaOverlay.dropBallRegulation.sourceUrl,
              verification: "unverified",
            });
          }
        }
      }
    }

    // --- EU MDR Class I Rules (MDCG 2025-8) ---
    if (isEuDest && isMedicalDeviceEyewear(attrs)) {
      requiredDocuments.push({
        code: "EU_MDR_DECLARATION_OF_CONFORMITY",
        name: "EU MDR Class I Declaration of Conformity (CE Marking)",
        required: true,
        reason:
          "Under MDCG 2025-8, individual Rx alone does NOT establish Annex XIII custom-made status; standard Rx spectacles and lenses are ordinary Class I medical devices requiring a CE Declaration of Conformity.",
        citation: EU_MDR_CITATION,
        sourceUrl: EU_MDR_SOURCE_URL,
      });

      carrierHints.push({
        code: "EU_MDR_CLASS_I",
        label: "EU MDR Medical Device Classification",
        value: "Class I Medical Device (CE marked; Art. 11 EU Authorised Rep & Art. 13 Importer)",
        citation: EU_MDR_CITATION,
        sourceUrl: EU_MDR_SOURCE_URL,
      });

      if (!shipment.merchantCompliance?.euDeclarationOfConformityId) {
        blockers.push({
          code: "EU_MDR_DOC_MISSING",
          lineId: item.id,
          message: `EU-bound Rx eyewear line ${item.id} requires a Class I EU Declaration of Conformity (MDCG 2025-8).`,
          remediation:
            "Provide merchantCompliance.euDeclarationOfConformityId confirming CE Class I conformity.",
          citation: EU_MDR_CITATION,
          sourceUrl: EU_MDR_SOURCE_URL,
        });
      }

      if (!shipment.merchantCompliance?.euAuthorisedRep) {
        blockers.push({
          code: "EU_MDR_AUTHORISED_REP_MISSING",
          lineId: item.id,
          message: `Non-EU manufacturer shipping Class I Rx eyewear to the EU requires an EU Authorised Representative (MDR Art. 11).`,
          remediation:
            "Appoint an EU Authorised Representative (EC REP) and pass merchantCompliance.euAuthorisedRep.",
          citation: "EU MDR Art. 11",
          sourceUrl: EU_MDR_SOURCE_URL,
        });
      }

      if (!shipment.merchantCompliance?.euImporterName) {
        blockers.push({
          code: "EU_MDR_IMPORTER_MISSING",
          lineId: item.id,
          message: `EU-bound Class I Rx eyewear requires a designated EU Importer on packaging/documentation (MDR Art. 13).`,
          remediation: "Designate an EU Importer and pass merchantCompliance.euImporterName.",
          citation: "EU MDR Art. 13",
          sourceUrl: EU_MDR_SOURCE_URL,
        });
      }
    }

    return { carrierHints, requiredDocuments, blockers };
  },
};
