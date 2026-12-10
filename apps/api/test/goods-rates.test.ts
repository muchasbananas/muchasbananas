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
  | "rx_inserts"
  | "rx_sunglasses"
  | "contact_lenses";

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
  rx_sunglasses: {
    vertical: "eyewear",
    verticalAttrs: { category: "sunglasses", lensTint: "tinted", isPrescription: true },
  },
  // The eyewear vertical has no contact-lens category: a merchant sends the HS code.
  contact_lenses: { hs6: "900130", description: "Contact lenses" },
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
    rx_sunglasses: e,
    contact_lenses: e,
  };
}

/** The EU-27, the UK, Norway, Switzerland and Canada. */
const COUNTRIES = [
  "AT",
  "CA",
  "BE",
  "BG",
  "CH",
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
  "NO",
  "PL",
  "PT",
  "RO",
  "SE",
  "SI",
  "SK",
];

/** Countries with eyewear rules in rules/goods-rates; every other country is unmapped(). */
const MAPPED: Record<string, Record<Product, Expected>> = {
  // Annexes 1, 2 and 3 of the VAT Act, the lists of goods at the reduced rates on import, name no
  // spectacles, frames, lenses or contact lenses (headings 9001, 9003, 9004): the standard rate.
  AT: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // One rate (25%); no import exemption or zero rate covers eyewear, and the Tax Agency excludes
  // sales of spectacles and contact lenses from the health-care exemption.
  DK: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // General rate (25%): the reduced rates set by the Storting and the import exemptions in chapter
  // 7 of the VAT Act name no eyewear.
  NO: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // Annex 2 of the VAT Act, the list of goods at the reduced rate, names no spectacles, frames or
  // lenses (headings 9001, 9003, 9004): the standard rate, shown by an absence check.
  DE: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // Royal Decree No 20 lists no eyewear for a lower rate, and its item for aids for the visually
  // impaired excludes spectacle frames, lenses and contact lenses: the standard rate.
  BE: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // BOFiP lists spectacles at the standard rate and excludes spectacles and contact lenses from the
  // reduced rate for appliances for disabled persons.
  FR: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // 3% only for medical eyewear and corrective lenses, among medical appliances for disabled
  // persons: warn, never apply. Only sunglasses sent with isPrescription false are known to be
  // non-corrective, so plain sunglasses without the attribute get the generic warning.
  LU: {
    sunglasses: std(NE),
    rx_spectacles: std(COND, 3),
    frames: std(COND, 3),
    rx_lenses_clear: std(COND, 3),
    rx_lenses_tinted: std(COND, 3),
    plano_lenses: std(COND, 3),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 3),
    contact_lenses: std(COND, 3),
  },
  // 10% only for goods designed to alleviate a deficiency, for persons with one, and not under the
  // special import arrangement (art 167 bis): warn, never apply. "Las gafas" includes sunglasses;
  // loose lenses may be equipment for the visually impaired or excluded spare parts. Inserts: no rule.
  ES: {
    sunglasses: std(COND, 10),
    rx_spectacles: std(COND, 10),
    frames: std(COND, 10),
    rx_lenses_clear: std(COND, 10),
    rx_lenses_tinted: std(COND, 10),
    plano_lenses: std(COND, 10),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 10),
    contact_lenses: std(COND, 10),
  },
  // 6% for lenses for correcting vision on medical prescription, not under the special import
  // arrangement (art 18(8)); spectacles and contact lenses through their lenses. A line with only
  // HS 9001 50 may be such lenses. Lists I and II name no sunglasses or frames.
  PT: {
    sunglasses: std(),
    rx_spectacles: std(COND, 6),
    frames: std(),
    rx_lenses_clear: std(COND, 6),
    rx_lenses_tinted: std(COND, 6),
    plano_lenses: std(COND, 6),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 6),
    contact_lenses: std(COND, 6),
  },
  // Chapter 9 of the VAT Act, the reduced rates, names no spectacles, frames or lenses (an
  // absence check); supplies of spectacles and other vision aids are taxable even in health care.
  SE: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // Chapter 8 of the VAT Act, the tax rates, names no spectacles, frames or lenses: 25.5%.
  FI: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // 9% only for listed medical devices intended for the personal use of a disabled person, and
  // not under the import special arrangements (24%): warn, never apply. A line with only HS
  // 9001 50 may be such lenses, so it gets the warning too.
  EE: {
    sunglasses: std(COND, 9),
    rx_spectacles: std(COND, 9),
    frames: std(COND, 9),
    rx_lenses_clear: std(COND, 9),
    rx_lenses_tinted: std(COND, 9),
    plano_lenses: std(COND, 9),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 9),
    contact_lenses: std(COND, 9),
  },
  // 4% for aids for permanent functional impairments, which the Agenzia delle Entrate holds
  // corrective spectacles, graduated lenses and corrective contact lenses to be; never applied, as
  // imports under the EUR 150 special arrangements pay the ordinary rate (DPR 633/1972, to 2026).
  IT: {
    sunglasses: std(NE),
    rx_spectacles: std(COND, 4),
    frames: std(NE),
    rx_lenses_clear: std(COND, 4),
    rx_lenses_tinted: std(COND, 4),
    plano_lenses: std(COND, 4),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 4),
    contact_lenses: std(COND, 4),
  },
  // 5% on the CN codes in Eighth Schedule item 4 (9001 30, corrective 9001 40/50, 9004 90);
  // sunglasses and frames are not listed. Prescription sunglasses may be 9004 10 or 9004 90.
  MT: {
    sunglasses: std(),
    rx_spectacles: { rate: 5 },
    frames: std(),
    rx_lenses_clear: { rate: 5 },
    rx_lenses_tinted: { rate: 5 },
    plano_lenses: std(COND, 5),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 5),
    contact_lenses: { rate: 5 },
  },
  // Revenue lists spectacles, sunglasses, optical goods and contact lenses at the standard rate.
  IE: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // 8% (Annex 3 item 13) for medical devices under the MDR placed on the Polish market, whatever
  // their CN code, and not for imports under the EUR 150 special arrangements: warn, never apply.
  PL: {
    sunglasses: std(COND, 8),
    rx_spectacles: std(COND, 8),
    frames: std(COND, 8),
    rx_lenses_clear: std(COND, 8),
    rx_lenses_tinted: std(COND, 8),
    plano_lenses: std(COND, 8),
    rx_inserts: std(COND, 8),
    rx_sunglasses: std(COND, 8),
    contact_lenses: std(COND, 8),
  },
  // Annex 3 lists 9001 30, 9001 40, 9001 50, 9003 and 9004 at 12% only where the goods are
  // medical devices under the MDR: warn, never apply. Inserts are not mapped (heading unclear).
  CZ: {
    sunglasses: std(COND, 12),
    rx_spectacles: std(COND, 12),
    frames: std(COND, 12),
    rx_lenses_clear: std(COND, 12),
    rx_lenses_tinted: std(COND, 12),
    plano_lenses: std(COND, 12),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 12),
    contact_lenses: std(COND, 12),
  },
  // Annex 7 lists lenses (9001 30, 9001 40, 9001 50) at 5% by tariff code, but not for imports
  // under the EUR 150 special arrangements (§ 68cb): warn. 9003 and 9004 are not listed.
  SK: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(COND, 5),
    rx_lenses_tinted: std(COND, 5),
    plano_lenses: std(COND, 5),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(COND, 5),
  },
  // Corrective spectacles and contact lenses are not relieved from VAT; the tariff lists one VAT
  // measure, at the standard rate, on every code for sunglasses, frames and lenses.
  GB: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // 9% only for the special visual aids for the partially sighted designated under Table I item 31
  // (magnifier and filter spectacles, lenses), prescribed and individually fitted: warn, never
  // apply. Table I names no frames. Inserts: no rule.
  NL: {
    sunglasses: std(COND, 9),
    rx_spectacles: std(COND, 9),
    frames: std(),
    rx_lenses_clear: std(COND, 9),
    rx_lenses_tinted: std(COND, 9),
    plano_lenses: std(COND, 9),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 9),
    contact_lenses: std(COND, 9),
  },
  // Eyeglasses supplied under the authority of a prescription are zero-rated (ETA Sch VI Pt II
  // s 9), so their import is non-taxable (Sch VII s 6). These lines do not say isPrescription, so
  // the spectacles get the 0% as a warning only; prescription sunglasses get it; nothing else is mapped.
  CA: {
    sunglasses: std(NE),
    rx_spectacles: std(COND, 0),
    frames: std(NE),
    rx_lenses_clear: std(NE),
    rx_lenses_tinted: std(NE),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    // Prescription sunglasses state isPrescription, so the 0% applies.
    rx_sunglasses: { rate: 0 },
    contact_lenses: std(NE),
  },
  // 12% only for medical devices placed on the market under the registration rules and meant
  // solely for persons with a bodily function disorder; standard rate under the special
  // arrangements (EUR 150). Plano sunglasses: the Act's "medical devices" is not settled for them.
  LV: {
    sunglasses: std(NE),
    rx_spectacles: std(COND, 12),
    frames: std(COND, 12),
    rx_lenses_clear: std(COND, 12),
    rx_lenses_tinted: std(COND, 12),
    plano_lenses: std(COND, 12),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 12),
    contact_lenses: std(COND, 12),
  },
  // 5% only for reimbursed medical aids or technical aids for persons with disabilities; standard
  // rate under the special import VAT procedure. Plano sunglasses are left unevaluated.
  LT: {
    sunglasses: std(NE),
    rx_spectacles: std(COND, 5),
    frames: std(COND, 5),
    rx_lenses_clear: std(COND, 5),
    rx_lenses_tinted: std(COND, 5),
    plano_lenses: std(COND, 5),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 5),
    contact_lenses: std(COND, 5),
  },
  // The 2.6% list (MWSTG art 25(2)(a), applied to imports by art 55(2)) names no eyewear; its
  // "Medikamente" are medicinal products (MWSTV art 49): the standard rate, by an absence check.
  CH: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // Rules on the VAT Act, art 50(1) point 13: spectacles for correcting vision (9004 10 and 9004 90
  // codes), spectacle lenses (9001 40/50) and contact lenses (9001 30 00) at 9.5%; frames and plain
  // sunglasses are not listed. A line with only HS 9001 50 may be such lenses: warning.
  SI: {
    sunglasses: std(),
    rx_spectacles: { rate: 9.5 },
    frames: std(),
    rx_lenses_clear: { rate: 9.5 },
    rx_lenses_tinted: { rate: 9.5 },
    plano_lenses: std(COND, 9.5),
    rx_inserts: std(NE),
    rx_sunglasses: { rate: 9.5 },
    contact_lenses: { rate: 9.5 },
  },
  // 5% only for aids prescribed by the HZZO general act for the personal use of disabled persons,
  // and not under the import special arrangements (25%): warn, never apply. Plain sunglasses: not
  // evaluated.
  HR: {
    sunglasses: std(NE),
    rx_spectacles: std(COND, 5),
    frames: std(COND, 5),
    rx_lenses_clear: std(COND, 5),
    rx_lenses_tinted: std(COND, 5),
    plano_lenses: std(COND, 5),
    rx_inserts: std(NE),
    rx_sunglasses: std(COND, 5),
    contact_lenses: std(COND, 5),
  },
  // Annexes 3, 3/A and 3/B list no goods of headings 9001, 9003 or 9004 (only telescopic
  // spectacles, a low-vision aid): the standard rate, shown by an absence check.
  HU: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // Annex III of the VAT Code, the list of goods at the reduced rates, names no spectacles, frames
  // or lenses; its item on aids for a defect or disability is limited to CN EX 9021: standard rate.
  GR: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
  },
  // The NRA lists the 9% goods under art 66a of the VAT Act (accommodation, books, baby food and
  // nappies): no eyewear, so the standard rate.
  BG: {
    sunglasses: std(),
    rx_spectacles: std(),
    frames: std(),
    rx_lenses_clear: std(),
    rx_lenses_tinted: std(),
    plano_lenses: std(NE),
    rx_inserts: std(NE),
    rx_sunglasses: std(),
    contact_lenses: std(),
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
