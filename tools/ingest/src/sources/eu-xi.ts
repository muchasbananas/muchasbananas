import {
  type FtaRate,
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

const EU_XI_BASE_URL = "https://www.trade-tariff.service.gov.uk/xi/api/v2";

export interface UkTradeTariffJsonApiResponse {
  data: {
    id: string;
    type: string;
    attributes: {
      goods_nomenclature_item_id?: string;
      description?: string;
      formatted_description?: string;
    };
  };
  included?: UkTradeTariffIncludedResource[];
}

export interface UkTradeTariffIncludedResource {
  id: string;
  type: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<
    string,
    {
      data?: { id: string; type: string } | Array<{ id: string; type: string }> | null;
    }
  >;
}

export function parsePercentageRate(text: string | undefined | null): number | null {
  if (!text) return null;
  const cleaned = text.replace(/<[^>]+>/g, " ").trim();
  if (/^free$/i.test(cleaned)) return 0;
  const match = cleaned.match(/(\d+(?:\.\d+)?)\s*%/);
  if (!match?.[1]) return null;
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

function getRelOne(
  res: UkTradeTariffIncludedResource,
  name: string,
): { id: string; type: string } | null {
  const rel = res.relationships?.[name]?.data;
  if (!rel || Array.isArray(rel)) return null;
  return rel;
}

function getRelMany(
  res: UkTradeTariffIncludedResource,
  name: string,
): Array<{ id: string; type: string }> {
  const rel = res.relationships?.[name]?.data;
  if (!rel) return [];
  return Array.isArray(rel) ? rel : [rel];
}

export function parseUkTradeTariffCommodity(
  payload: UkTradeTariffJsonApiResponse,
  hs6: string,
  sourceUrl: string,
  readDate: string,
): { entry: TariffEntry; vatRatePct: number | null } {
  const included = payload.included ?? [];
  const byKey = new Map<string, UkTradeTariffIncludedResource>();
  for (const item of included) {
    byKey.set(`${item.type}:${item.id}`, item);
  }

  const nationalCode =
    payload.data.attributes.goods_nomenclature_item_id ?? EU_UK_COMMODITY_MAP[hs6] ?? `${hs6}0000`;
  const description = (
    payload.data.attributes.description ??
    payload.data.attributes.formatted_description ??
    `HS ${hs6}`
  )
    .replace(/<[^>]+>/g, "")
    .trim();

  let mfnRatePct: number | null = null;
  let vatRatePct: number | null = null;
  const ftaRates: Record<string, FtaRate> = {};

  for (const item of included) {
    if (item.type !== "measure") continue;

    const measureTypeRel = getRelOne(item, "measure_type");
    const dutyExprRel = getRelOne(item, "duty_expression");
    const geoAreaRel = getRelOne(item, "geographical_area");

    const dutyExpr = dutyExprRel ? byKey.get(`${dutyExprRel.type}:${dutyExprRel.id}`) : undefined;
    const baseText =
      (dutyExpr?.attributes?.formatted_base as string | undefined) ??
      (dutyExpr?.attributes?.base as string | undefined);
    const rate = parsePercentageRate(baseText);

    const measureTypeId = measureTypeRel?.id;
    const geoId = geoAreaRel?.id;

    // 103 = Third country duty (MFN)
    if (measureTypeId === "103" && (geoId === "1011" || geoId === "ERGA OMNES") && rate !== null) {
      mfnRatePct = rate;
    }

    // 305 = VAT (present on UK Global Tariff, absent on EU XI)
    if (measureTypeId === "305" && rate !== null && vatRatePct === null) {
      vatRatePct = rate;
    }

    // 142 = Tariff preference (FTA)
    if (measureTypeId === "142" && geoAreaRel && rate !== null) {
      const geoRes = byKey.get(`${geoAreaRel.type}:${geoAreaRel.id}`);
      const geoDesc =
        (geoRes?.attributes?.description as string | undefined) ??
        `Preferential (${geoAreaRel.id})`;

      // Extract optional document code from measure_conditions (e.g., Y864 for IL)
      let docCode: string | undefined;
      for (const condRel of getRelMany(item, "measure_conditions")) {
        const condRes = byKey.get(`${condRel.type}:${condRel.id}`);
        const code = condRes?.attributes?.document_code as string | undefined;
        if (code && /^[A-Z]\d{3}$/.test(code)) {
          docCode = code;
          break;
        }
      }

      // Resolve 2-letter ISO country codes (either direct area or children of a country group)
      const isoTargets: string[] = [];
      if (/^[A-Z]{2}$/.test(geoAreaRel.id)) {
        isoTargets.push(geoAreaRel.id);
      } else if (geoRes) {
        for (const childRel of getRelMany(geoRes, "children_geographical_areas")) {
          if (/^[A-Z]{2}$/.test(childRel.id)) {
            isoTargets.push(childRel.id);
          }
        }
      }

      for (const iso2 of isoTargets) {
        const existing = ftaRates[iso2];
        if (!existing || rate < existing.ratePct) {
          ftaRates[iso2] = {
            ratePct: rate,
            program: geoDesc,
            proofRequired: "origin_declaration",
            ...(docCode ? { docCode } : {}),
          };
        }
      }
    }
  }

  return {
    entry: {
      hs6,
      description,
      nationalCode,
      mfnRatePct: mfnRatePct ?? 0,
      ftaRates,
      sourceUrl,
      readDate,
      effectiveFrom: `${readDate.slice(0, 4)}-01-01`,
      effectiveTo: null,
    },
    vatRatePct,
  };
}

export async function ingestEuXi(ctx: IngestContext): Promise<SourceIngestResult<TariffFile>> {
  const hsCodes = ctx.hsCodes.length > 0 ? ctx.hsCodes : [...DEFAULT_HS6_CODES];
  const entries: Record<string, TariffEntry> = {};
  const warnings: string[] = [];

  for (const hs6 of hsCodes) {
    const code10 = EU_UK_COMMODITY_MAP[hs6] ?? `${hs6}0000`;
    const url = `${EU_XI_BASE_URL}/commodities/${code10}`;
    try {
      const payload = await fetchJson<UkTradeTariffJsonApiResponse>(url, { fetchFn: ctx.fetchFn });
      const { entry } = parseUkTradeTariffCommodity(payload, hs6, url, ctx.readDate);
      entries[hs6] = entry;
    } catch (err) {
      warnings.push(
        `EU XI fetch failed for HS6 ${hs6} (${code10}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const data = TariffFileSchema.parse({
    jurisdiction: "EU",
    sourceUrl: EU_XI_BASE_URL,
    readDate: ctx.readDate,
    effectiveFrom: `${ctx.readDate.slice(0, 4)}-01-01`,
    effectiveTo: null,
    defaultCurrency: "EUR",
    lowValuePolicy: {
      id: "eu-2026-low-value-duty",
      citation:
        "Council Regulation (EU) 2026/382, Art. 2; Delegated Regulation (EU) 2015/2446, Art. 1(24) as amended by Delegated Regulation (EU) 2026/1022",
      sourceUrl: "https://eur-lex.europa.eu/eli/reg/2026/382/oj",
      effectiveFrom: "2026-07-01",
      effectiveTo: "2028-06-30",
      maxIntrinsicValue: { amount: 15000, currency: "EUR" },
      perItemDuty: { amount: 300, currency: "EUR" },
      appliesToBuyerTypes: ["B2C"],
    },
    handlingFeePolicy: {
      id: "eu-union-handling-fee",
      citation:
        "Regulation (EU) 2026/2108, Art. 20(2); Commission Delegated Regulation (EU) 2026/2152, Arts. 1 (amount) and 2 (application from 1 November 2026)",
      sourceUrl: "https://eur-lex.europa.eu/eli/reg_del/2026/2152/oj",
      effectiveFrom: "2026-11-01",
      effectiveTo: null,
      perItemFee: { amount: 200, currency: "EUR" },
      appliesToBuyerTypes: ["B2C"],
    },
    entries,
  });

  return {
    sourceId: "eu-xi",
    targetPath: "rules/tariffs/eu.json",
    sourceUrl: EU_XI_BASE_URL,
    data,
    warnings,
    // XI is an HMRC replica of EU TARIC: under AGENTS.md it may only cross-check EU data,
    // never be cited or overwrite rules/tariffs/eu.json.
    crossCheckOnly: true,
  };
}
