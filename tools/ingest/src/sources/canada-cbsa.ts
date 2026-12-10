import * as XLSX from "xlsx";
import {
  type FtaRate,
  type TariffEntry,
  type TariffFile,
  TariffFileSchema,
} from "../../../../apps/api/src/customs/schemas.js";
import { fetchArrayBuffer } from "../http.js";
import { DEFAULT_HS6_CODES, type IngestContext, type SourceIngestResult } from "../types.js";
import { parsePercentageRate } from "./eu-xi.js";

const CANADA_CBSA_XLSX_URL =
  "https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/2026/01-99/01-99-2026-3-eng.xlsx";

const CBSA_PREF_MAP: Record<string, { countries: string[]; program: string; proof: string }> = {
  UST: { countries: ["US"], program: "CUSMA", proof: "origin_certification" },
  MXT: { countries: ["MX"], program: "CUSMA", proof: "origin_certification" },
  MT: { countries: ["MX"], program: "CUSMA", proof: "origin_certification" },
  CEUT: {
    countries: ["DE", "FR", "IT", "NL", "ES"],
    program: "CETA",
    proof: "origin_declaration",
  },
  UKT: { countries: ["GB"], program: "Canada-UK TCA", proof: "origin_declaration" },
  SLT: { countries: ["CH"], program: "Canada-EFTA FTA", proof: "origin_declaration" },
  NT: { countries: ["NO"], program: "Canada-EFTA FTA", proof: "origin_declaration" },
  KRT: { countries: ["KR"], program: "CKFTA", proof: "origin_declaration" },
  CIAT: { countries: ["IL"], program: "CIFTA", proof: "origin_declaration" },
  CPTPT: { countries: ["JP", "SG", "AU", "NZ"], program: "CPTPP", proof: "origin_declaration" },
};

function mergePrefRate(ftaRates: Record<string, FtaRate>, code: string, rate: number): void {
  const mapped = CBSA_PREF_MAP[code];
  if (!mapped) return;

  for (const iso2 of mapped.countries) {
    const existing = ftaRates[iso2];
    if (!existing || rate < existing.ratePct) {
      ftaRates[iso2] = {
        ratePct: rate,
        program: mapped.program,
        proofRequired: mapped.proof,
      };
    }
  }
}

export function parseCbsaPreferentialCell(text: string): Record<string, FtaRate> {
  const ftaRates: Record<string, FtaRate> = {};
  if (!text) return ftaRates;

  // Combined cell format: "UST: Free, CEUT: Free, SLT: Free, UKT: 2.5%"
  const regex = /\b([A-Z]{2,6})\s*:\s*(Free|\d+(?:\.\d+)?%)/gi;
  for (const match of text.matchAll(regex)) {
    const code = match[1]?.toUpperCase();
    const rate = parsePercentageRate(match[2]);
    if (!code || rate === null) continue;
    mergePrefRate(ftaRates, code, rate);
  }

  return ftaRates;
}

/**
 * Parses a Canada CBSA official `.xlsx` tariff workbook buffer and extracts TariffEntries
 * for the requested HS6 codes. Supports both the live CBSA flat columnar format
 * (`TARIFF`, `DESC1`, `MFN`, `UST`, `SLT`, `CEUT`, `UKT`, ...) and combined preferential columns.
 */
export function parseCanadaCbsaWorkbook(
  buffer: ArrayBuffer,
  targetHs6Set: Set<string>,
  readDate: string,
  sourceUrl: string = CANADA_CBSA_XLSX_URL,
): Record<string, TariffEntry> {
  const workbook = XLSX.read(new Uint8Array(buffer), { type: "array" });
  const entries: Record<string, TariffEntry> = {};

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });

    let colTariff = -1;
    let colDesc = -1;
    let colMfn = -1;
    let colPrefCombined = -1;
    const prefColIndexes: Array<{ code: string; idx: number }> = [];

    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const cells = row.map((c) => String(c ?? "").trim());

      // Detect header row dynamically
      if (colTariff === -1) {
        const upper = cells.map((c) => c.toUpperCase());
        const tIdx = upper.findIndex((c) => c === "TARIFF" || c.includes("TARIFF ITEM"));
        const mIdx = upper.findIndex((c) => c === "MFN" || c.includes("MFN"));
        if (tIdx !== -1 && mIdx !== -1) {
          colTariff = tIdx;
          colMfn = mIdx;
          colDesc = upper.findIndex((c) => c === "DESC1" || c.includes("DESCRIPTION"));
          colPrefCombined = upper.findIndex((c) => c.includes("PREFERENTIAL"));
          for (let i = 0; i < upper.length; i++) {
            const colName = upper[i];
            if (colName && colName in CBSA_PREF_MAP) {
              prefColIndexes.push({ code: colName, idx: i });
            }
          }
        }
        continue;
      }

      const rawCode = cells[colTariff] ?? "";
      const digits = rawCode.replace(/\D/g, "");
      if (digits.length < 6) continue;

      const hs6 = digits.slice(0, 6);
      if (!targetHs6Set.has(hs6) || entries[hs6]) continue;

      const mfnCell = cells[colMfn] ?? "";
      const mfnRatePct = parsePercentageRate(mfnCell);
      if (mfnRatePct === null) continue;

      const description = (colDesc !== -1 ? cells[colDesc] : "") || `HS ${hs6}`;
      const ftaRates: Record<string, FtaRate> =
        colPrefCombined !== -1 ? parseCbsaPreferentialCell(cells[colPrefCombined] ?? "") : {};

      for (const { code, idx } of prefColIndexes) {
        const rate = parsePercentageRate(cells[idx]);
        if (rate !== null) {
          mergePrefRate(ftaRates, code, rate);
        }
      }

      entries[hs6] = {
        hs6,
        description,
        nationalCode: rawCode,
        mfnRatePct,
        ftaRates,
        sourceUrl,
        readDate,
        effectiveFrom: `${readDate.slice(0, 4)}-01-01`,
        effectiveTo: null,
      };
    }
  }

  return entries;
}

export async function ingestCanadaCbsa(
  ctx: IngestContext,
): Promise<SourceIngestResult<TariffFile>> {
  const hsCodes = ctx.hsCodes.length > 0 ? ctx.hsCodes : [...DEFAULT_HS6_CODES];
  const targetSet = new Set(hsCodes);
  const warnings: string[] = [];

  const buffer = await fetchArrayBuffer(CANADA_CBSA_XLSX_URL, {
    fetchFn: ctx.fetchFn,
    timeoutMs: 45_000,
  });
  const entries = parseCanadaCbsaWorkbook(buffer, targetSet, ctx.readDate, CANADA_CBSA_XLSX_URL);

  for (const hs6 of hsCodes) {
    if (!entries[hs6]) {
      warnings.push(`Canada CBSA XLSX did not yield a parseable rate for HS6 ${hs6}`);
    }
  }

  const data = TariffFileSchema.parse({
    jurisdiction: "CA",
    sourceUrl: CANADA_CBSA_XLSX_URL,
    readDate: ctx.readDate,
    effectiveFrom: `${ctx.readDate.slice(0, 4)}-01-01`,
    effectiveTo: null,
    defaultCurrency: "CAD",
    entries,
  });

  return {
    sourceId: "canada-cbsa",
    targetPath: "rules/tariffs/ca.json",
    sourceUrl: CANADA_CBSA_XLSX_URL,
    data,
    warnings,
  };
}
