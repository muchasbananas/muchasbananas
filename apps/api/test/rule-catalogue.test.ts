/**
 * The calculation rule catalogue (apps/api/src/customs/rules, rules/calculation): each rule type
 * on its own, the data that configures it, and the engine's use of it. quote.ts must stay free of
 * country-specific code: a country with mechanisms that already exist is added with data alone.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { quoteLandedCost } from "../src/customs/quote.js";
import { CALCULATION_FILES, loadDefaultRulePack, type RulePack } from "../src/customs/rulepack.js";
import {
  CalculationFileSchema,
  type FlatItemDutyRule,
  type HandlingFeeRule,
  OriginProofRuleSchema,
  rulesFor,
  type SaleVatRule,
} from "../src/customs/rules/catalogue.js";
import {
  flatItemDuty,
  flatItemDutyStep,
  policyCovers,
  sharePerItem,
} from "../src/customs/rules/flat-item-duty.js";
import { handlingFeeSteps, perItemFee } from "../src/customs/rules/handling-fee.js";
import { fewerItemsWithout, groupItems, itemKeysText } from "../src/customs/rules/items.js";
import {
  preferenceFor,
  type StatedProof,
  statedProof,
} from "../src/customs/rules/origin-preference.js";
import { surchargeNotices } from "../src/customs/rules/origin-surcharges.js";
import { reverseCharge, reverseChargeNotices } from "../src/customs/rules/reverse-charge.js";
import {
  brokerageInBase,
  electionUnknownNotices,
  eligibilityNotices,
  evaluateSaleVat,
  notAvailableHere,
  registrationNotices,
  saleVatBase,
  saleVatStep,
} from "../src/customs/rules/sale-vat.js";
import { fillText, formatMoney } from "../src/customs/rules/text.js";
import {
  minimumCollection,
  reliefConditions,
  undatedHistoricalRelief,
  valueReliefs,
  waivedAsMinimum,
  withinThreshold,
} from "../src/customs/rules/threshold-relief.js";
import { composeBase, dutyBaseOf, VALUATION_BASES } from "../src/customs/rules/valuation-base.js";
import type {
  CountryVatRule,
  DeMinimisThreshold,
  LowValuePolicy,
  QuoteRequest,
  TariffEntry,
} from "../src/customs/schemas.js";

const ROOT = resolve(import.meta.dirname, "../../..");
const pack = loadDefaultRulePack();
const FX = { EUR: 1, GBP: 0.85, USD: 1.08, JPY: 165 };

const ruleOf = <T extends "sale_vat" | "flat_item_duty" | "handling_fee">(id: string, type: T) => {
  for (const f of pack.calculation) {
    for (const r of f.rules) {
      if (r.id === id && r.type === type)
        return { ...r, label: f.label } as Extract<(typeof f.rules)[number], { type: T }> & {
          label: string;
        };
    }
  }
  throw new Error(`no rule ${id}`);
};

/** A fictional sale_vat rule: every value here is test data, not law. */
const saleVatRule = (over: Partial<SaleVatRule> = {}): SaleVatRule => ({
  type: "sale_vat",
  id: "xx-sale",
  name: "XX scheme",
  basis: "test data",
  effectiveFrom: "2020-01-01",
  effectiveTo: null,
  buyerTypes: ["B2C"],
  maxIntrinsicValue: { amount: 10000, currency: "EUR" },
  excludedGoods: { hsPrefixes: ["22"], scope: "line", note: "test" },
  base: { components: ["goods", "shipping"], atCheckoutUnderDdp: ["duty", "brokerage"] },
  trace: {
    step: "xx_sale_vat",
    lead: "XX: the importation is relieved",
    collection: "VAT on the sale is collected at checkout at the {iso2} rate.",
    atCheckoutNote: ", plus what is charged at checkout",
  },
  warnings: ruleOf("eu-ioss", "sale_vat").warnings,
  ...over,
});

describe("rule catalogue data (rules/calculation)", () => {
  it("loads every file in rules/calculation", () => {
    const files = readdirSync(resolve(ROOT, "rules/calculation")).filter((f) =>
      f.endsWith(".json"),
    );
    expect(CALCULATION_FILES).toHaveLength(files.length);
    expect(pack.calculation.map((f) => `${f.jurisdiction}.json`).sort()).toEqual(files.sort());
  });

  it("rejects a warning key that is not an unknowns[] entry of the registry", () => {
    const eu = JSON.parse(readFileSync(resolve(ROOT, "rules/calculation/EU.json"), "utf8"));
    eu.rules[0].warnings.overLimit = "NO_SUCH_WARNING";
    expect(CalculationFileSchema.safeParse(eu).success).toBe(false);
    // A blockers[] key cannot be emitted as an unknown.
    eu.rules[0].warnings.overLimit = "UNKNOWN_DESTINATION_COUNTRY:blocker";
    expect(CalculationFileSchema.safeParse(eu).success).toBe(false);
  });

  it("rejects a reference to a sale_vat rule the file does not hold", () => {
    const eu = JSON.parse(readFileSync(resolve(ROOT, "rules/calculation/EU.json"), "utf8"));
    eu.rules[1].preferenceKeepsRateOutside = "no-such-rule";
    expect(CalculationFileSchema.safeParse(eu).success).toBe(false);
  });

  it("selects a destination's rules by tariff jurisdiction or by country", () => {
    const at = rulesFor(pack.calculation, { iso2: "AT", tariffJurisdiction: "EU" });
    expect(at.internalMarket).toBe(true);
    expect(at.saleVat.map((r) => r.id)).toEqual(["eu-ioss"]);
    expect(at.flatItemDuty.map((r) => r.id)).toEqual(["eu-low-value-duty"]);
    const gb = rulesFor(pack.calculation, { iso2: "GB", tariffJurisdiction: "GB" });
    expect(gb.saleVat.map((r) => [r.id, r.label])).toEqual([["gb-low-value", "GB"]]);
    expect(gb.internalMarket).toBe(false);
    const no = rulesFor(pack.calculation, { iso2: "NO", tariffJurisdiction: null });
    expect([...no.saleVat, ...no.flatItemDuty, ...no.handlingFee, ...no.originSurcharges]).toEqual(
      [],
    );
  });
});

describe("text", () => {
  it("formats amounts in the currency's minor units", () => {
    expect(formatMoney({ amount: 15000, currency: "EUR" })).toBe("EUR 150");
    expect(formatMoney({ amount: 250, currency: "EUR" })).toBe("EUR 2.50");
    expect(formatMoney({ amount: 10000, currency: "JPY" })).toBe("JPY 10000");
  });

  it("fills slots and fails on a slot the data gives no value for", () => {
    expect(fillText("{label} at {limit}", { label: "XX", limit: "EUR 1" })).toBe("XX at EUR 1");
    expect(() => fillText("{nope}", {})).toThrow(/nope/);
  });
});

describe("items", () => {
  const line = (id: string, hs6: string | null, originCountry: string, description = "d") => ({
    id,
    hs6,
    description,
    originCountry,
    customsValueNet: 100,
  });

  it("groups by the keys the data names; a line without HS6 is its own item", () => {
    const lines = [
      line("a", "900410", "CN"),
      line("b", "900410", "VN"),
      line("c", null, "CN"),
      line("d", null, "CN"),
    ];
    expect(
      groupItems(lines, ["hs6", "description", "origin"]).map((i) => i.lines.map((l) => l.id)),
    ).toEqual([["a"], ["b"], ["c"], ["d"]]);
    expect(groupItems(lines, ["hs6", "description"]).map((i) => i.lines.map((l) => l.id))).toEqual([
      ["a", "b"],
      ["c"],
      ["d"],
    ]);
    expect(itemKeysText(["origin", "hs6", "description"])).toBe("HS6 code, description and origin");
  });

  it("says which lines merge and by how many items when a key is dropped", () => {
    const lines = [
      line("a", "900410", "CN"),
      line("b", "900410", "VN"),
      line("c", "900410", "CN", "x"),
    ];
    expect(fewerItemsWithout(lines, ["hs6", "description", "origin"], "origin")).toEqual({
      lines: ["a", "b"],
      fewer: 1,
    });
    expect(fewerItemsWithout([lines[0] as never], ["hs6", "origin"], "origin")).toBeNull();
  });
});

describe("valuation base", () => {
  it("composes each named base from explicit components", () => {
    const amounts = { goods: 1000, shipping: 200, duty: 50, handlingFee: 7, brokerage: 3 };
    expect(composeBase(VALUATION_BASES.cif_plus_duty, amounts)).toBe(1250);
    expect(composeBase(VALUATION_BASES.fob_plus_duty, amounts)).toBe(1050);
    expect(composeBase(VALUATION_BASES.cif, amounts)).toBe(1200);
    expect(composeBase(VALUATION_BASES.goods_only, amounts)).toBe(1000);
    expect(composeBase(["goods", "goods", "handlingFee"], amounts)).toBe(1007);
    expect(composeBase(["brokerage"], {})).toBe(0);
  });

  it("charges duty on the base without the duty", () => {
    expect(dutyBaseOf(VALUATION_BASES.cif_plus_duty)).toEqual(["goods", "shipping"]);
    expect(dutyBaseOf(VALUATION_BASES.fob_plus_duty)).toEqual(["goods"]);
  });
});

describe("threshold relief", () => {
  const t = (over: Partial<DeMinimisThreshold> = {}): DeMinimisThreshold => ({
    amount: 15000,
    currency: "EUR",
    basis: "intrinsic",
    ...over,
  });

  it("tests the value at the threshold inclusive, with shipping only on a cif basis", () => {
    const c = (intrinsic: number) => ({ intrinsic, shipping: 500, currency: "EUR" });
    expect(withinThreshold(t(), c(15000), FX)).toBe(true);
    expect(withinThreshold(t(), c(15001), FX)).toBe(false);
    expect(withinThreshold(t({ basis: "cif" }), c(14500), FX)).toBe(true);
    expect(withinThreshold(t({ basis: "cif" }), c(14501), FX)).toBe(false);
    expect(withinThreshold(t({ currency: "GBP", amount: 8500 }), c(10000), FX)).toBe(true);
  });

  it("checks buyer types and excluded goods, and names unclassified lines", () => {
    const lines = [
      { id: "a", hs6: "220300" },
      { id: "b", hs6: null },
      { id: "c", hs6: "900410" },
    ];
    expect(reliefConditions(t({ appliesToBuyerTypes: ["B2C"] }), "B2B", lines)).toEqual({
      met: false,
      excluded: [],
      unclassified: [],
    });
    expect(reliefConditions(t({ excludedHsPrefixes: ["22", "2203"] }), "B2C", lines)).toEqual({
      met: false,
      excluded: [{ lineId: "a", prefixes: ["22", "2203"] }],
      unclassified: ["b"],
    });
    expect(reliefConditions(t(), "B2C", lines).met).toBe(true);
  });

  it("waives a tax total only when there is some tax, at or below the minimum", () => {
    const min = t({ basis: "tax_amount", amount: 500 });
    expect(waivedAsMinimum(min, 0, "EUR", FX)).toBe(false);
    expect(waivedAsMinimum(min, 500, "EUR", FX)).toBe(true);
    expect(waivedAsMinimum(min, 501, "EUR", FX)).toBe(false);
  });

  const dest = pack.vatAndDeMinimis.countries.IL as CountryVatRule;
  const input = (over: Partial<Parameters<typeof valueReliefs>[0]> = {}) => ({
    dest,
    effectiveAt: "2026-12-09",
    buyerType: "B2C" as const,
    lines: [{ id: "l1", hs6: "900410" }],
    consignment: { intrinsic: 5000, shipping: 0, currency: "USD" },
    discounted: false,
    fxRates: FX,
    dutyReplaced: false,
    standardRateNotYetEffective: false,
    verification: {},
    dutyReliefClaims: () => undefined,
    ...over,
  });

  it("applies the value reliefs the data sets, with their conditions as warnings", () => {
    const r = valueReliefs(input());
    expect([r.duty, r.vat]).toEqual([true, true]);
    expect(r.trace.map((s) => s.step)).toEqual(["duty_de_minimis", "vat_de_minimis"]);
    expect(r.unknowns.map((u) => u.code)).toEqual([
      "DE_MINIMIS_PERSONAL_USE_NOT_EVALUATED",
      "SPLIT_CONSIGNMENT_NOT_EVALUATED",
    ]);
  });

  it("tests no duty relief when a rule replaces ad valorem duty", () => {
    const r = valueReliefs(input({ dutyReplaced: true }));
    expect([r.duty, r.vat]).toEqual([false, true]);
  });

  it("does not apply an undated relief to a date before the data was read", () => {
    expect(undatedHistoricalRelief(dest, t(), "2026-01-01")).toBe(true);
    expect(undatedHistoricalRelief(dest, t({ effectiveFrom: "2020-01-01" }), "2026-01-01")).toBe(
      false,
    );
    const r = valueReliefs(input({ effectiveAt: "2026-01-01" }));
    expect([r.duty, r.vat]).toEqual([false, false]);
    expect(r.unknowns[0]?.code).toBe("HISTORICAL_RULES_NOT_MODELLED");
  });

  it("waives duty and VAT totals under a minimum collection threshold", () => {
    const ch = pack.vatAndDeMinimis.countries.CH as CountryVatRule;
    const run = (duty: number, vat: number) =>
      minimumCollection({
        dest: ch,
        effectiveAt: "2026-12-09",
        totalDuty: () => duty,
        totalImportVat: () => vat,
        currency: "CHF",
        fxRates: { ...FX, CHF: 0.94 },
      });
    expect(run(500, 501)).toMatchObject({ dutyWaived: true, vatWaived: false });
    expect(run(0, 100).trace.map((s) => s.step)).toEqual(["vat_tax_amount_de_minimis"]);
  });
});

describe("flat per-item duty replacing ad valorem duty", () => {
  const policy: LowValuePolicy = {
    id: "xx-flat",
    citation: "test data",
    sourceUrl: "https://example.org/",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    maxIntrinsicValue: { amount: 15000, currency: "EUR" },
    perItemDuty: { amount: 300, currency: "EUR" },
    appliesToBuyerTypes: ["B2C"],
  };
  const line = (id: string, hs6: string, value: number, originCountry = "CN") => ({
    id,
    hs6,
    description: "d",
    originCountry,
    customsValueNet: value,
  });

  it("covers the listed buyer types up to the maximum, inclusive", () => {
    const c = (intrinsic: number, buyerType: "B2C" | "B2B" = "B2C") => ({
      buyerType,
      intrinsic,
      currency: "EUR",
    });
    expect(policyCovers(policy, c(15000), FX)).toBe(true);
    expect(policyCovers(policy, c(15001), FX)).toBe(false);
    expect(policyCovers(policy, c(100, "B2B"), FX)).toBe(false);
  });

  it("charges the amount per item, shared over its lines, except lines that keep a preference", () => {
    const lines = [
      line("a", "900410", 100),
      line("b", "900410", 300),
      line("c", "900311", 50),
      line("d", "610910", 50),
    ];
    const r = flatItemDuty({
      lines,
      keys: ["hs6", "description", "origin"],
      perItemDuty: 300,
      keepsRate: (l) => l.id === "d",
    });
    expect(r.items).toHaveLength(2);
    expect(Object.fromEntries(r.dutyByLine)).toEqual({ a: 75, b: 225, c: 300 });
    const cent = sharePerItem(r.items, 1);
    expect((cent.get("a") ?? 0) + (cent.get("b") ?? 0)).toBe(1);
  });

  it("words its trace step from the data, with the scheme named only when it covers the item", () => {
    const rule = {
      ...ruleOf("eu-low-value-duty", "flat_item_duty"),
      label: "XX",
    } as FlatItemDutyRule & {
      label: string;
    };
    const item = { key: "k", lines: [line("a", "900410", 100)] };
    const step = flatItemDutyStep(rule, policy, item, {
      buyerType: "B2C",
      scheme: "XS",
      claims: undefined,
    });
    expect(step.description).toMatch(
      /^XX distance sale <= EUR 150 \(XS\): EUR 3 customs duty for one item \(lines a\)/,
    );
    expect(step).not.toHaveProperty("claims");
    expect(
      flatItemDutyStep(rule, policy, item, { buyerType: "B2C", scheme: null, claims: undefined })
        .description,
    ).not.toContain("(XS)");
  });
});

describe("per-item handling fee", () => {
  const rule = ruleOf("eu-union-handling-fee", "handling_fee") as HandlingFeeRule & {
    label: string;
  };
  const policy = pack.tariffs.EU.handlingFeePolicy as NonNullable<
    typeof pack.tariffs.EU.handlingFeePolicy
  >;
  const lines = [
    { id: "a", hs6: "900410", description: "d", originCountry: "CN", customsValueNet: 100 },
    { id: "b", hs6: "900311", description: "d", originCountry: "CN", customsValueNet: 100 },
  ];

  it("charges the fee once per item", () => {
    const fee = perItemFee(lines, rule.items.keys, 200);
    expect(fee.total).toBe(400);
    expect(Object.fromEntries(fee.feeByLine)).toEqual({ a: 200, b: 200 });
  });

  it("explains the fee's VAT for lines under VAT on the sale and for the others", () => {
    const steps = (saleVatLines: number, incoterms: "DDP" | "DAP") =>
      handlingFeeSteps(rule, policy, {
        itemCount: 2,
        buyerType: "B2C",
        incoterms,
        claims: undefined,
        lineCount: 2,
        saleVatLines,
        scheme: "IOSS",
      });
    expect(steps(0, "DDP").map((s) => s.description.slice(0, 40))).toEqual([
      "EU distance sale: Union handling fee of ",
      "Union handling fee added to the import V",
    ]);
    expect(steps(0, "DDP")[1]?.description).toContain("of each line");
    expect(steps(1, "DAP")[1]?.description).toContain("under DAP it is not charged");
    expect(steps(1, "DAP")[2]?.description).toContain("of the non-IOSS lines");
    expect(steps(2, "DDP")).toHaveLength(2);
  });
});

describe("VAT on the sale instead of on the importation", () => {
  const lines = [
    { id: "a", hs6: "900410" },
    { id: "x", hs6: "220300" },
  ];
  const ctx = (over: Partial<Parameters<typeof evaluateSaleVat>[1]> = {}) => ({
    isImport: true,
    buyerType: "B2C" as const,
    effectiveAt: "2026-12-09",
    intrinsicIn: () => 10000,
    elected: undefined,
    ...over,
  });

  it("covers the lines that are not excluded goods, up to the limit inclusive", () => {
    const ev = evaluateSaleVat(saleVatRule(), ctx(), lines);
    expect(ev.withinLimit).toBe(true);
    expect([...ev.coveredLines]).toEqual(["a"]);
    expect(ev.excludedLines).toEqual(["x"]);
    expect(
      evaluateSaleVat(saleVatRule(), ctx({ intrinsicIn: () => 10001 }), lines).coveredLines.size,
    ).toBe(0);
  });

  it("leaves out the whole consignment when the exclusion's scope is the consignment", () => {
    const rule = saleVatRule({
      excludedGoods: { hsPrefixes: ["22"], scope: "consignment", note: "t" },
    });
    expect(evaluateSaleVat(rule, ctx(), lines).coveredLines.size).toBe(0);
    expect([...evaluateSaleVat(rule, ctx(), lines.slice(0, 1)).coveredLines]).toEqual(["a"]);
  });

  it("converts the value only when buyer type, dates and import allow the regime", () => {
    let converted = 0;
    const intrinsicIn = () => {
      converted++;
      return 1;
    };
    evaluateSaleVat(saleVatRule(), ctx({ buyerType: "B2B", intrinsicIn }), lines);
    evaluateSaleVat(saleVatRule(), ctx({ effectiveAt: "2019-12-31", intrinsicIn }), lines);
    evaluateSaleVat(saleVatRule(), ctx({ isImport: false, intrinsicIn }), lines);
    expect(converted).toBe(0);
  });

  it("covers an elective regime's lines only when elected, and says why an election fails", () => {
    const rule = saleVatRule({ election: { requestField: "euIossImport" } });
    expect(evaluateSaleVat(rule, ctx(), lines).coveredLines.size).toBe(0);
    expect(evaluateSaleVat(rule, ctx(), lines).eligibleLines).toEqual(["a"]);
    expect(evaluateSaleVat(rule, ctx({ elected: true }), lines).coveredLines.size).toBe(1);
    const why = (over: Partial<Parameters<typeof evaluateSaleVat>[1]>) =>
      evaluateSaleVat(rule, ctx({ elected: true, ...over }), lines).unavailable;
    expect(why({ buyerType: "B2B" })).toBe("buyerType");
    expect(why({ effectiveAt: "2019-01-01" })).toBe("notInForce");
    expect(why({ intrinsicIn: () => 99999 })).toBe("overLimit");
    expect(why({})).toBeNull();
    const ev = evaluateSaleVat(rule, ctx({ elected: true, buyerType: "B2B" }), lines);
    expect(
      eligibilityNotices(rule, ev, { elected: true, iso2: "AT" }).unknowns.map((u) => [
        u.code,
        u.field,
      ]),
    ).toEqual([["EU_IOSS_NOT_AVAILABLE", "euIossImport"]]);
    const ok = evaluateSaleVat(rule, ctx({ elected: true }), lines);
    expect(eligibilityNotices(rule, ok, { elected: true, iso2: "AT" }).unknowns[0]).toMatchObject({
      code: "EU_IOSS_EXCISE_ASSUMED",
      lineId: "x",
    });
  });

  it("warns when an elected regime cannot apply to the destination", () => {
    const rule = saleVatRule({ election: { requestField: "euIossImport" } });
    const n = (coversDestination: boolean, isDomestic: boolean, elected: boolean | undefined) =>
      notAvailableHere(rule, { elected, coversDestination, isDomestic }).unknowns.map(
        (u) => u.message,
      );
    expect(n(true, false, true)).toEqual([]);
    expect(n(false, false, undefined)).toEqual([]);
    expect(n(false, false, false)).toEqual([]);
    expect(n(false, false, true)[0]).toContain("outside the EU");
    expect(n(true, true, true)[0]).toContain("domestic or intra-EU");
  });

  it("names what depends on an election the request does not state", () => {
    const rule = saleVatRule({ election: { requestField: "euIossImport" } });
    const code = (dutyLines: string[], vat: boolean) =>
      electionUnknownNotices(rule, { dutyLines, vat }).unknowns.map((u) => u.message.slice(0, 30));
    expect(code([], false)).toEqual([]);
    expect(
      electionUnknownNotices(rule, { dutyLines: ["a"], vat: true }).unknowns[0]?.message,
    ).toContain("Lines a");
    expect(code(["a"], false)).toHaveLength(1);
    expect(code([], true)).toHaveLength(1);
  });

  it("composes the taxable amount from the data, adding checkout charges under DDP", () => {
    expect(saleVatBase(saleVatRule(), "DAP")).toEqual(["goods", "shipping"]);
    expect(saleVatBase(saleVatRule(), "DDP")).toEqual(["goods", "shipping", "duty", "brokerage"]);
    expect(brokerageInBase(saleVatRule(), "DDP", true)).toBe(true);
    expect(brokerageInBase(saleVatRule(), "DAP", true)).toBe(false);
  });

  it("requires a seller that owes the VAT to be registered", () => {
    const rule = ruleOf("gb-low-value", "sale_vat");
    const codes = (registered: boolean | undefined, sellerOwes = true) =>
      registrationNotices(rule, { sellerOwes, registered, iso2: "GB" }).unknowns.map(
        (u) => u.field,
      );
    expect(codes(true)).toEqual([]);
    expect(codes(false)).toEqual(["gbSellerVatRegistered"]);
    expect(codes(undefined)).toEqual(["gbSellerVatRegistered"]);
    expect(codes(undefined, false)).toEqual([]);
  });

  it("words its trace step from the data and names lines it does not cover", () => {
    const step = saleVatStep(
      { ...saleVatRule(), label: "XX" },
      {
        iso2: "XX",
        incoterms: "DDP",
        brokerage: false,
        reverseCharge: null,
        coveredLines: ["a"],
        otherLines: ["x"],
      },
    );
    expect(step).toMatchObject({ lineId: "a", step: "xx_sale_vat" });
    expect(step.description).toBe(
      "XX: the importation is relieved, so importTax is zero. VAT on the sale is collected at checkout at the XX rate. Its base is the price of the goods and the shipping charged, plus what is charged at checkout. Lines x are not covered by XX scheme and carry import VAT.",
    );
  });
});

describe("reverse charge", () => {
  const params = ruleOf("gb-low-value", "sale_vat").reverseCharge;
  if (!params) throw new Error("gb-low-value has no reverse charge");
  const rc = params;
  const pattern = "^GB\\d{9}$";

  it("applies to a covered buyer type with a well-formed number, trimmed", () => {
    expect(reverseCharge(rc, "B2B", { vat_number: " GB123456789 " }, pattern)).toMatchObject({
      applies: true,
      buyerId: "GB123456789",
    });
    expect(reverseCharge(rc, "B2C", { vat_number: "GB123456789" }, pattern).applies).toBe(false);
    expect(reverseCharge(rc, "B2B", { vat_number: "GB123456789" }, undefined).applies).toBe(false);
  });

  it("says whether the number is missing or malformed", () => {
    const codes = (id: string | undefined) =>
      reverseChargeNotices(
        rc,
        reverseCharge(rc, "B2B", id === undefined ? undefined : { vat_number: id }, pattern),
        {
          iso2: "GB",
          pattern,
        },
      ).unknowns.map((u) => u.code);
    expect(codes(undefined)).toEqual(["GB_B2B_VAT_NUMBER_NOT_PROVIDED"]);
    expect(codes("  ")).toEqual(["GB_B2B_VAT_NUMBER_NOT_PROVIDED"]);
    expect(codes("DE123")).toEqual(["GB_B2B_VAT_NUMBER_INVALID"]);
    expect(codes("GB123456789")).toEqual([]);
  });
});

describe("origin preference", () => {
  const entry: Pick<TariffEntry, "mfnRatePct" | "ftaRates"> = {
    mfnRatePct: 5,
    ftaRates: {
      CH: { ratePct: 0, program: "XX-CH" },
      EU: { ratePct: 1, program: "XX-EU" },
      JP: { ratePct: 0, program: "XX-JP", effectiveFrom: "2027-01-01" },
      KR: { ratePct: 0, program: "XX-KR", shippedFrom: "KR" },
    },
  };
  const partyOf = (iso2: string) =>
    ["DE", "FR"].includes(iso2) ? "EU" : iso2 === "ZZ" ? null : iso2;
  const proofRule = OriginProofRuleSchema.parse({
    type: "origin_proof",
    id: "xx-ch",
    effectiveFrom: "2026-01-01",
    agreement: "XX-CH",
    covers: [{ tariffKey: "CH", originIndication: "CH" }],
    proof: {
      accepted: ["origin_declaration"],
      declarationText: "These products are of {origin} preferential origin.",
      conditions: ["A condition."],
      supplierDeclarationOnly: "Make out your own declaration.",
    },
    citation: "XX",
    sourceUrl: "https://example.org/xx",
  });
  const pref = (
    originCountry: string,
    shippedFrom: string,
    originProof: StatedProof = "unspecified",
    effectiveAt = "2026-12-09",
  ) =>
    preferenceFor(
      entry,
      { originCountry, originProof },
      { effectiveAt, shippedFrom, partyOf, originProofRules: [proofRule] },
    ).status;

  it("keys a preference by the origin or by its party", () => {
    expect(pref("CH", "CH")).toBe("applies");
    expect(pref("DE", "FR")).toBe("applies");
    expect(pref("ZZ", "ZZ")).toBe("none");
  });

  it("needs proof, direct transport, the shipping country named and the start date", () => {
    expect(pref("CH", "CH", "none")).toBe("no_proof");
    expect(
      preferenceFor(
        entry,
        { originCountry: "CH", originProof: undefined },
        { effectiveAt: "2026-12-09", shippedFrom: "CH", partyOf, originProofRules: [] },
      ).status,
    ).toBe("proof_unknown");
    expect(pref("DE", "CH")).toBe("indirect");
    expect(pref("KR", "CN")).toBe("none");
    expect(pref("JP", "JP")).toBe("none");
    expect(pref("JP", "JP", "unspecified", "2027-01-01")).toBe("applies");
  });

  it("applies only a proof that travels with the goods and that the rule data accepts", () => {
    expect(pref("CH", "CH", "origin_declaration")).toBe("applies");
    expect(pref("CH", "CH", "supplier_declaration")).toBe("supplier_declaration_only");
    expect(pref("CH", "CH", "movement_certificate")).toBe("proof_not_accepted");
    // No rule data for the preference: any proof that travels counts.
    expect(pref("DE", "FR", "movement_certificate")).toBe("applies");
  });

  it("takes the line's proof first, then its flag, then the request's", () => {
    expect(statedProof({ originProof: "none", preferentialOriginProof: true }, {})).toBe("none");
    expect(
      statedProof({ preferentialOriginProof: false }, { originProof: "origin_declaration" }),
    ).toBe("none");
    expect(
      statedProof({}, { originProof: "origin_declaration", preferentialOriginProof: false }),
    ).toBe("origin_declaration");
    expect(statedProof({}, { preferentialOriginProof: true })).toBe("unspecified");
    expect(statedProof({}, {})).toBeUndefined();
  });
});

describe("origin surcharges", () => {
  const rule = pack.calculation.flatMap((f) => f.rules).find((r) => r.type === "origin_surcharges");
  if (rule?.type !== "origin_surcharges") throw new Error("no origin_surcharges rule");
  const partyOf = (iso2: string) => (iso2 === "DE" ? "EU" : iso2);
  const notices = (effectiveAt: string, originCountry: string) =>
    surchargeNotices(
      rule,
      { effectiveAt, modelledFrom: "2026-07-24", jurisdiction: "US", partyOf },
      [{ id: "l1", originCountry }],
    ).unknowns.map((u) => u.code);

  it("notes the overlay's scope once it is in force, and proposals for named origins or parties", () => {
    expect(notices("2026-07-23", "DE")).toEqual([]);
    expect(notices("2026-12-02", "DE")).toEqual(["US_CH99_SCOPE"]);
    expect(notices("2026-12-03", "DE")).toEqual(["US_CH99_SCOPE", "US_SECTION301_PROPOSED"]);
    expect(notices("2026-12-03", "BR")).toEqual(["US_CH99_SCOPE"]);
  });
});

describe("the engine applies the catalogue, not country code", () => {
  it("quote.ts names no country, country code or regime", () => {
    const text = readFileSync(resolve(ROOT, "apps/api/src/customs/quote.ts"), "utf8");
    const countries = pack.vatAndDeMinimis.countries;
    const codes = [...Object.keys(countries), "EU", "UK"];
    const names = [...Object.values(countries).map((c) => c.name), "IOSS", "HMRC", "VATA", "Union"];
    const hits = [
      ...text.matchAll(new RegExp(`(?<![A-Za-z_])(${codes.join("|")})(?![A-Za-z_])`, "g")),
      ...text.matchAll(new RegExp(`\\b(${names.join("|")})\\b`, "g")),
    ].map((m) => m[0]);
    expect(hits).toEqual([]);
  });

  it("adds a country with an existing mechanism by data alone", () => {
    // Fictional data: VAT on the sale for Norwegian consignments up to NOK 3,000, with the
    // seller registered. Test data only, not a statement of Norwegian law.
    const file = CalculationFileSchema.parse({
      jurisdiction: "NO",
      label: "NO",
      appliesTo: { country: "NO" },
      rules: [
        {
          ...saleVatRule({
            id: "no-test",
            buyerTypes: ["B2C"],
            maxIntrinsicValue: { amount: 300000, currency: "NOK" },
            sellerRegistration: ruleOf("gb-low-value", "sale_vat").sellerRegistration,
          }),
          warnings: ruleOf("gb-low-value", "sale_vat").warnings,
        },
      ],
    });
    const testPack: RulePack = { ...pack, calculation: [...pack.calculation, file] };
    const req = (unit: number): QuoteRequest => ({
      asOf: "2026-12-09",
      origin: { country: "CN" },
      destination: { country: "NO" },
      incoterms: "DAP",
      buyerType: "B2C",
      currency: "NOK",
      preferentialOriginProof: true,
      gbSellerVatRegistered: true,
      items: [
        {
          id: "l1",
          hs6: "900410",
          originCountry: "CN",
          quantity: 1,
          unitPrice: { amount: unit, currency: "NOK" },
          taxMode: "net",
        },
      ],
    });
    const within = quoteLandedCost(req(300000), { rulePack: testPack });
    expect(within.totals.importTax.amount).toBe(0);
    expect(within.totals.salesVat.amount).toBe(75000);
    expect(within.trace.some((t) => t.step === "xx_sale_vat")).toBe(true);
    const above = quoteLandedCost(req(300001), { rulePack: testPack });
    expect(above.totals.salesVat.amount).toBe(0);
    expect(above.totals.importTax.amount).toBeGreaterThan(0);
    // The default data has no such rule.
    expect(quoteLandedCost(req(300000)).totals.salesVat.amount).toBe(0);
  });
});
