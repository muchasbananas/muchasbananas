import {
  type FtaRate,
  type TariffEntry,
  type TariffFile,
  TariffFileSchema,
} from "../../../../apps/api/src/customs/schemas.js";
import { fetchText } from "../http.js";
import { DEFAULT_HS6_CODES, type IngestContext, type SourceIngestResult } from "../types.js";
import { parsePercentageRate } from "./eu-xi.js";

const JAPAN_TARIFF_BASE_URL = "https://www.customs.go.jp/english/tariff/2026_12_03";

function stripHtml(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const JP_EPA_PATTERNS: Array<{ regex: RegExp; countries: string[]; program: string }> = [
  { regex: /Switzerland/i, countries: ["CH"], program: "Japan-Switzerland EPA" },
  { regex: /EU/i, countries: ["DE", "FR", "IT", "NL", "ES"], program: "Japan-EU EPA" },
  { regex: /UK|United Kingdom/i, countries: ["GB"], program: "Japan-UK CEPA" },
  { regex: /Singapore/i, countries: ["SG"], program: "Japan-Singapore EPA" },
];

/**
 * Parses a Japan Customs chapter HTML page (`e_{ch2}.htm`) and extracts TariffEntries
 * for any requested `hsCodes` belonging to that chapter.
 */
export function parseJapanChapterHtml(
  html: string,
  targetHs6Set: Set<string>,
  sourceUrl: string,
  readDate: string,
): Record<string, TariffEntry> {
  const entries: Record<string, TariffEntry> = {};
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  const cellRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;

  let currentHs6: string | null = null;

  for (const rowMatch of html.matchAll(rowRegex)) {
    const rowHtml = rowMatch[1] ?? "";
    const cells: string[] = [];
    for (const cellMatch of rowHtml.matchAll(cellRegex)) {
      cells.push(stripHtml(cellMatch[1] ?? ""));
    }
    if (cells.length < 4) continue;

    // Look for a 6-digit subheading like "9004.10" in the first two columns
    const col0 = cells[0] ?? "";
    const col1 = cells[1] ?? "";
    const hsMatch = col0.match(/(\d{4})\.(\d{2})/) ?? col1.match(/(\d{4})\.(\d{2})/);
    if (hsMatch?.[1] && hsMatch[2]) {
      currentHs6 = `${hsMatch[1]}${hsMatch[2]}`;
    }

    if (!currentHs6 || !targetHs6Set.has(currentHs6) || entries[currentHs6]) {
      continue;
    }

    // Japan tariff tables typically have: [Code, StatCode, Description, General, Temporary, WTO, GSP, EPA...]
    const statCode = /^\d{3}$/.test(col1) ? col1 : "000";
    const description = (cells[2] || cells[1] || `HS ${currentHs6}`).trim();

    // Find WTO MFN rate (prefer column 5 if parseable, else column 3 General)
    const generalRate = parsePercentageRate(cells[3]);
    const wtoRate = parsePercentageRate(cells[5]) ?? parsePercentageRate(cells[4]);
    const mfnRatePct = wtoRate ?? generalRate;

    if (mfnRatePct === null) continue;

    // Scan remaining cells for EPA preferential Free / reduced rates
    const ftaRates: Record<string, FtaRate> = {};
    const epaText = cells.slice(6).join(" ");
    if (/free/i.test(epaText)) {
      for (const pat of JP_EPA_PATTERNS) {
        if (pat.regex.test(epaText)) {
          for (const iso2 of pat.countries) {
            ftaRates[iso2] = {
              ratePct: 0,
              program: pat.program,
              proofRequired: "origin_declaration",
            };
          }
        }
      }
    }

    entries[currentHs6] = {
      hs6: currentHs6,
      description,
      nationalCode: `${currentHs6.slice(0, 4)}.${currentHs6.slice(4, 6)}-${statCode}`,
      mfnRatePct,
      ftaRates,
      sourceUrl,
      readDate,
      effectiveFrom: "2026-12-03",
      effectiveTo: null,
    };
  }

  return entries;
}

export async function ingestJapanHtml(ctx: IngestContext): Promise<SourceIngestResult<TariffFile>> {
  const hsCodes = ctx.hsCodes.length > 0 ? ctx.hsCodes : [...DEFAULT_HS6_CODES];
  const byChapter = new Map<string, Set<string>>();

  for (const hs6 of hsCodes) {
    const ch2 = hs6.slice(0, 2);
    const set = byChapter.get(ch2) ?? new Set<string>();
    set.add(hs6);
    byChapter.set(ch2, set);
  }

  const entries: Record<string, TariffEntry> = {};
  const warnings: string[] = [];

  for (const [ch2, targetSet] of byChapter.entries()) {
    const url = `${JAPAN_TARIFF_BASE_URL}/data/e_${ch2}.htm`;
    try {
      const html = await fetchText(url, { fetchFn: ctx.fetchFn });
      const parsed = parseJapanChapterHtml(html, targetSet, url, ctx.readDate);
      Object.assign(entries, parsed);
      for (const hs6 of targetSet) {
        if (!parsed[hs6]) {
          warnings.push(`Japan HTML chapter ${ch2} did not yield a parseable rate for HS6 ${hs6}`);
        }
      }
    } catch (err) {
      warnings.push(
        `Japan HTML fetch failed for chapter ${ch2}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const data = TariffFileSchema.parse({
    jurisdiction: "JP",
    sourceUrl: `${JAPAN_TARIFF_BASE_URL}/index.htm`,
    readDate: ctx.readDate,
    effectiveFrom: "2026-12-03",
    effectiveTo: null,
    defaultCurrency: "JPY",
    entries,
  });

  return {
    sourceId: "japan-html",
    targetPath: "rules/tariffs/jp.json",
    sourceUrl: `${JAPAN_TARIFF_BASE_URL}/index.htm`,
    data,
    warnings,
  };
}
