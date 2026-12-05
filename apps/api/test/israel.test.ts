import { describe, expect, it } from "vitest";
import { linkResponseToClaims } from "../src/customs/evidence-pack.js";
import { quoteLandedCost } from "../src/customs/quote.js";
import { evaluateShipmentRequirements } from "../src/customs/requirements.js";
import { type QuoteRequest, QuoteRequestSchema } from "../src/customs/schemas.js";

/**
 * Israel's personal-import reliefs (rules/evidence/claims/IL.json): up to USD 75 no import taxes;
 * up to USD 500 no customs duty, VAT due; both tested on the goods' value without separately
 * charged shipping, for own use only, excluding tobacco, alcohol and e-cigarettes.
 */
function ilQuote(unitMinor: number, over: Partial<QuoteRequest> & { hs6?: string } = {}) {
  const { hs6 = "610910", ...rest } = over;
  return quoteLandedCost({
    asOf: "2026-12-05",
    origin: { country: "US" },
    destination: { country: "IL" },
    incoterms: "DAP",
    buyerType: "B2C",
    currency: "USD",
    shipping: { amount: 2000, currency: "USD" },
    items: [
      {
        id: "line_1",
        hs6,
        originCountry: "US",
        quantity: 1,
        unitPrice: { amount: unitMinor, currency: rest.currency ?? "USD" },
        taxMode: "net",
      },
    ],
    ...rest,
  } as QuoteRequest);
}
const codes = (res: ReturnType<typeof quoteLandedCost>) => res.unknowns.map((u) => u.code);

describe("Israel personal-import thresholds", () => {
  it("exempts a USD 75.00 consignment from duty and VAT and warns about split consignments", () => {
    const res = ilQuote(7500);
    expect(res.totals.importTax.amount).toBe(0);
    expect(res.totals.duty.amount).toBe(0);
    expect(res.lines[0]?.dutyMethod).toBe("de_minimis_relief");
    expect(res.trace.map((t) => t.step)).toEqual(
      expect.arrayContaining(["duty_de_minimis", "vat_de_minimis"]),
    );
    expect(codes(res)).toContain("SPLIT_CONSIGNMENT_NOT_EVALUATED");
    // Inside USD 75 every import tax is exempt, purchase tax included.
    expect(codes(res)).not.toContain("OTHER_IMPORT_TAXES_NOT_EVALUATED");
  });

  it("charges 18% VAT on goods plus shipping at USD 75.01, still without duty", () => {
    const res = ilQuote(7501);
    // 18% of (75.01 + 20.00 shipping) = 17.1018
    expect(res.totals.importTax.amount).toBe(1710);
    expect(res.totals.duty.amount).toBe(0);
    expect(res.lines[0]?.dutyMethod).toBe("de_minimis_relief");
    expect(res.trace.map((t) => t.step)).not.toContain("vat_de_minimis");
    expect(codes(res)).toEqual(
      expect.arrayContaining([
        "SPLIT_CONSIGNMENT_NOT_EVALUATED",
        "OTHER_IMPORT_TAXES_NOT_EVALUATED",
      ]),
    );
  });

  it("tests the thresholds without separately charged shipping (USD 70 + USD 20 shipping is exempt)", () => {
    const res = ilQuote(7000);
    expect(res.totals.importTax.amount).toBe(0);
  });

  it("keeps the duty relief at USD 500.00 and drops it at USD 500.01", () => {
    const at = ilQuote(50000);
    expect(at.lines[0]?.dutyMethod).toBe("de_minimis_relief");
    expect(at.totals.importTax.amount).toBe(9360); // 18% of 520.00
    expect(codes(at)).not.toContain("UNSUPPORTED_TARIFF_JURISDICTION");

    const over = ilQuote(50001);
    expect(over.lines[0]?.dutyMethod).toBe("unknown");
    expect(codes(over)).toContain("UNSUPPORTED_TARIFF_JURISDICTION");
    expect(codes(over)).not.toContain("SPLIT_CONSIGNMENT_NOT_EVALUATED");
    expect(over.trace.map((t) => t.step)).not.toContain("duty_de_minimis");
  });

  it("converts the price to US dollars before testing the threshold", () => {
    // fx-fallback: 1 EUR = 1.08 USD, so USD 75 is EUR 69.44
    const under = ilQuote(6900, { currency: "EUR", shipping: { amount: 0, currency: "EUR" } });
    expect(under.totals.importTax.amount).toBe(0);
    const over = ilQuote(7000, { currency: "EUR", shipping: { amount: 0, currency: "EUR" } });
    expect(over.totals.importTax.amount).toBe(1260);
  });

  it("gives no relief to business buyers (commercial import)", () => {
    const res = ilQuote(5000, { buyerType: "B2B" });
    expect(res.totals.importTax.amount).toBe(1260); // 18% of 70.00
    expect(res.trace.map((t) => t.step)).not.toContain("vat_de_minimis");
    expect(res.lines[0]?.dutyMethod).toBe("unknown");
  });

  it("gives no relief to a consignment with possibly excluded goods and says why", () => {
    for (const hs6 of ["220830", "240220", "854340"]) {
      const res = ilQuote(5000, { hs6 });
      expect(res.totals.importTax.amount, hs6).toBe(1260);
      const warning = res.unknowns.find((u) => u.code === "DE_MINIMIS_EXCLUDED_GOODS");
      expect(warning?.lineId ?? warning?.message, hs6).toContain("line_1");
      expect(warning?.verification, "IL has claim-level evidence").toBeUndefined();
    }
  });

  it("links relief trace steps to IL claims and keeps them unverified until personal-use eligibility is established", () => {
    const res = linkResponseToClaims(ilQuote(7500));
    const vat = res.trace.find((t) => t.step === "vat_de_minimis") as {
      claims?: { id: string; kind: string }[];
      verification?: string;
    };
    const duty = res.trace.find((t) => t.step === "duty_de_minimis") as {
      claims?: { id: string; kind: string }[];
      verification?: string;
    };
    expect(vat?.claims?.map((c) => c.id)).toEqual([
      "IL.lv.allTaxes.status",
      "IL.lv.engineLimitation",
      "IL.lv.personal.status",
    ]);
    expect(duty?.claims?.map((c) => c.id)).toEqual([
      "IL.lv.dutyRelief.status",
      "IL.lv.engineLimitation",
      "IL.lv.personal.status",
    ]);
    expect(vat?.verification).toBe("unverified");
    expect(duty?.verification).toBe("unverified");
    expect(codes(res)).toContain("DE_MINIMIS_PERSONAL_USE_NOT_EVALUATED");
  });

  it("warns and leaves relief unverified for high-quantity B2C consignments (e.g. 100 identical items for USD 50)", () => {
    const res = linkResponseToClaims(
      quoteLandedCost({
        asOf: "2026-12-05",
        origin: { country: "US" },
        destination: { country: "IL" },
        incoterms: "DAP",
        buyerType: "B2C",
        currency: "USD",
        shipping: { amount: 0, currency: "USD" },
        items: [
          {
            id: "bulk_1",
            hs6: "610910",
            originCountry: "US",
            quantity: 100,
            unitPrice: { amount: 50, currency: "USD" },
            taxMode: "net",
          },
        ],
      } as QuoteRequest),
    );
    expect(codes(res)).toContain("DE_MINIMIS_PERSONAL_USE_NOT_EVALUATED");
    for (const stepName of ["vat_de_minimis", "duty_de_minimis"]) {
      const step = res.trace.find((t) => t.step === stepName) as {
        verification?: string;
        description?: string;
      };
      expect(step?.verification).toBe("unverified");
      expect(step?.description).toContain("Conditional");
    }
  });

  it("keeps the tax summary unverified: the VAT base is an engine assumption, not a cited fact", () => {
    for (const res of [
      ilQuote(7501),
      ilQuote(50001),
      ilQuote(5000, { buyerType: "B2B" }),
      ilQuote(10000, { origin: { country: "IL" } }),
    ]) {
      const step = linkResponseToClaims(res).trace.find(
        (t) => t.step === "destination_tax_summary",
      ) as { verification?: string; claims?: { id: string; kind: string }[] } | undefined;
      expect(step?.verification).toBe("unverified");
      expect(step?.claims?.find((c) => c.id === "IL.vat.engineBase")?.kind).toBe("policy");
    }
  });

  it("warns that a discount may not count when it brings the consignment under a relief", () => {
    // USD 90 less a USD 20 discount is USD 70: inside the USD 75 relief only if customs
    // recognises the discount.
    const res = ilQuote(9000, {
      discount: { amount: 2000, currency: "USD" },
    } as Partial<QuoteRequest>);
    expect(res.totals.importTax.amount).toBe(0);
    const warning = res.unknowns.find((u) => u.code === "DE_MINIMIS_DISCOUNT_MAY_NOT_COUNT");
    expect(warning?.severity).toBe("warning");
    expect(warning?.verification).toBeUndefined();
    expect(codes(ilQuote(7000))).not.toContain("DE_MINIMIS_DISCOUNT_MAY_NOT_COUNT");
  });

  it("warns when a line has no HS code, so the excluded goods could not be checked", () => {
    const res = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "US" },
      destination: { country: "IL" },
      incoterms: "DAP",
      buyerType: "B2C",
      currency: "USD",
      shipping: { amount: 0, currency: "USD" },
      items: [
        {
          id: "a",
          originCountry: "US",
          quantity: 1,
          unitPrice: { amount: 5000, currency: "USD" },
          taxMode: "net",
        },
      ],
    } as QuoteRequest);
    expect(res.trace.map((t) => t.step)).toContain("vat_de_minimis");
    expect(codes(res)).toContain("DE_MINIMIS_EXCLUSION_NOT_EVALUATED");
    expect(codes(ilQuote(5000))).not.toContain("DE_MINIMIS_EXCLUSION_NOT_EVALUATED");
  });

  it("names the excluded HS codes in its warning, not one country's list of goods", () => {
    const warning = ilQuote(5000, { hs6: "240220" }).unknowns.find(
      (u) => u.code === "DE_MINIMIS_EXCLUDED_GOODS",
    );
    expect(warning?.message).toContain("24");
    expect(warning?.message).not.toMatch(/tobacco|alcohol/i);
  });

  it("warns on historical quote dates where Israeli de minimis thresholds are not dated", () => {
    const res = ilQuote(10000, {
      asOf: "2026-01-15",
      shipping: { amount: 0, currency: "USD" },
    });
    expect(codes(res)).toContain("HISTORICAL_RULES_NOT_MODELLED");
    const otherTax = res.unknowns.find((u) => u.code === "OTHER_IMPORT_TAXES_NOT_EVALUATED");
    expect(otherTax?.message).toContain("understate VAT");
  });

  it("flags historical VAT calculation before 2025-01-01 as unsupported instead of applying 18%", () => {
    const res = ilQuote(10000, {
      asOf: "2024-12-31",
      buyerType: "B2B",
      shipping: { amount: 0, currency: "USD" },
    });
    expect(res.totals.importTax.amount).toBe(0);
    expect(res.lines[0]?.importTaxRatePct).toBe(0);
    const historical = res.unknowns.find((u) => u.code === "HISTORICAL_RULES_NOT_MODELLED");
    expect(historical?.severity).toBe("blocking");
    expect(historical?.verification).toBe("unverified");
    expect(historical?.message).toContain("2025-01-01");
    const taxStep = res.trace.find((t) => t.step === "destination_tax_summary");
    expect(taxStep?.verification).toBe("unverified");
    expect(taxStep?.sourceUrl).toBeUndefined();
    expect("claims" in (taxStep ?? {})).toBe(false);
  });

  it("does not apply undated Israeli de minimis reliefs or link current claims on historical dates", () => {
    const res = linkResponseToClaims(
      ilQuote(5000, {
        asOf: "2024-12-31",
        buyerType: "B2C",
        shipping: { amount: 0, currency: "USD" },
      }),
    );
    expect(res.trace.some((t) => t.step === "duty_de_minimis")).toBe(false);
    expect(res.trace.some((t) => t.step === "vat_de_minimis")).toBe(false);
    expect(res.trace.some((t) => "claims" in t)).toBe(false);
    expect(codes(res)).toContain("HISTORICAL_RULES_NOT_MODELLED");
  });

  it("does not apply undated tax_amount minimum-collection reliefs on historical dates", () => {
    const res = quoteLandedCost(
      QuoteRequestSchema.parse({
        asOf: "2026-12-04",
        origin: { country: "DE" },
        destination: { country: "CH" },
        incoterms: "DAP",
        buyerType: "B2C",
        currency: "CHF",
        shipping: { amount: 0, currency: "CHF" },
        items: [
          {
            id: "a",
            hs6: "610910",
            originCountry: "DE",
            quantity: 1,
            unitPrice: { amount: 2000, currency: "CHF" },
          },
        ],
      }),
    );
    expect(res.trace.some((t) => t.step === "vat_tax_amount_de_minimis")).toBe(false);
    expect(res.totals.importTax.amount).toBeGreaterThan(0);
    expect(codes(res)).toContain("HISTORICAL_RULES_NOT_MODELLED");
  });

  it("links current Israeli origin VAT stripping to IL.vat.standard.rate and keeps caller overrides distinct", () => {
    const fromRuleset = linkResponseToClaims(
      quoteLandedCost(
        QuoteRequestSchema.parse({
          asOf: "2026-12-05",
          origin: { country: "IL" },
          destination: { country: "US" },
          incoterms: "DAP",
          buyerType: "B2C",
          currency: "USD",
          shipping: { amount: 0, currency: "USD" },
          items: [
            {
              id: "a",
              hs6: "900410",
              originCountry: "IL",
              quantity: 1,
              unitPrice: { amount: 11800, currency: "USD" },
              taxMode: "gross",
            },
          ],
        }),
      ),
    );
    const rulesetStep = fromRuleset.trace.find((t) => t.step === "origin_vat_strip");
    expect(rulesetStep?.sourceUrl).toBe(
      "https://muchasbananas.com/customs/countries/il#claim-IL.vat.standard.rate",
    );
    expect((rulesetStep as { claims?: { id: string }[] })?.claims?.map((c) => c.id)).toEqual([
      "IL.vat.standard.rate",
    ]);

    const fromCaller = linkResponseToClaims(
      quoteLandedCost(
        QuoteRequestSchema.parse({
          asOf: "2026-12-05",
          origin: { country: "IL", originVatRate: 17 },
          destination: { country: "US" },
          incoterms: "DAP",
          buyerType: "B2C",
          currency: "USD",
          shipping: { amount: 0, currency: "USD" },
          items: [
            {
              id: "a",
              hs6: "900410",
              originCountry: "IL",
              quantity: 1,
              unitPrice: { amount: 11700, currency: "USD" },
              taxMode: "gross",
            },
          ],
        }),
      ),
    );
    const callerStep = fromCaller.trace.find((t) => t.step === "origin_vat_strip");
    expect(callerStep?.sourceUrl).toBeUndefined();
    expect(callerStep?.readDate).toBeUndefined();
    expect("claims" in (callerStep ?? {})).toBe(false);
    expect(callerStep?.description).toContain("caller-supplied");
  });

  it("does not strip 18% Israeli origin VAT on gross-price exports before 2025-01-01", () => {
    const res = linkResponseToClaims(
      quoteLandedCost(
        QuoteRequestSchema.parse({
          asOf: "2024-12-31",
          origin: { country: "IL" },
          destination: { country: "US" },
          incoterms: "DAP",
          buyerType: "B2C",
          currency: "USD",
          shipping: { amount: 0, currency: "USD" },
          items: [
            {
              id: "a",
              hs6: "900410",
              originCountry: "IL",
              quantity: 1,
              unitPrice: { amount: 11800, currency: "USD" },
              taxMode: "gross",
            },
          ],
        }),
      ),
    );
    expect(res.lines[0]?.originVatStripped.amount).toBe(0);
    expect(res.lines[0]?.unitNet.amount).toBe(11800);
    const historical = res.unknowns.find((u) => u.code === "HISTORICAL_RULES_NOT_MODELLED");
    expect(historical?.severity).toBe("blocking");
    expect(historical?.verification).toBe("unverified");
    expect(historical?.message).toContain("2025-01-01");
  });

  it("does not present the checkout ID policy as an Israeli legal requirement", () => {
    const base = {
      asOf: "2026-12-05",
      origin: { country: "US" },
      destination: { country: "IL" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "USD",
      items: [
        {
          id: "a",
          hs6: "610910",
          originCountry: "US",
          quantity: 1,
          unitPrice: { amount: 5000, currency: "USD" },
        },
      ],
    } as Parameters<typeof evaluateShipmentRequirements>[0];
    const missing = evaluateShipmentRequirements(base).blockers.find(
      (b) => b.code === "MISSING_BUYER_ID_NATIONAL_ID",
    );
    expect(missing?.message).not.toMatch(/^Israel requires/);
    expect(missing?.message).toContain("not a legal requirement");
    const invalid = evaluateShipmentRequirements({
      ...base,
      buyerIdsProvided: { national_id: "12345" },
    }).blockers.find((b) => b.code === "INVALID_BUYER_ID_NATIONAL_ID");
    expect(invalid?.message).not.toContain("required format");
    expect(invalid?.message).toContain("policy");
  });
});
