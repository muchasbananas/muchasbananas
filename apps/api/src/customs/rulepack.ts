import caCalculationJson from "../../../../rules/calculation/CA.json" with { type: "json" };
import chCalculationJson from "../../../../rules/calculation/CH.json" with { type: "json" };
import euCalculationJson from "../../../../rules/calculation/EU.json" with { type: "json" };
import gbCalculationJson from "../../../../rules/calculation/GB.json" with { type: "json" };
import usCalculationJson from "../../../../rules/calculation/US.json" with { type: "json" };
import citationsJson from "../../../../rules/citations.json" with { type: "json" };
import fxFallbackJson from "../../../../rules/fx-fallback.json" with { type: "json" };
import manifestJson from "../../../../rules/manifest.json" with { type: "json" };
import fdaEyewearJson from "../../../../rules/overlays/fda-eyewear.json" with { type: "json" };
import usCh99Json from "../../../../rules/overlays/us-ch99.json" with { type: "json" };
import vatAndDeMinimisJson from "../../../../rules/overlays/vat-and-deminimis.json" with {
  type: "json",
};
import caTariffJson from "../../../../rules/tariffs/ca.json" with { type: "json" };
import chTariffJson from "../../../../rules/tariffs/ch.json" with { type: "json" };
import euTariffJson from "../../../../rules/tariffs/eu.json" with { type: "json" };
import gbTariffJson from "../../../../rules/tariffs/gb.json" with { type: "json" };
import jpTariffJson from "../../../../rules/tariffs/jp.json" with { type: "json" };
import sgTariffJson from "../../../../rules/tariffs/sg.json" with { type: "json" };
import usTariffJson from "../../../../rules/tariffs/us.json" with { type: "json" };

import type { TradeDefenceData } from "./duty/d1.js";
import type { DutySet } from "./duty/model.js";
import { GOODS_RATE_RULES } from "./goods-rates.js";
import { type CalculationFile, CalculationFileSchema } from "./rules/catalogue.js";
import {
  type Citation,
  type CitationsRegistry,
  CitationsRegistrySchema,
  type CountryVatRule,
  type DeMinimisThreshold,
  type FdaEyewearOverlay,
  FdaEyewearOverlaySchema,
  type FxSnapshot,
  FxSnapshotSchema,
  type GoodsRateRule,
  type HandlingFeePolicy,
  type LowValuePolicy,
  type Manifest,
  ManifestSchema,
  type ReducedVatEntry,
  type TariffEntry,
  type TariffFile,
  TariffFileSchema,
  type TariffJurisdiction,
  type UsCh99Overlay,
  UsCh99OverlaySchema,
  type UsCh99Rule,
  type VatAndDeMinimisOverlay,
  VatAndDeMinimisOverlaySchema,
} from "./schemas.js";

export interface RulePack {
  manifest: Manifest;
  citations: CitationsRegistry;
  tariffs: Record<TariffJurisdiction, TariffFile>;
  /**
   * Duty data that replaces the compiled tariff file of a jurisdiction (duty/select.ts). Unset in
   * the default pack: the engine compiles rules/tariffs. Ingested data and tests set it.
   */
  dutySets?: Partial<Record<TariffJurisdiction, DutySet>>;
  /** Anti-dumping and countervailing measures read from D1 (duty/d1.ts). Unset: none known. */
  tradeDefence?: Partial<Record<TariffJurisdiction, TradeDefenceData>>;
  usCh99: UsCh99Overlay;
  vatAndDeMinimis: VatAndDeMinimisOverlay;
  fdaEyewear: FdaEyewearOverlay;
  /** VAT rates for imports of particular goods, per destination country (rules/goods-rates). */
  goodsRates: Record<string, GoodsRateRule[]>;
  /** The calculation rules each destination applies (rules/calculation). */
  calculation: CalculationFile[];
  fx: FxSnapshot;
}

/** Every file in rules/calculation must be listed here (checked in test/rule-catalogue.test.ts). */
export const CALCULATION_FILES: unknown[] = [
  caCalculationJson,
  chCalculationJson,
  euCalculationJson,
  gbCalculationJson,
  usCalculationJson,
];

let cachedDefaultPack: RulePack | null = null;

export function loadDefaultRulePack(fxOverride?: FxSnapshot): RulePack {
  if (!cachedDefaultPack) {
    cachedDefaultPack = {
      manifest: ManifestSchema.parse(manifestJson),
      citations: CitationsRegistrySchema.parse(citationsJson),
      tariffs: {
        EU: TariffFileSchema.parse(euTariffJson),
        GB: TariffFileSchema.parse(gbTariffJson),
        US: TariffFileSchema.parse(usTariffJson),
        JP: TariffFileSchema.parse(jpTariffJson),
        CA: TariffFileSchema.parse(caTariffJson),
        SG: TariffFileSchema.parse(sgTariffJson),
        CH: TariffFileSchema.parse(chTariffJson),
      },
      usCh99: UsCh99OverlaySchema.parse(usCh99Json),
      vatAndDeMinimis: VatAndDeMinimisOverlaySchema.parse(vatAndDeMinimisJson),
      fdaEyewear: FdaEyewearOverlaySchema.parse(fdaEyewearJson),
      goodsRates: GOODS_RATE_RULES,
      calculation: CALCULATION_FILES.map((json) => CalculationFileSchema.parse(json)),
      fx: FxSnapshotSchema.parse(fxFallbackJson),
    };
  }

  if (fxOverride) {
    return {
      ...cachedDefaultPack,
      fx: FxSnapshotSchema.parse(fxOverride),
    };
  }
  return cachedDefaultPack;
}

/**
 * Checks whether an ISO YYYY-MM-DD date `asOf` falls inside `[effectiveFrom, effectiveTo]`.
 */
export function isEffectiveAt(
  asOf: string,
  effectiveFrom: string,
  effectiveTo: string | null,
): boolean {
  if (asOf < effectiveFrom) {
    return false;
  }
  if (effectiveTo !== null && asOf > effectiveTo) {
    return false;
  }
  return true;
}

export function getCitation(pack: RulePack, id: string): Citation | null {
  return pack.citations.citations[id] ?? null;
}

export function resolveCountryCitations(pack: RulePack, country: CountryVatRule): Citation[] {
  const ids = new Set<string>();
  for (const id of country.standardRateCitationIds ?? []) ids.add(id);
  for (const r of country.reducedRates) {
    for (const id of r.citationIds ?? []) ids.add(id);
  }
  for (const dm of [
    country.deMinimis.dutyRelief,
    country.deMinimis.vatRelief,
    country.deMinimis.simplifiedEntry,
  ]) {
    for (const id of dm?.citationIds ?? []) ids.add(id);
  }
  for (const b of country.checkoutBuyerIds) {
    if (b.citationIds) {
      for (const id of b.citationIds) ids.add(id);
    }
  }
  const resolved: Citation[] = [];
  for (const id of ids) {
    const c = getCitation(pack, id);
    if (c) resolved.push(c);
  }
  return resolved;
}

/** The reduced rates of a country in force on `asOf` (entries without dates always are). */
export function activeReducedRates(country: CountryVatRule, asOf: string): ReducedVatEntry[] {
  return country.reducedRates.filter((r) =>
    isEffectiveAt(asOf, r.effectiveFrom ?? "0000-01-01", r.effectiveTo ?? null),
  );
}

export function getCountryRule(pack: RulePack, iso2: string): CountryVatRule | null {
  return pack.vatAndDeMinimis.countries[iso2.toUpperCase()] ?? null;
}

export function getTariffFile(pack: RulePack, jurisdiction: TariffJurisdiction): TariffFile {
  return pack.tariffs[jurisdiction];
}

export function getTariffEntry(
  pack: RulePack,
  jurisdiction: TariffJurisdiction,
  hs6: string,
  asOf: string,
): TariffEntry | null {
  const file = pack.tariffs[jurisdiction];
  const entry = file.entries[hs6];
  if (!entry) {
    return null;
  }
  if (!isEffectiveAt(asOf, entry.effectiveFrom, entry.effectiveTo)) {
    return null;
  }
  return entry;
}

export function getActiveLowValuePolicy(
  pack: RulePack,
  jurisdiction: TariffJurisdiction,
  asOf: string,
): LowValuePolicy | null {
  const file = pack.tariffs[jurisdiction];
  const policy = file.lowValuePolicy;
  if (!policy) {
    return null;
  }
  if (!isEffectiveAt(asOf, policy.effectiveFrom, policy.effectiveTo)) {
    return null;
  }
  return policy;
}

export function getActiveHandlingFeePolicy(
  pack: RulePack,
  jurisdiction: TariffJurisdiction,
  asOf: string,
): HandlingFeePolicy | null {
  const policy = pack.tariffs[jurisdiction].handlingFeePolicy;
  if (!policy || !isEffectiveAt(asOf, policy.effectiveFrom, policy.effectiveTo)) {
    return null;
  }
  return policy;
}

/** Returns the threshold only if it is in force on `asOf`; undated thresholds always are. */
export function activeThreshold(
  threshold: DeMinimisThreshold | null,
  asOf: string,
): DeMinimisThreshold | null {
  if (!threshold) return null;
  const from = threshold.effectiveFrom ?? "0000-01-01";
  const to = threshold.effectiveTo ?? null;
  return isEffectiveAt(asOf, from, to) ? threshold : null;
}

export function getActiveUsCh99Rules(
  pack: RulePack,
  originCountry: string,
  hs6: string,
  asOf: string,
): UsCh99Rule[] {
  const origin = originCountry.toUpperCase();
  return pack.usCh99.rules.filter((rule) => {
    if (!isEffectiveAt(asOf, rule.effectiveFrom, rule.effectiveTo)) {
      return false;
    }
    if (!rule.origins.includes(origin)) {
      return false;
    }
    return rule.hsPrefixes.some((prefix) => prefix === "*" || hs6.startsWith(prefix));
  });
}
