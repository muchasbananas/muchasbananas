import { type FxSnapshot, FxSnapshotSchema } from "../../../../apps/api/src/customs/schemas.js";
import { fetchJson, fetchText } from "../http.js";
import type { IngestContext, SourceIngestResult } from "../types.js";

const OPEN_ER_API_URL = "https://open.er-api.com/v6/latest/EUR";
const ECB_XML_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

const TRACKED_CURRENCIES = [
  "EUR",
  "USD",
  "GBP",
  "CHF",
  "JPY",
  "CAD",
  "SGD",
  "AUD",
  "NZD",
  "KRW",
  "ILS",
  "NOK",
  "SEK",
  "DKK",
  "PLN",
  "CZK",
  "HUF",
  "RON",
  "BGN",
] as const;

interface OpenErApiResponse {
  result?: string;
  base_code?: string;
  rates?: Record<string, number>;
}

/**
 * Parses ECB daily XML (`<Cube currency='USD' rate='1.0842'/>`) into a EUR-based rate map.
 */
export function parseEcbDailyXml(xml: string): Record<string, number> {
  const rates: Record<string, number> = { EUR: 1 };
  const regex = /currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g;
  for (const match of xml.matchAll(regex)) {
    const code = match[1];
    const rateStr = match[2];
    if (!code || !rateStr) continue;
    const rate = Number.parseFloat(rateStr);
    if (Number.isFinite(rate) && rate > 0) {
      rates[code] = rate;
    }
  }
  return rates;
}

export function crossCheckFxRates(
  primaryRates: Record<string, number>,
  ecbRates: Record<string, number>,
  maxDivergencePct = 2.5,
): string[] {
  const warnings: string[] = [];
  for (const [currency, ecbRate] of Object.entries(ecbRates)) {
    if (currency === "EUR") continue;
    const primary = primaryRates[currency];
    if (primary === undefined) continue;
    const divergencePct = (Math.abs(primary - ecbRate) / ecbRate) * 100;
    if (divergencePct > maxDivergencePct) {
      warnings.push(
        `FX divergence for ${currency}: open.er-api=${primary} vs ECB=${ecbRate} (${divergencePct.toFixed(2)}% > ${maxDivergencePct}%).`,
      );
    }
  }
  return warnings;
}

export async function ingestFxRates(ctx: IngestContext): Promise<SourceIngestResult<FxSnapshot>> {
  const warnings: string[] = [];
  const primary = await fetchJson<OpenErApiResponse>(OPEN_ER_API_URL, { fetchFn: ctx.fetchFn });

  if (!primary.rates || primary.base_code !== "EUR") {
    throw new Error(`Invalid open.er-api response: base_code=${primary.base_code ?? "missing"}`);
  }

  let ecbRates: Record<string, number> = {};
  try {
    const xml = await fetchText(ECB_XML_URL, { fetchFn: ctx.fetchFn });
    ecbRates = parseEcbDailyXml(xml);
    warnings.push(...crossCheckFxRates(primary.rates, ecbRates));
  } catch (err) {
    warnings.push(
      `ECB XML cross-check skipped due to fetch error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const filteredRates: Record<string, number> = { EUR: 1 };
  for (const code of TRACKED_CURRENCIES) {
    const val = primary.rates[code] ?? ecbRates[code];
    if (val !== undefined && val > 0) {
      filteredRates[code] = val;
    } else {
      warnings.push(`Missing FX rate for tracked currency ${code}.`);
    }
  }

  const data = FxSnapshotSchema.parse({
    base: "EUR",
    readDate: ctx.readDate,
    knownAt: ctx.knownAt,
    sourceUrl: OPEN_ER_API_URL,
    ecbCrossCheckUrl: ECB_XML_URL,
    rates: filteredRates,
  });

  return {
    sourceId: "fx",
    targetPath: "rules/fx-fallback.json",
    sourceUrl: OPEN_ER_API_URL,
    data,
    warnings,
  };
}
