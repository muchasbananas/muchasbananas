/**
 * Eyewear duty by product, destination and origin (issue #36). Every expected rate is written out
 * here from the tariff sources (rules/evidence/tariffs), not read back from the rule data, so a
 * data change that moves a duty fails this test.
 */
import { describe, expect, it } from "vitest";
import { quoteLandedCost } from "../src/customs/quote.js";
import type { QuoteRequest } from "../src/customs/schemas.js";

type Dest = "DE" | "GB" | "US";
/** CH, an EU member state (any gives the same result; DE stands for all), CN, and another origin. */
type Origin = "CH" | "DE" | "CN" | "IS";

interface Product {
  name: string;
  attrs: Record<string, unknown>;
  /** Candidate codes per tariff, then the column/third-country rate of each, in the same order. */
  codes: Record<Dest, string[]>;
  mfn: Record<Dest, number[]>;
}

const PRODUCTS: Product[] = [
  {
    name: "sunglasses, plastic lenses not optically worked",
    attrs: { category: "sunglasses", lensMaterial: "plastic", lensOpticallyWorked: false },
    codes: { DE: ["9004109100"], GB: ["9004109100"], US: ["9004100000"] },
    mfn: { DE: [2.9], GB: [2], US: [2] },
  },
  {
    name: "sunglasses, lenses optically worked",
    attrs: { category: "sunglasses", lensMaterial: "plastic", lensOpticallyWorked: true },
    codes: { DE: ["9004101000"], GB: ["9004101000"], US: ["9004100000"] },
    mfn: { DE: [2.9], GB: [2], US: [2] },
  },
  {
    name: "prescription sunglasses",
    attrs: { category: "sunglasses", isPrescription: true, lensMaterial: "plastic" },
    codes: {
      DE: ["9004101000", "9004901000"],
      GB: ["9004101000", "9004901000"],
      US: ["9004100000"],
    },
    mfn: { DE: [2.9, 2.9], GB: [2, 2], US: [2] },
  },
  {
    name: "prescription spectacles, plastic lenses",
    attrs: { category: "rx_spectacles", lensMaterial: "polycarbonate" },
    codes: { DE: ["9004901000"], GB: ["9004901000"], US: ["9004900090"] },
    mfn: { DE: [2.9], GB: [2], US: [2.5] },
  },
  {
    name: "frames of plastics",
    attrs: { category: "frames_only", frameMaterial: "plastic" },
    codes: { DE: ["9003110000"], GB: ["9003110000"], US: ["9003110000"] },
    mfn: { DE: [2.2], GB: [0], US: [2.5] },
  },
  {
    name: "frames of base metal",
    attrs: { category: "frames_only", frameMaterial: "metal" },
    codes: { DE: ["9003190040"], GB: ["9003190040"], US: ["9003190000"] },
    mfn: { DE: [2.2], GB: [0], US: [0] },
  },
  {
    name: "replacement prescription lenses, plastic, single vision",
    attrs: { category: "rx_lenses", lensMaterial: "plastic", lensDesign: "single_vision" },
    codes: { DE: ["9001504190"], GB: ["9001504190"], US: ["9001500000"] },
    mfn: { DE: [2.9], GB: [2], US: [2] },
  },
  {
    name: "replacement prescription lenses, tinted plastic, multifocal",
    attrs: {
      category: "rx_lenses",
      lensMaterial: "plastic",
      lensTint: "tinted",
      lensDesign: "multifocal",
    },
    codes: { DE: ["9001504990"], GB: ["9001504990"], US: ["9001500000"] },
    mfn: { DE: [2.9], GB: [2], US: [2] },
  },
  {
    name: "replacement prescription lenses, glass, multifocal",
    attrs: { category: "rx_lenses", lensMaterial: "glass", lensDesign: "multifocal" },
    codes: { DE: ["9001404900"], GB: ["9001404900"], US: ["9001400000"] },
    mfn: { DE: [2.9], GB: [2], US: [2] },
  },
  {
    name: "plano lenses, clear plastic",
    attrs: { category: "plano_lenses", lensMaterial: "plastic", lensTint: "clear" },
    codes: { DE: ["9001502000", "9004901000"], GB: ["9001502000"], US: ["9001500000"] },
    mfn: { DE: [2.9, 2.9], GB: [2], US: [2] },
  },
  {
    name: "plano lenses, tinted glass, optically worked",
    attrs: {
      category: "plano_lenses",
      lensMaterial: "glass",
      lensTint: "tinted",
      lensOpticallyWorked: true,
    },
    codes: { DE: ["9001402000"], GB: ["9001402000"], US: ["9001400000"] },
    mfn: { DE: [2.9], GB: [2], US: [2] },
  },
  {
    name: "prescription insert with lenses, plastic frame",
    attrs: {
      category: "rx_inserts",
      insertHasLenses: true,
      lensMaterial: "plastic",
      frameMaterial: "plastic",
    },
    codes: {
      DE: ["9004901000", "9003110000"],
      GB: ["9004901000", "9003110000"],
      US: ["9004900090", "9003900000"],
    },
    mfn: { DE: [2.9, 2.2], GB: [2, 0], US: [2.5, 2.5] },
  },
  {
    name: "prescription insert without lenses, plastic frame",
    attrs: { category: "rx_inserts", insertHasLenses: false, frameMaterial: "plastic" },
    codes: {
      DE: ["9003110000", "9003900090"],
      GB: ["9003110000", "9003900090"],
      US: ["9003110000", "9003900000"],
    },
    mfn: { DE: [2.2, 2.2], GB: [0, 0], US: [2.5, 2.5] },
  },
];

const CURRENCY: Record<Dest, "EUR" | "GBP" | "USD"> = { DE: "EUR", GB: "GBP", US: "USD" };

/** One item of 1000.00, no shipping, a business buyer (no low-value rules), shipped from CH. */
function quote(
  product: Product,
  dest: Dest,
  origin: Origin,
  overrides: Partial<QuoteRequest> = {},
) {
  const currency = CURRENCY[dest];
  return quoteLandedCost({
    asOf: "2026-12-05",
    origin: { country: "CH" },
    destination: { country: dest },
    incoterms: "DDP",
    buyerType: "B2B",
    currency,
    preferentialOriginProof: true,
    items: [
      {
        id: "l",
        originCountry: origin,
        quantity: 1,
        unitPrice: { amount: 100000, currency },
        taxMode: "net",
        vertical: "eyewear",
        verticalAttrs: product.attrs,
      },
    ],
    ...overrides,
  });
}

/**
 * The rates of each candidate code: the rule as the sources state it.
 * - EU: Switzerland 0 % with proof (tariff preference); EU origin re-imported from Switzerland
 *   0 % (SWITZ 1007); others the third country duty.
 * - GB: Switzerland 0 % with proof; EU origin shipped from Switzerland may claim the TCA 0 %
 *   only under its non-alteration rule, so the quote charges the third country duty and returns
 *   0 % as the low end; others the third country duty.
 * - US: CH all-in 12.5 %, EU all-in 10 %, CN column 1 + 12.5 % + 7.5 %, IS column 1.
 */
function expected(product: Product, dest: Dest, origin: Origin) {
  const mfn = product.mfn[dest];
  const rates = mfn.map((m): { high: number; low: number } => {
    if (dest === "DE")
      return origin === "CH" || origin === "DE" ? { high: 0, low: 0 } : { high: m, low: m };
    if (dest === "GB") {
      if (origin === "CH") return { high: 0, low: 0 };
      if (origin === "DE") return { high: m, low: 0 };
      return { high: m, low: m };
    }
    const us = { CH: Math.max(m, 12.5), DE: Math.max(m, 10), CN: m + 20, IS: m }[origin];
    return { high: us, low: us };
  });
  const high = Math.max(...rates.map((r) => r.high));
  const low = Math.min(...rates.map((r) => r.low));
  return { rate: high, duty: Math.round(high * 1000), min: Math.round(low * 1000) };
}

describe("eyewear duty matrix (product x destination x origin)", () => {
  for (const product of PRODUCTS) {
    for (const dest of ["DE", "GB", "US"] as const) {
      for (const origin of ["CH", "DE", "CN", "IS"] as const) {
        it(`${product.name} to ${dest}, origin ${origin}`, () => {
          const res = quote(product, dest, origin);
          const line = res.lines[0];
          const want = expected(product, dest, origin);
          const codes = product.codes[dest];
          expect(line?.dutyRatePct).toBe(want.rate);
          expect(line?.duty.amount).toBe(want.duty);
          if (want.min < want.duty) {
            expect(line?.dutyRange?.min.amount).toBe(want.min);
            expect(line?.dutyRange?.max.amount).toBe(want.duty);
          } else {
            expect(line?.dutyRange).toBeUndefined();
          }
          if (codes.length > 1) {
            expect(line?.candidateCodes).toEqual(codes);
            expect(line?.nationalCode).toBeNull();
            const unclear = res.unknowns.find((u) => u.code === "CLASSIFICATION_UNCLEAR");
            for (const c of codes) expect(unclear?.message).toContain(c);
          } else {
            expect(line?.nationalCode).toBe(codes[0]);
          }
          expect(res.unknowns.filter((u) => u.severity === "blocking")).toEqual([]);
        });
      }
    }
  }

  it("names the rulings behind an unclear classification", () => {
    const insert = PRODUCTS.find((p) => p.name.startsWith("prescription insert with")) as Product;
    const res = quote(insert, "DE", "CN");
    const unclear = res.unknowns.find((u) => u.code === "CLASSIFICATION_UNCLEAR");
    expect(unclear?.message).toMatch(/DEBTI30815\/24-1/);
    expect(unclear?.message).toMatch(/NY N334394/);
    // 2.9 % on 9004 90 10, 2.2 % on 9003 11: the range, charging the highest.
    expect(res.lines[0]?.dutyRange?.min.amount).toBe(2200);
    expect(res.lines[0]?.dutyRange?.max.amount).toBe(2900);
    expect(res.trace.some((t) => t.step === "tariff_classification_range")).toBe(true);
  });

  it("charges the third country duty without proof of origin, and says what it would take", () => {
    const sun = PRODUCTS[0] as Product;
    const res = quote(sun, "DE", "CH", { preferentialOriginProof: false });
    expect(res.lines[0]?.dutyRatePct).toBe(2.9);
    const u = res.unknowns.find((x) => x.code === "PREFERENCE_NOT_CLAIMED");
    expect(u?.message).toMatch(/EUR\.1/);
    // A per-line proof overrides the request.
    const withProof = quoteLandedCost({
      ...(QuoteBase(sun, "DE", "CH") as QuoteRequest),
      preferentialOriginProof: false,
      items: [
        {
          ...(QuoteBase(sun, "DE", "CH").items[0] as QuoteRequest["items"][number]),
          preferentialOriginProof: true,
        },
      ],
    });
    expect(withProof.lines[0]?.dutyRatePct).toBe(0);
  });

  it("grants SWITZ 1007 only to EU-origin goods shipped from Switzerland", () => {
    const sun = PRODUCTS[0] as Product;
    const fromCh = quote(sun, "DE", "DE");
    expect(fromCh.lines[0]?.dutyRatePct).toBe(0);
    expect(fromCh.trace.find((t) => t.step === "tariff_fta")?.description).toMatch(/SWITZ 1007/);
    const fromUs = quote(sun, "DE", "DE", { origin: { country: "US" } });
    expect(fromUs.lines[0]?.dutyRatePct).toBe(2.9);
  });

  it("accepts a declared national code and refuses one the rule pack has not verified", () => {
    const req = (nationalCode: string) =>
      quoteLandedCost({
        asOf: "2026-12-05",
        origin: { country: "CH" },
        destination: { country: "DE" },
        incoterms: "DDP",
        buyerType: "B2B",
        currency: "EUR",
        preferentialOriginProof: true,
        items: [
          {
            id: "l",
            nationalCode,
            originCountry: "CN",
            quantity: 1,
            unitPrice: { amount: 100000, currency: "EUR" },
            taxMode: "net",
          },
        ],
      });
    const ok = req("9004.10.91.00");
    expect(ok.lines[0]?.nationalCode).toBe("9004109100");
    expect(ok.lines[0]?.dutyRatePct).toBe(2.9);
    // 9001 50 41 00 is not a declarable code (suffix 40 and 90 lines are).
    const removed = req("9001504100");
    expect(removed.lines[0]?.dutyRatePct).toBeNull();
    expect(removed.unknowns.find((u) => u.code === "NATIONAL_CODE_NOT_LOADED")?.severity).toBe(
      "blocking",
    );
  });

  // A lens supplier declares corrective lenses under 9001 50 80 ("not finished on both sides").
  // The rule pack must load that code, and its glass counterpart, at the heading's rates.
  it("prices the 'other' corrective lens codes 9001 40 80 and 9001 50 80 at the heading's rates", () => {
    const req = (dest: "DE" | "GB", nationalCode: string, originCountry: string, proof: boolean) =>
      quoteLandedCost({
        asOf: "2026-12-09",
        origin: { country: "CH" },
        destination: { country: dest },
        incoterms: "DDP",
        buyerType: "B2B",
        currency: "EUR",
        preferentialOriginProof: proof,
        items: [
          {
            id: "l",
            nationalCode,
            originCountry,
            quantity: 1,
            unitPrice: { amount: 100000, currency: "EUR" },
            taxMode: "net",
          },
        ],
      });
    const cases: [dest: "DE" | "GB", code: string, mfn: number][] = [
      ["DE", "9001408000", 2.9],
      ["DE", "9001508090", 2.9],
      ["GB", "9001408000", 2],
      ["GB", "9001508090", 2],
    ];
    for (const [dest, code, mfn] of cases) {
      const noProof = req(dest, code, "CH", false);
      expect(noProof.lines[0]?.nationalCode).toBe(code);
      expect(noProof.lines[0]?.dutyRatePct).toBe(mfn);
      expect(noProof.unknowns.find((u) => u.code === "NATIONAL_CODE_NOT_LOADED")).toBeUndefined();
      expect(req(dest, code, "CH", true).lines[0]?.dutyRatePct).toBe(0);
    }
    // EU-origin lenses re-exported from Switzerland: SWITZ 1007 in the EU. The UK grants the TCA
    // preference only under its non-alteration condition, so it quotes the MFN rate and says why.
    expect(req("DE", "9001508090", "CZ", true).lines[0]?.dutyRatePct).toBe(0);
    const gbIndirect = req("GB", "9001508090", "CZ", true);
    expect(gbIndirect.lines[0]?.dutyRatePct).toBe(2);
    expect(gbIndirect.unknowns.map((u) => u.code)).toContain("PREFERENCE_INDIRECT_SHIPMENT");
    // 9001 50 80 30 (semi-finished blanks for lens manufacture) is not loaded.
    expect(
      req("DE", "9001508030", "CH", false).unknowns.find(
        (u) => u.code === "NATIONAL_CODE_NOT_LOADED",
      ),
    ).toBeDefined();
  });

  // Canada's Customs Tariff has no 9001.50.00.00: finished lenses are 9001.50.90.00 (2 % MFN),
  // and the other spectacles line is 9004.90.90.90 (5 %). Both are free under the
  // Switzerland–Liechtenstein Tariff (CBSA, Customs Tariff 2026, chapter 90).
  it("prices Canadian corrective lenses and spectacles from Switzerland on their declarable lines", () => {
    const ca = (hs6: string, proof: boolean) =>
      quoteLandedCost({
        asOf: "2026-12-09",
        origin: { country: "CH" },
        destination: { country: "CA", region: "ON" },
        incoterms: "DDP",
        buyerType: "B2C",
        currency: "CAD",
        preferentialOriginProof: proof,
        items: [
          {
            id: "l",
            hs6,
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 30000, currency: "CAD" },
            taxMode: "net",
          },
        ],
      }).lines[0];
    expect(ca("900150", false)?.nationalCode).toBe("9001.50.90.00");
    expect(ca("900150", false)?.dutyRatePct).toBe(2);
    expect(ca("900150", true)?.dutyRatePct).toBe(0);
    expect(ca("900490", false)?.nationalCode).toBe("9004.90.90.90");
    expect(ca("900490", false)?.dutyRatePct).toBe(5);
  });

  it("links each duty step to its tariff claims, unverified only where a value is not evidenced", () => {
    const sun = PRODUCTS[0] as Product;
    const us = quote(sun, "US", "CH");
    const allIn = us.trace.find((t) => t.step === "us_ch99_all_in");
    expect(allIn?.claims?.map((c) => c.id)).toEqual(["US.us-301-n52-ch", "US.n52.scope"]);
    expect(allIn?.verification).toBeUndefined();
    const mfn = us.trace.find((t) => t.step === "tariff_mfn");
    expect(mfn?.claims?.map((c) => c.id)).toEqual(["US.900410.mfn"]);
    // A preference kept from the earlier data is not evidenced: the step says so.
    const jp = quote(sun, "DE", "CH", {
      origin: { country: "JP" },
      items: [
        {
          ...(QuoteBase(sun, "DE", "CH").items[0] as QuoteRequest["items"][number]),
          originCountry: "JP",
        },
      ],
    });
    const fta = jp.trace.find((t) => t.step === "tariff_fta");
    expect(fta?.verification).toBe("unverified");
  });
});

/** The request quote() sends, for tests that change one field of it. */
function QuoteBase(product: Product, dest: Dest, origin: Origin) {
  const currency = CURRENCY[dest];
  return {
    asOf: "2026-12-05",
    origin: { country: "CH" },
    destination: { country: dest },
    incoterms: "DDP" as const,
    buyerType: "B2B" as const,
    currency,
    preferentialOriginProof: true,
    items: [
      {
        id: "l",
        originCountry: origin,
        quantity: 1,
        unitPrice: { amount: 100000, currency },
        taxMode: "net" as const,
        vertical: "eyewear",
        verticalAttrs: product.attrs,
      },
    ],
  };
}

describe("US Chapter 99 by date (bitemporal)", () => {
  const at = (asOf: string, originCountry = "CH") =>
    quoteLandedCost({
      asOf,
      origin: { country: "CH" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2B",
      preferentialOriginProof: false,
      currency: "USD",
      items: [
        {
          id: "l",
          hs6: "900410",
          originCountry,
          quantity: 1,
          unitPrice: { amount: 100000, currency: "USD" },
          taxMode: "net",
        },
      ],
    });
  const notModelled = (asOf: string) =>
    at(asOf).unknowns.find((u) => u.code === "US_CH99_NOT_MODELLED")?.message ?? "";

  it("returns unknown under IEEPA, until 19 February 2026", () => {
    expect(at("2026-02-19").lines[0]?.dutyRatePct).toBeNull();
    expect(notModelled("2026-02-19")).toMatch(/IEEPA duties applied/);
  });

  it("returns unknown under the Section 122 surcharge, 20 February to 23 July 2026", () => {
    for (const d of ["2026-02-20", "2026-07-23"]) {
      expect(at(d).lines[0]?.dutyRatePct).toBeNull();
      expect(notModelled(d)).toMatch(/Section 122/);
    }
  });

  it("returns unknown from 24 July 2026 until the first evidenced tariff release", () => {
    for (const d of ["2026-07-24", "2026-11-09"]) {
      const res = at(d);
      expect(res.lines[0]?.dutyRatePct).toBeNull();
      expect(notModelled(d)).toBe("");
      expect(res.unknowns.map((u) => u.code)).toContain("MISSING_TARIFF_CELL");
    }
  });

  it("prices from 10 November 2026 (HTSUS Revision 23)", () => {
    expect(at("2026-11-10").lines[0]?.dutyRatePct).toBe(12.5);
    expect(at("2026-11-10", "CN").lines[0]?.dutyRatePct).toBe(22);
  });

  it("warns about the 3 December 2026 proposals without applying them", () => {
    const res = at("2026-12-05");
    const p = res.unknowns.find((u) => u.code === "US_SECTION301_PROPOSED");
    expect(p?.severity).toBe("warning");
    expect(p?.message).toMatch(/net of MFN rates and existing Section 301 tariffs/);
    expect(res.lines[0]?.dutyRatePct).toBe(12.5);
    expect(at("2026-12-02").unknowns.some((u) => u.code === "US_SECTION301_PROPOSED")).toBe(false);
  });
});
