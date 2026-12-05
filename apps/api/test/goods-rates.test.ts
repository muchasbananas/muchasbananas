/**
 * Goods-rate rules (rules/goods-rates): consistency of each rule with the claims that prove it,
 * and the rate or warning the quote engine gives for each eyewear product in each country.
 */
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { GOODS_RATE_EVIDENCE, goodsRatesPageUrl } from "../src/customs/goods-rates.js";
import { quoteLandedCost } from "../src/customs/quote.js";
import { loadDefaultRulePack } from "../src/customs/rulepack.js";
import type { QuoteItemInput } from "../src/customs/schemas.js";

const ROOT = resolve(import.meta.dirname, "../../..");
const pack = loadDefaultRulePack();

describe("goods-rate rules", () => {
  it("loads every file in rules/goods-rates", () => {
    const files = readdirSync(resolve(ROOT, "rules/goods-rates")).filter((f) =>
      f.endsWith(".json"),
    );
    expect(Object.keys(GOODS_RATE_EVIDENCE).sort()).toEqual(
      files.map((f) => f.replace(".json", "")).sort(),
    );
    expect(Object.keys(pack.goodsRates).sort()).toEqual(Object.keys(GOODS_RATE_EVIDENCE).sort());
  });

  for (const doc of Object.values(GOODS_RATE_EVIDENCE)) {
    const country = pack.vatAndDeMinimis.countries[doc.country];
    describe(doc.country, () => {
      it("is a country in the overlay, and its rule ids name it", () => {
        expect(country).toBeDefined();
        for (const rule of doc.rules) expect(rule.id.startsWith(`${doc.country}.`)).toBe(true);
        expect(new Set(doc.rules.map((r) => r.id)).size).toBe(doc.rules.length);
      });

      for (const rule of doc.rules) {
        it(`${rule.id}: links fact claims that bind its goods and rate`, () => {
          const linked = rule.claims.map((id) => doc.claims[id]);
          for (const [i, claim] of linked.entries()) {
            expect(claim, `${rule.claims[i]} is not defined`).toBeDefined();
            expect(claim?.kind, `${rule.claims[i]} must be a fact`).toBe("fact");
          }
          const bound = linked.flatMap((c) => c?.binds.map((b) => b.path) ?? []);
          expect(bound).toContain(`rules[id=${rule.id}].ratePct`);
          expect(bound).toContain(`rules[id=${rule.id}].goods`);
          if (rule.condition) expect(bound).toContain(`rules[id=${rule.id}].condition`);
        });

        it(`${rule.id}: a standard rule states the standard rate; a lower rate is lower`, () => {
          if (rule.kind === "standard") expect(rule.ratePct).toBe(country?.standardRatePct);
          else expect(rule.ratePct).toBeLessThan(country?.standardRatePct ?? 0);
        });

        it(`${rule.id}: the page shows the goods codes the quote matches`, () => {
          const cell = doc.claims[`${rule.id}.match`];
          expect(cell?.kind, `${rule.id}.match must be a policy claim`).toBe("policy");
          expect(doc.tables.some((t) => t.rows.some((r) => r.includes(`${rule.id}.match`)))).toBe(
            true,
          );
          for (const p of rule.hsPrefixes) expect(cell?.display).toContain(`HS ${p}`);
          for (const set of rule.vertical?.anyOf ?? []) {
            for (const values of Object.values(set)) {
              for (const v of values) expect(cell?.display).toContain(String(v));
            }
          }
        });
      }
    });
  }

  it("links trace steps to the claims on the goods-rates page", () => {
    for (const doc of Object.values(GOODS_RATE_EVIDENCE)) {
      expect(goodsRatesPageUrl(doc.country)).toBe(
        `https://muchasbananas.com/customs/goods-rates/${doc.country.toLowerCase()}`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Product × country: the rate the quote charges, and the warning it gives.
// ---------------------------------------------------------------------------

type Product =
  | "sunglasses"
  | "rx_spectacles"
  | "frames"
  | "rx_lenses_clear"
  | "rx_lenses_tinted"
  | "plano_lenses"
  | "rx_inserts";

const PRODUCTS: Record<
  Product,
  Omit<QuoteItemInput, "id" | "quantity" | "unitPrice" | "taxMode">
> = {
  sunglasses: {
    vertical: "eyewear",
    verticalAttrs: { category: "sunglasses", lensTint: "tinted" },
  },
  rx_spectacles: { vertical: "eyewear", verticalAttrs: { category: "rx_spectacles" } },
  frames: { vertical: "eyewear", verticalAttrs: { category: "frames_only" } },
  rx_lenses_clear: {
    vertical: "eyewear",
    verticalAttrs: { category: "rx_lenses", lensTint: "clear" },
  },
  rx_lenses_tinted: {
    vertical: "eyewear",
    verticalAttrs: { category: "rx_lenses", lensTint: "tinted" },
  },
  // The eyewear vertical has no plano-lens category: a merchant sends the HS code.
  plano_lenses: { hs6: "900150", description: "Replacement plano lenses" },
  rx_inserts: { vertical: "eyewear", verticalAttrs: { category: "rx_inserts" } },
};

/**
 * Expected outcome: the rate charged, and the warning code (if any).
 * "std" is the country's standard rate. NOT_EVALUATED: no rule covers these goods.
 */
type Expected = {
  rate: number | "std";
  warning?: "REDUCED_VAT_RATE_NOT_EVALUATED" | "REDUCED_VAT_RATE_CONDITIONAL";
  /** For a conditional warning: the lower rate it names. */
  mayBe?: number;
};
const std = (warning?: Expected["warning"], mayBe?: number): Expected => ({
  rate: "std",
  ...(warning && { warning }),
  ...(mayBe !== undefined && { mayBe }),
});
const NE = "REDUCED_VAT_RATE_NOT_EVALUATED" as const;
const COND = "REDUCED_VAT_RATE_CONDITIONAL" as const;

/**
 * Countries with no eyewear rule: every product is charged the standard rate, with the generic
 * warning where the country has reduced rates for imported goods.
 */
function unmapped(country: string): Record<Product, Expected> {
  const reduced = pack.vatAndDeMinimis.countries[country]?.reducedRates ?? [];
  const e = std(reduced.some((r) => r.appliesToImportGoods) ? NE : undefined);
  return {
    sunglasses: e,
    rx_spectacles: e,
    frames: e,
    rx_lenses_clear: e,
    rx_lenses_tinted: e,
    plano_lenses: e,
    rx_inserts: e,
  };
}

/** The EU-27 and the UK. */
const COUNTRIES = [
  "AT",
  "BE",
  "BG",
  "CY",
  "CZ",
  "DE",
  "DK",
  "EE",
  "ES",
  "FI",
  "FR",
  "GB",
  "GR",
  "HR",
  "HU",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SE",
  "SI",
  "SK",
];

/** Countries with eyewear rules in rules/goods-rates; every other country is unmapped(). */
const MAPPED: Record<string, Record<Product, Expected>> = {
  // 10% only for goods designed to alleviate a deficiency, for persons with one: warn, never apply.
  // Loose lenses and inserts are not named in the annex (spare parts are excluded).
  ES: {
    sunglasses: std(NE),
    rx_spectacles: std(COND, 10),
    frames: std(COND, 10),
    rx_lenses_clear: std(NE),
    rx_lenses_tinted: std(NE),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
  },
  // 6% for lenses for correcting vision on medical prescription. A line with only HS 9001 50 may
  // be such lenses, so it gets the warning too.
  PT: {
    sunglasses: std(NE),
    rx_spectacles: std(NE),
    frames: std(NE),
    rx_lenses_clear: std(COND, 6),
    rx_lenses_tinted: std(COND, 6),
    plano_lenses: std(COND, 6),
    rx_inserts: std(NE),
  },
  // Revenue lists spectacles, sunglasses and optical goods at the standard rate.
  IE: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
  },
  // Corrective spectacles are not relieved from VAT.
  GB: {
    sunglasses: std(NE),
    rx_spectacles: std(),
    frames: std(NE),
    rx_lenses_clear: std(NE),
    rx_lenses_tinted: std(NE),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
  },
};

export const EXPECTED: Record<string, Record<Product, Expected>> = Object.fromEntries(
  COUNTRIES.map((c) => [c, MAPPED[c] ?? unmapped(c)]),
);

it("covers every country with goods-rate rules", () => {
  for (const c of Object.keys(GOODS_RATE_EVIDENCE)) expect(MAPPED[c], c).toBeDefined();
});

function quoteOne(country: string, product: Product) {
  return quoteLandedCost({
    asOf: "2026-12-05",
    origin: { country: "US" },
    destination: { country },
    incoterms: "DDP",
    buyerType: "B2C",
    currency: "EUR",
    euIossImport: false,
    preferentialOriginProof: false,
    items: [
      {
        id: "l1",
        quantity: 1,
        unitPrice: { amount: 50000, currency: "EUR" },
        taxMode: "net",
        ...PRODUCTS[product],
      },
    ],
  });
}

describe("eyewear import VAT per country (product × country)", () => {
  for (const [country, row] of Object.entries(EXPECTED)) {
    for (const [product, want] of Object.entries(row) as [Product, Expected][]) {
      it(`${country} ${product}: ${want.rate === "std" ? "standard rate" : `${want.rate}%`}${want.warning ? ` + ${want.warning}` : ""}`, () => {
        const res = quoteOne(country, product);
        const standard = pack.vatAndDeMinimis.countries[country]?.standardRatePct;
        expect(res.lines[0]?.importTaxRatePct).toBe(want.rate === "std" ? standard : want.rate);
        const codes = res.unknowns.map((u) => u.code).filter((c) => c === NE || c === COND);
        expect(codes).toEqual(want.warning ? [want.warning] : []);
        if (want.mayBe !== undefined) {
          const msg = res.unknowns.find((u) => u.code === COND)?.message ?? "";
          expect(msg).toContain(`${want.mayBe}% on`);
        }
        const step = res.trace.find(
          (t) => t.step === "goods_rate_applied" || t.step === "goods_rate_standard",
        );
        if (want.rate !== "std" || (!want.warning && step)) {
          expect(step?.claims?.length).toBeGreaterThan(0);
          expect(step?.sourceUrl).toBe(step?.claims?.[0]?.url);
          expect(step?.verification).toBeUndefined();
        }
      });
    }
  }
});
