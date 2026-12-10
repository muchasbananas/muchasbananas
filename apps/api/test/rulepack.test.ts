import { describe, expect, it } from "vitest";
import {
  getActiveLowValuePolicy,
  getActiveUsCh99Rules,
  getCountryRule,
  getTariffEntry,
  isEffectiveAt,
  loadDefaultRulePack,
} from "../src/customs/rulepack.js";

describe("bitemporal RulePack loader & fixtures", () => {
  const pack = loadDefaultRulePack();

  it("loads manifest, Top-7 tariff jurisdictions, and 38 countries", () => {
    expect(pack.manifest.rulesetVersion).toBe("2026.12.10.7");
    expect(pack.manifest.jurisdictions).toEqual(["EU", "GB", "US", "JP", "CA", "SG", "CH"]);
    expect(Object.keys(pack.vatAndDeMinimis.countries)).toHaveLength(38);
    expect(getCountryRule(pack, "DE")?.standardRatePct).toBe(19);
    const ch = getCountryRule(pack, "CH");
    expect(ch?.standardRatePct).toBe(8.1);
    expect(ch?.reducedRates.map((r) => r.ratePct)).toEqual([2.6, 3.8]);
    expect(ch?.checkoutBuyerIds.find((f) => f.field === "vat_number")?.required).toBe(false);
    expect(getCountryRule(pack, "ZZ")).toBeNull();
  });

  it("contains only openFDA-verified Class 1 ophthalmic codes (never HQJ/HQA)", () => {
    const codes = Object.keys(pack.fdaEyewear.productCodes).sort();
    expect(codes).toEqual(["HOI", "HQG", "HQY", "HQZ"]);
    expect(pack.fdaEyewear.productCodes.HQJ).toBeUndefined();
    expect(pack.fdaEyewear.productCodes.HQA).toBeUndefined();
    for (const record of Object.values(pack.fdaEyewear.productCodes)) {
      expect(record.deviceClass).toBe("1");
      expect(record.exempt510k).toBe(true);
    }
  });

  it("evaluates bitemporal effective dates accurately", () => {
    expect(isEffectiveAt("2026-07-01", "2026-07-01", null)).toBe(true);
    expect(isEffectiveAt("2026-06-30", "2026-07-01", null)).toBe(false);
    expect(isEffectiveAt("2026-06-30", "2025-04-05", "2026-06-30")).toBe(true);
    expect(isEffectiveAt("2026-07-01", "2025-04-05", "2026-06-30")).toBe(false);

    // EU low-value policy activates 2026-07-01
    expect(getActiveLowValuePolicy(pack, "EU", "2026-06-30")).toBeNull();
    expect(getActiveLowValuePolicy(pack, "EU", "2026-07-01")?.perItemDuty.amount).toBe(300);
    // Temporary measure runs "until 1 July 2028" (Reg. (EU) 2026/382, Art. 2)
    expect(getActiveLowValuePolicy(pack, "EU", "2028-06-30")).not.toBeNull();
    expect(getActiveLowValuePolicy(pack, "EU", "2028-07-01")).toBeNull();

    // US note 52: the Swiss all-in rule starts on 24 July 2026; nothing is loaded before it.
    expect(getActiveUsCh99Rules(pack, "CH", "900410", "2026-07-23")).toEqual([]);
    const ch = getActiveUsCh99Rules(pack, "CH", "900410", "2026-07-24");
    expect(ch.map((r) => [r.heading, r.stackMode, r.ratePct])).toEqual([
      ["9903.05.74", "all_in", 12.5],
    ]);

    // Tariff lookup returns null for unknown HS6
    expect(getTariffEntry(pack, "EU", "900410", "2026-12-05")?.mfnRatePct).toBe(2.9);
    expect(getTariffEntry(pack, "EU", "999999", "2026-12-05")).toBeNull();
  });
});
