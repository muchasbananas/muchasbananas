export type FetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface IngestContext {
  readDate: string;
  knownAt: string;
  fetchFn: FetchFn;
  hsCodes: string[];
}

export interface SourceIngestResult<T = unknown> {
  sourceId: string;
  targetPath: string;
  sourceUrl: string;
  data: T;
  warnings: string[];
  /**
   * When true, the source is a secondary/replica feed (e.g. UK XI for EU TARIC) that may only
   * cross-check existing rule files for drift and must never overwrite them.
   */
  crossCheckOnly?: boolean;
}

export const DEFAULT_HS6_CODES: readonly string[] = [
  "900410",
  "900490",
  "900150",
  "900311",
  "610910",
  "851713",
];

/**
 * Representative 10-digit CN/TARIC/UKGT commodity codes for HS6 lookups
 * against UK Trade Tariff API v2 (both XI/EU and UK Global Tariff).
 */
export const EU_UK_COMMODITY_MAP: Record<string, string> = {
  "900410": "9004109100",
  "900490": "9004901000",
  "900150": "9001504190",
  "900311": "9003110000",
  "610910": "6109100010",
  "851713": "8517130000",
};
