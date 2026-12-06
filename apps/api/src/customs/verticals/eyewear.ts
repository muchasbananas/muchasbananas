import { z } from "zod";
import { guideClaimLinks, guidePageUrl } from "../evidence-pack.js";
import type { Blocker, CarrierHint, QuoteItemInput, RequiredDocument } from "../schemas.js";
import { warn } from "../warnings.js";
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
    "plano_lenses",
    "rx_inserts",
    "goggle_set",
    "frames_only",
    "reading_glasses",
  ]),
  lensTint: z.enum(["tinted", "clear", "photochromic", "none"]).optional(),
  lensMaterial: z.enum(["plastic", "polycarbonate", "trivex", "glass", "none"]).optional(),
  isPrescription: z.boolean().optional(),
  frameMaterial: z.enum(["plastic", "metal", "other"]).optional(),
  /** Sunglasses and plano lenses: whether the lenses are optically worked (ground or polished). */
  lensOpticallyWorked: z.boolean().optional(),
  /** Prescription lenses: single vision (single focal) or multifocal. */
  lensDesign: z.enum(["single_vision", "multifocal"]).optional(),
  /** Prescription inserts: sold with the prescription lenses fitted, or without lenses. */
  insertHasLenses: z.boolean().optional(),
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
    case "plano_lenses":
      return "HQY";
    case "sunglasses":
      return attrs.isPrescription ? "HQG" : "HQY";
    case "goggle_set":
      return attrs.isPrescription ? "HQG" : "HQY";
  }
}

type Jur = "EU" | "GB" | "US";
type Codes = Record<Jur, string[]>;

const isGlass = (a: EyewearAttrs) => a.lensMaterial === "glass";
/** EU/UK 9004 90: lenses of plastics (10) or other (90). */
const cn9004_90 = (a: EyewearAttrs) => (isGlass(a) ? "9004909000" : "9004901000");
/** EU/UK frames: 9003 11 (plastics), 9003 19 00 40 (base metal), 9003 19 00 90 (other). */
const cnFrame = (a: EyewearAttrs) =>
  a.frameMaterial === "metal"
    ? "9003190040"
    : a.frameMaterial === "other"
      ? "9003190090"
      : "9003110000";
const usFrame = (a: EyewearAttrs) => (a.frameMaterial === "plastic" ? "9003110000" : "9003190000");
const both = (eu: string[], us: string[]): Codes => ({ EU: eu, GB: eu, US: us });

/**
 * Candidate national codes per destination tariff. One code: the classification the sources
 * support. Several: the sources point to more than one code; the quote returns the duty range
 * across them and names the rulings (`unclear`). The codes and ruling references come from the
 * research in docs/research/eyewear-classification.md; they are not claim-level evidence.
 */
export function classifyEyewear(rawAttrs: unknown): VerticalClassification {
  const a = EyewearAttrsSchema.parse(rawAttrs);
  const unclear: Partial<Record<Jur, string>> = {};
  let codes: Codes;
  let description: string;

  switch (a.category) {
    case "sunglasses": {
      if (a.isPrescription) {
        description = "Prescription (corrective) sunglasses";
        codes = both(["9004101000", cn9004_90(a)], ["9004100000"]);
        unclear.EU = unclear.GB =
          "Tinted corrective spectacles have no CN subheading of their own. Expired BTIs went both ways (FR-BTI-2021-07233: 9004 10 10; DE1327/15-1: 9004 10 91), and a third reading is 9004 90 (corrective spectacles). No valid BTI or ATaR was found.";
        break;
      }
      description = "Sunglasses";
      const worked =
        a.lensOpticallyWorked === true
          ? ["9004101000"]
          : a.lensOpticallyWorked === false
            ? [isGlass(a) ? "9004109900" : "9004109100"]
            : ["9004101000", isGlass(a) ? "9004109900" : "9004109100"];
      codes = both(worked, ["9004100000"]);
      if (worked.length > 1) {
        unclear.EU = unclear.GB =
          "Whether the lenses are optically worked decides 9004 10 10 against 9004 10 91/99 (pass lensOpticallyWorked). BTI DEBTI44801/23-1 put tinted plastic sunglasses in 9004 10 91; ATaR 600010747 put optically worked polarised lenses in 9004 10 10.";
      }
      break;
    }
    case "rx_spectacles":
    case "reading_glasses":
      if (a.lensTint === "tinted") {
        return classifyEyewear({ ...a, category: "sunglasses", isPrescription: true });
      }
      description = "Corrective spectacles";
      codes = both([cn9004_90(a)], ["9004900090"]);
      break;
    case "goggle_set":
      description = "Goggles";
      codes = both([cn9004_90(a)], ["9004900090"]);
      break;
    case "frames_only":
      description = "Spectacle frames without lenses";
      codes = both([cnFrame(a)], [usFrame(a)]);
      break;
    case "rx_lenses": {
      description = "Unmounted corrective spectacle lenses";
      const design =
        a.lensDesign === "single_vision"
          ? ["41"]
          : a.lensDesign === "multifocal"
            ? ["49"]
            : ["41", "49"];
      const eu = design.map((d) => (isGlass(a) ? `900140${d}00` : `900150${d}90`));
      codes = both(eu, [isGlass(a) ? "9001400000" : "9001500000"]);
      if (eu.length > 1) {
        unclear.EU = unclear.GB =
          "Single focal (41) or multifocal (49) lenses take different codes at the same rate (pass lensDesign).";
      }
      if (!isGlass(a)) {
        const note =
          "TARIC suffix 40 (0 % end-use relief) covers uncut corrective lenses for further processing; finished retail lenses take suffix 90. The only ruling on a finished lens is the expired FR-RTC-2016-000704 (9001 50 41 90).";
        unclear.EU = unclear.EU ? `${unclear.EU} ${note}` : note;
      }
      break;
    }
    case "plano_lenses": {
      description = "Unmounted lenses not for the correction of vision";
      if (isGlass(a) && a.lensOpticallyWorked !== true) {
        // Glass not optically worked is excluded from heading 9001 (heading 7015, not loaded).
        return { hs6: "701590", codes: { EU: [], GB: [], US: [] }, description };
      }
      if (isGlass(a)) {
        codes = both(["9001402000"], ["9001400000"]);
        break;
      }
      codes = { EU: ["9001502000", "9004901000"], GB: ["9001502000"], US: ["9001500000"] };
      unclear.EU =
        "Valid BTIs DEBTI56073/24-1 and FR-BTI-2024-05275/-05276 classify non-corrective plastic lenses in 9001 50 20; valid BTI DEBTI20811/25-1 classifies replacement lenses for protective goggles in 9004 90 10 as parts.";
      break;
    }
    case "rx_inserts": {
      description = "Prescription insert for goggles or sunglasses";
      const withLenses = [cn9004_90(a), cnFrame(a)];
      const withoutLenses = [cnFrame(a), "9003900090"];
      const usWith = [
        "9004900090",
        "9003900000",
        ...(a.lensTint === "tinted" ? ["9004100000"] : []),
      ];
      const usWithout = [usFrame(a), "9003900000"];
      const eu =
        a.insertHasLenses === true
          ? withLenses
          : a.insertHasLenses === false
            ? withoutLenses
            : [...new Set([...withLenses, ...withoutLenses])];
      const us =
        a.insertHasLenses === true
          ? usWith
          : a.insertHasLenses === false
            ? usWithout
            : [...new Set([...usWith, ...usWithout])];
      codes = both(eu, us);
      const rulings =
        "No ruling classifies a prescription insert as such. With lenses: BTI DEBTI30815/24-1 (9004 90 10), ATaR 600011070 (heading 9004) and NY N334394 (9004.90.0090) treat mounted corrective lens pairs as spectacles; the alternative is a frame or part of heading 9003 (GIR 3(b)); tinted inserts may follow NY N342166 to 9004.10. Without lenses: BTIs CZBTI51/152118/2024 and CZBTI51/152117/2024 (9003 11 00, frame); expired DE7621/14-1 (9003 90) and DE7622/14-1 (9003 19); NY K83940 (9003.19) against NY N294388 and N257049 (9003.90).";
      unclear.EU = unclear.GB = unclear.US = rulings;
      break;
    }
  }
  const first = codes.EU[0] ?? codes.US[0] ?? "";
  return { hs6: first.slice(0, 6), codes, unclear, description };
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
    // VAT rates for eyewear are goods-rate rules (rules/goods-rates), evaluated per line by the quote.
    return null;
  },

  compliance(shipment: ShipmentContext, item: QuoteItemInput): VerticalComplianceResult {
    const carrierHints: CarrierHint[] = [];
    const requiredDocuments: RequiredDocument[] = [];
    const blockers: Blocker[] = [];

    const parsed = EyewearAttrsSchema.safeParse(item.verticalAttrs);
    if (!parsed.success) {
      blockers.push({ ...warn("EYEWEAR_INVALID_ATTRS"), lineId: item.id });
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
            ...warn("US_FDA_ESTABLISHMENT_REGISTRATION_MISSING", {
              iso2: destCountry,
              productCode: fdaRecord.productCode,
            }),
            lineId: item.id,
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
              ...warn("US_FDA_DROP_BALL_EVIDENCE_MISSING", {
                iso2: destCountry,
                line: item.id,
                productCode: fdaRecord.productCode,
              }),
              lineId: item.id,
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
          ...warn("EU_MDR_DOC_MISSING", { line: item.id }),
          lineId: item.id,
          citation: EU_MDR_CITATION,
          sourceUrl: EU_MDR_SOURCE_URL,
        });
      }

      if (!shipment.merchantCompliance?.euAuthorisedRep) {
        blockers.push({
          ...warn("EU_MDR_AUTHORISED_REP_MISSING"),
          lineId: item.id,
          citation: "EU MDR Art. 11",
          sourceUrl: EU_MDR_SOURCE_URL,
        });
      }

      if (!shipment.merchantCompliance?.euImporterName) {
        blockers.push({
          ...warn("EU_MDR_IMPORTER_MISSING"),
          lineId: item.id,
          citation: "EU MDR Art. 13",
          sourceUrl: EU_MDR_SOURCE_URL,
        });
      }
    }

    return { carrierHints, requiredDocuments, blockers };
  },
};
