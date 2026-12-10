import {
  type FtaRate,
  type TariffEntry,
  type TariffFile,
  TariffFileSchema,
} from "../../../../apps/api/src/customs/schemas.js";
import { fetchJson } from "../http.js";
import { DEFAULT_HS6_CODES, type IngestContext, type SourceIngestResult } from "../types.js";
import { parsePercentageRate } from "./eu-xi.js";

const USITC_BASE_URL = "https://hts.usitc.gov/reststop";
const USITC_CH99_EXPORT_URL =
  "https://hts.usitc.gov/reststop/exportList?from=9903.01&to=9903.02&format=JSON&styles=false";

export interface UsitcRow {
  htsno?: string;
  indent?: string | number;
  description?: string;
  general?: string;
  special?: string;
  other?: string;
}

interface UsitcSearchResponse {
  results?: UsitcRow[];
}

const US_SPECIAL_CODE_TO_ISO2: Record<string, { countries: string[]; program: string }> = {
  S: { countries: ["CA", "MX"], program: "USMCA" },
  "S+": { countries: ["CA", "MX"], program: "USMCA" },
  SG: { countries: ["SG"], program: "US-Singapore FTA" },
  KR: { countries: ["KR"], program: "KORUS FTA" },
  AU: { countries: ["AU"], program: "AUSFTA" },
  IL: { countries: ["IL"], program: "US-Israel FTA" },
  JP: { countries: ["JP"], program: "US-Japan Trade Agreement" },
};

export function parseUsitcSpecialRates(special: string | undefined): Record<string, FtaRate> {
  const ftaRates: Record<string, FtaRate> = {};
  if (!special) return ftaRates;

  // Match patterns like "Free (A,AU,BH,CL,CO,IL,KR,S,SG)" or "1.2% (SG)"
  const regex = /(Free|\d+(?:\.\d+)?%)\s*\(([^)]+)\)/gi;
  for (const match of special.matchAll(regex)) {
    const rate = parsePercentageRate(match[1]);
    const codesRaw = match[2];
    if (rate === null || !codesRaw) continue;

    for (const token of codesRaw.split(",")) {
      const code = token.trim().toUpperCase();
      const mapped = US_SPECIAL_CODE_TO_ISO2[code];
      if (!mapped) continue;

      for (const iso2 of mapped.countries) {
        const existing = ftaRates[iso2];
        if (!existing || rate < existing.ratePct) {
          ftaRates[iso2] = {
            ratePct: rate,
            program: mapped.program,
            proofRequired: "origin_certification",
          };
        }
      }
    }
  }

  return ftaRates;
}

/**
 * Resolves USITC HTS base MFN & Special FTA rates for a given HS6 from search rows.
 * Leaf rows with empty `general`/`special` inherit from their nearest ancestor row (lower `indent`).
 */
export function parseUsitcRowsForHs6(
  rows: UsitcRow[],
  hs6: string,
  sourceUrl: string,
  readDate: string,
): TariffEntry | null {
  const hs6Formatted = `${hs6.slice(0, 4)}.${hs6.slice(4, 6)}`;
  const inheritedStack: Array<{ indent: number; general: string; special: string }> = [];

  let matchedRow: {
    htsno: string;
    description: string;
    general: string;
    special: string;
  } | null = null;

  for (const row of rows) {
    const indent =
      typeof row.indent === "string" ? Number.parseInt(row.indent, 10) : (row.indent ?? 0);
    while (
      inheritedStack.length > 0 &&
      (inheritedStack[inheritedStack.length - 1]?.indent ?? -1) >= indent
    ) {
      inheritedStack.pop();
    }

    const parent = inheritedStack[inheritedStack.length - 1];
    const general = row.general?.trim() || parent?.general || "";
    const special = row.special?.trim() || parent?.special || "";

    inheritedStack.push({ indent, general, special });

    const htsno = (row.htsno ?? "").trim();
    const digits = htsno.replace(/\D/g, "");
    if (digits.startsWith(hs6) && general) {
      matchedRow = {
        htsno: htsno || `${hs6Formatted}.0000`,
        description: (row.description ?? `HS ${hs6}`).replace(/<[^>]+>/g, "").trim(),
        general,
        special,
      };
      // Prefer the first 8- or 10-digit rate-bearing line
      if (digits.length >= 8) {
        break;
      }
    }
  }

  if (!matchedRow) {
    return null;
  }

  const mfnRatePct = parsePercentageRate(matchedRow.general);
  if (mfnRatePct === null) {
    return null;
  }

  return {
    hs6,
    description: matchedRow.description,
    nationalCode: matchedRow.htsno,
    mfnRatePct,
    ftaRates: parseUsitcSpecialRates(matchedRow.special),
    sourceUrl,
    readDate,
    effectiveFrom: `${readDate.slice(0, 4)}-01-01`,
    effectiveTo: null,
  };
}

export async function ingestUsitcBase(ctx: IngestContext): Promise<SourceIngestResult<TariffFile>> {
  const hsCodes = ctx.hsCodes.length > 0 ? ctx.hsCodes : [...DEFAULT_HS6_CODES];
  const entries: Record<string, TariffEntry> = {};
  const warnings: string[] = [];

  for (const hs6 of hsCodes) {
    const url = `${USITC_BASE_URL}/search?keyword=${hs6}`;
    try {
      const payload = await fetchJson<UsitcSearchResponse | UsitcRow[]>(url, {
        fetchFn: ctx.fetchFn,
      });
      const rows = Array.isArray(payload) ? payload : (payload.results ?? []);
      const entry = parseUsitcRowsForHs6(rows, hs6, url, ctx.readDate);
      if (entry) {
        entries[hs6] = entry;
      } else {
        warnings.push(`USITC returned no parseable MFN rate for HS6 ${hs6}`);
      }
    } catch (err) {
      warnings.push(
        `USITC search failed for HS6 ${hs6}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const data = TariffFileSchema.parse({
    jurisdiction: "US",
    sourceUrl: USITC_BASE_URL,
    readDate: ctx.readDate,
    effectiveFrom: `${ctx.readDate.slice(0, 4)}-01-01`,
    effectiveTo: null,
    defaultCurrency: "USD",
    entries,
  });

  return {
    sourceId: "usitc",
    targetPath: "rules/tariffs/us.json",
    sourceUrl: USITC_BASE_URL,
    data,
    warnings,
  };
}

export interface UsCh99LiveHeading {
  htsno: string;
  description: string;
  general: string;
}

export interface UsCh99Snapshot {
  sourceUrl: string;
  readDate: string;
  headingCount: number;
  headings: UsCh99LiveHeading[];
}

export function parseUsitcCh99Export(rows: UsitcRow[], readDate: string): UsCh99Snapshot {
  const headings: UsCh99LiveHeading[] = [];
  for (const row of rows) {
    const htsno = (row.htsno ?? "").trim();
    if (!htsno.startsWith("9903.")) continue;
    headings.push({
      htsno,
      description: (row.description ?? "").replace(/<[^>]+>/g, "").trim(),
      general: (row.general ?? "").trim(),
    });
  }
  return {
    sourceUrl: USITC_CH99_EXPORT_URL,
    readDate,
    headingCount: headings.length,
    headings,
  };
}

export async function ingestUsitcCh99Snapshot(
  ctx: IngestContext,
): Promise<SourceIngestResult<UsCh99Snapshot>> {
  const rows = await fetchJson<UsitcRow[]>(USITC_CH99_EXPORT_URL, { fetchFn: ctx.fetchFn });
  const data = parseUsitcCh99Export(rows, ctx.readDate);
  const warnings: string[] = [];
  if (data.headingCount === 0) {
    warnings.push("USITC Chapter 99 export returned 0 headings for 9903.01-9903.02.");
  }
  return {
    sourceId: "usitc-ch99",
    targetPath: "rules/overlays/us-ch99-live-headings.json",
    sourceUrl: USITC_CH99_EXPORT_URL,
    data,
    warnings,
  };
}
