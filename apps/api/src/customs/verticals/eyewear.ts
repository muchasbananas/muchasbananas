import { z } from "zod";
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

    // --- US FDA Class 1 Ophthalmic Device & Drop Ball Rules ---
    if (destCountry === "US") {
      const productCodeKey = resolveFdaProductCode(attrs);
      const fdaRecord = fdaOverlay.productCodes[productCodeKey];

      if (fdaRecord) {
        carrierHints.push({
          code: "US_FDA_PRODUCT_CODE",
          label: "FDA Product Code (Class 1, 510(k)-exempt)",
          value: `${fdaRecord.productCode} (${fdaRecord.regulationNumber} — ${fdaRecord.deviceName})`,
          citation: fdaRecord.regulationNumber,
          sourceUrl: fdaOverlay.sourceUrl,
        });

        carrierHints.push({
          code: "US_FDA_INTENDED_USE",
          label: "FDA Intended Use Code",
          value: "081.001 (Standard Medical Device Import — Class 1 Exempt)",
          citation: fdaRecord.regulationNumber,
          sourceUrl: fdaOverlay.sourceUrl,
        });

        if (!shipment.merchantCompliance?.fdaEstablishmentRegistration) {
          blockers.push({
            code: "US_FDA_ESTABLISHMENT_REGISTRATION_MISSING",
            lineId: item.id,
            message: `US-bound eyewear (${fdaRecord.productCode}) requires an active FDA Establishment Registration / Device Listing number.`,
            remediation:
              "Register the foreign manufacturer/initial importer with FDA DRLM and pass merchantCompliance.fdaEstablishmentRegistration.",
            citation: "21 CFR Part 807",
            sourceUrl: fdaOverlay.sourceUrl,
          });
        }

        if (fdaRecord.dropBallRequired) {
          const isGlass = attrs.lensMaterial === "glass";
          const testingRule = isGlass
            ? "Individual lens testing required for glass lenses (21 CFR 801.410(c)(3))."
            : "Statistical batch testing permitted for plastic/polycarbonate/Trivex lenses (21 CFR 801.410(c)(3)).";

          requiredDocuments.push({
            code: "FDA_DROP_BALL_CERT",
            name: "FDA Drop Ball Impact Resistance Certificate (21 CFR 801.410)",
            required: true,
            reason: `${fdaRecord.deviceName} (${fdaRecord.productCode}) requires impact-resistance certification. ${testingRule}`,
            citation: fdaOverlay.dropBallRegulation.citation,
            sourceUrl: fdaOverlay.dropBallRegulation.sourceUrl,
          });

          if (!shipment.merchantCompliance?.dropBallLotEvidenceId) {
            blockers.push({
              code: "US_FDA_DROP_BALL_EVIDENCE_MISSING",
              lineId: item.id,
              message: `Missing Drop Ball impact-resistance lot evidence for US-bound eyewear line ${item.id} (${fdaRecord.productCode}).`,
              remediation:
                "Attach a Drop Ball test certificate / lot evidence ID via merchantCompliance.dropBallLotEvidenceId before shipping to the US.",
              citation: fdaOverlay.dropBallRegulation.citation,
              sourceUrl: fdaOverlay.dropBallRegulation.sourceUrl,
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
