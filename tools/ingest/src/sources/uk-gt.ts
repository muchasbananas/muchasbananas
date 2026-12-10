import {
  type TariffEntry,
  type TariffFile,
  TariffFileSchema,
} from "../../../../apps/api/src/customs/schemas.js";
import { fetchJson } from "../http.js";
import {
  DEFAULT_HS6_CODES,
  EU_UK_COMMODITY_MAP,
  type IngestContext,
  type SourceIngestResult,
} from "../types.js";
import { parseUkTradeTariffCommodity, type UkTradeTariffJsonApiResponse } from "./eu-xi.js";

const UK_GT_BASE_URL = "https://www.trade-tariff.service.gov.uk/uk/api/v2";
const UK_COMMODITY_MAP: Record<string, string> = {
  ...EU_UK_COMMODITY_MAP,
  "900140": "9001402000",
};

export async function ingestUkGt(
  ctx: IngestContext,
): Promise<SourceIngestResult<TariffFile> & { observedVatRatePct: number | null }> {
  const hsCodes = ctx.hsCodes.length > 0 ? ctx.hsCodes : [...DEFAULT_HS6_CODES];
  const entries: Record<string, TariffEntry> = {};
  const warnings: string[] = [];
  let observedVatRatePct: number | null = null;

  for (const hs6 of hsCodes) {
    const code10 = UK_COMMODITY_MAP[hs6] ?? `${hs6}0000`;
    const url = `${UK_GT_BASE_URL}/commodities/${code10}`;
    try {
      const payload = await fetchJson<UkTradeTariffJsonApiResponse>(url, { fetchFn: ctx.fetchFn });
      const { entry, vatRatePct } = parseUkTradeTariffCommodity(payload, hs6, url, ctx.readDate);
      entries[hs6] = entry;
      if (vatRatePct !== null && observedVatRatePct === null) {
        observedVatRatePct = vatRatePct;
      }
    } catch (err) {
      warnings.push(
        `UK GT fetch failed for HS6 ${hs6} (${code10}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const data = TariffFileSchema.parse({
    jurisdiction: "GB",
    sourceUrl: UK_GT_BASE_URL,
    readDate: ctx.readDate,
    effectiveFrom: `${ctx.readDate.slice(0, 4)}-01-01`,
    effectiveTo: null,
    defaultCurrency: "GBP",
    entries,
  });

  return {
    sourceId: "uk-gt",
    targetPath: "rules/tariffs/gb.json",
    sourceUrl: UK_GT_BASE_URL,
    data,
    warnings,
    observedVatRatePct,
  };
}
