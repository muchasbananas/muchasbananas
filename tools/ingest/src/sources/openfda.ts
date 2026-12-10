import {
  type FdaEyewearOverlay,
  FdaEyewearOverlaySchema,
  type FdaProductCode,
} from "../../../../apps/api/src/customs/schemas.js";
import { fetchJson } from "../http.js";
import type { IngestContext, SourceIngestResult } from "../types.js";

const OPENFDA_URL =
  "https://api.fda.gov/device/classification.json?search=regulation_number:(886.5840+OR+886.5842+OR+886.5844+OR+886.5850)&limit=100";

export interface OpenFdaDeviceResult {
  product_code?: string;
  device_name?: string;
  regulation_number?: string;
  device_class?: string;
  gmp_exempt_flag?: string;
  submission_type_id?: string;
}

interface OpenFdaResponse {
  results?: OpenFdaDeviceResult[];
}

const VERIFIED_CLASS1_EYEWEAR_CODES: Record<
  string,
  { dropBallRequired: boolean; appliesTo: string[] }
> = {
  HQG: { dropBallRequired: true, appliesTo: ["rx_spectacles", "rx_lenses", "rx_inserts"] },
  HQZ: { dropBallRequired: false, appliesTo: ["frames_only"] },
  HQY: { dropBallRequired: true, appliesTo: ["sunglasses_non_rx", "photochromic_non_rx"] },
  HOI: { dropBallRequired: true, appliesTo: ["reading_glasses"] },
};

const FORBIDDEN_CLASS2_CODES = new Set(["HQJ", "HQA"]);

export function parseOpenFdaEyewear(
  results: OpenFdaDeviceResult[],
  readDate: string,
): { overlay: FdaEyewearOverlay; warnings: string[] } {
  const productCodes: Record<string, FdaProductCode> = {};
  const warnings: string[] = [];

  for (const row of results) {
    const code = row.product_code?.trim().toUpperCase();
    if (!code) continue;

    if (FORBIDDEN_CLASS2_CODES.has(code)) {
      warnings.push(`Ignored forbidden Class 2 surgical product code ${code}.`);
      continue;
    }

    const meta = VERIFIED_CLASS1_EYEWEAR_CODES[code];
    if (!meta) continue;

    const deviceClass = row.device_class?.trim() ?? "";
    if (deviceClass !== "1") {
      warnings.push(`Unexpected FDA device_class "${deviceClass}" for ${code}; expected "1".`);
      continue;
    }

    const regNum = row.regulation_number?.trim() ?? "";
    productCodes[code] = {
      productCode: code,
      deviceName: row.device_name?.trim() || code,
      regulationNumber: regNum.startsWith("21 CFR") ? regNum : `21 CFR ${regNum}`,
      deviceClass,
      // submission_type_id "4" in openFDA indicates 510(k)-exempt Class 1 device
      exempt510k: row.submission_type_id === "4" || deviceClass === "1",
      dropBallRequired: meta.dropBallRequired,
      appliesTo: meta.appliesTo,
    };
  }

  for (const expectedCode of Object.keys(VERIFIED_CLASS1_EYEWEAR_CODES)) {
    if (!productCodes[expectedCode]) {
      warnings.push(`Expected openFDA product code ${expectedCode} was not found in API response.`);
    }
  }

  const overlay = FdaEyewearOverlaySchema.parse({
    sourceUrl: OPENFDA_URL,
    readDate,
    effectiveFrom: "2024-01-01",
    effectiveTo: null,
    dropBallRegulation: {
      citation: "21 CFR 801.410",
      sourceUrl:
        "https://www.ecfr.gov/current/title-21/chapter-I/subchapter-H/part-801/subpart-H/section-801.410",
      summary:
        "Eyeglasses and sunglasses must be fitted with impact-resistant lenses unless a physician or optometrist directs otherwise in writing. Each finished glass lens for prescription use is tested individually, apart from raised multifocal and certain special lenses; other lenses, including laminated glass lenses, are tested by a statistically significant sample of each production batch. Evidence: https://muchasbananas.com/customs/compliance/us-fda-eyewear#impact-resistance",
    },
    productCodes,
  });

  return { overlay, warnings };
}

export async function ingestOpenFdaEyewear(
  ctx: IngestContext,
): Promise<SourceIngestResult<FdaEyewearOverlay>> {
  const payload = await fetchJson<OpenFdaResponse>(OPENFDA_URL, { fetchFn: ctx.fetchFn });
  const { overlay, warnings } = parseOpenFdaEyewear(payload.results ?? [], ctx.readDate);
  return {
    sourceId: "openfda",
    targetPath: "rules/overlays/fda-eyewear.json",
    sourceUrl: OPENFDA_URL,
    data: overlay,
    warnings,
  };
}
