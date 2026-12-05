import { describe, expect, it } from "vitest";
import { quoteLandedCost } from "../src/customs/quote.js";
import { type QuoteRequest, QuoteRequestSchema } from "../src/customs/schemas.js";

/** A GBP sale from outside the UK to Great Britain; one line, no shipping unless given. */
function gbQuote(overrides: Partial<QuoteRequest> & { unitMinor?: number; hs6?: string } = {}) {
  const { unitMinor = 10000, hs6 = "900410", ...rest } = overrides;
  return quoteLandedCost(
    QuoteRequestSchema.parse({
      asOf: "2026-12-05",
      origin: { country: "US" },
      destination: { country: "GB" },
      incoterms: "DAP",
      buyerType: "B2C",
      currency: "GBP",
      items: [
        {
          id: "line1",
          hs6,
          originCountry: "US",
          quantity: 1,
          unitPrice: { amount: unitMinor, currency: "GBP" },
          taxMode: "net",
        },
      ],
      ...rest,
    }),
  );
}

const codes = (res: ReturnType<typeof quoteLandedCost>) => res.unknowns.map((u) => u.code);

describe("GB consignments of GBP 135 or less (VATA 1994, ss 7(5B), 7AA, 37(A1))", () => {
  it("charges VAT on the sale up to and including GBP 135, and import VAT above it", () => {
    for (const unitMinor of [13499, 13500]) {
      const res = gbQuote({ unitMinor, gbSellerVatRegistered: true });
      expect(res.totals.importTax.amount).toBe(0);
      expect(res.totals.salesVat.amount).toBe(Math.round(unitMinor * 0.2));
      expect(res.collection.expectedAtImport).not.toContain("import_tax");
      expect(res.collection.collectedAtCheckout).toContain("sales_vat");
      // Collected at checkout even under DAP, never on delivery.
      expect(res.totals.dueOnDelivery.amount).toBe(0);
      expect(res.totals.checkoutTotal.amount).toBe(unitMinor + res.totals.salesVat.amount);
      expect(res.trace.some((t) => t.step === "gb_low_value_sales_vat")).toBe(true);
    }

    const above = gbQuote({ unitMinor: 13501, gbSellerVatRegistered: true });
    expect(above.totals.salesVat.amount).toBe(0);
    expect(above.totals.importTax.amount).toBeGreaterThan(0);
    expect(above.collection.expectedAtImport).toContain("import_tax");
    expect(above.trace.some((t) => t.step.startsWith("gb_low_value"))).toBe(false);
    expect(codes(above)).not.toContain("GB_SELLER_VAT_REGISTRATION_REQUIRED");
  });

  it("tests the intrinsic value: shipping does not count toward GBP 135 but is in the VAT base", () => {
    const res = gbQuote({
      unitMinor: 13000,
      shipping: { amount: 1000, currency: "GBP" },
      gbSellerVatRegistered: true,
    });
    expect(res.totals.importTax.amount).toBe(0);
    expect(res.totals.salesVat.amount).toBe(2800);
  });

  it("blocks when the seller is not UK VAT-registered, warns when unknown, and is silent when registered", () => {
    const unregistered = gbQuote({ gbSellerVatRegistered: false });
    const blocker = unregistered.unknowns.find(
      (u) => u.code === "GB_SELLER_VAT_REGISTRATION_REQUIRED",
    );
    expect(blocker?.severity).toBe("blocking");
    expect(blocker?.verification).toBe("unverified");
    expect(blocker?.message).toContain("s 7(5B)");
    expect(blocker?.message).toContain("s 37(A1)");
    // The VAT is still owed; the quote does not move it to the border.
    expect(unregistered.totals.importTax.amount).toBe(0);
    expect(unregistered.totals.salesVat.amount).toBe(2000);

    const unknown = gbQuote();
    expect(
      unknown.unknowns.find((u) => u.code === "GB_SELLER_VAT_REGISTRATION_REQUIRED")?.severity,
    ).toBe("warning");

    expect(codes(gbQuote({ gbSellerVatRegistered: true }))).not.toContain(
      "GB_SELLER_VAT_REGISTRATION_REQUIRED",
    );
  });

  it("moves VAT to the business customer by reverse charge when it gives a UK VAT number", () => {
    const res = gbQuote({ buyerType: "B2B", buyerIdsProvided: { vat_number: "GB123456789" } });
    expect(res.totals.importTax.amount).toBe(0);
    expect(res.totals.salesVat.amount).toBe(0);
    expect(res.trace.some((t) => t.step === "gb_low_value_reverse_charge")).toBe(true);
    expect(codes(res)).not.toContain("GB_SELLER_VAT_REGISTRATION_REQUIRED");
    expect(codes(res)).not.toContain("GB_B2B_VAT_NUMBER_NOT_PROVIDED");
  });

  it("treats a B2B sale without a VAT number as B2C and says so", () => {
    const res = gbQuote({ buyerType: "B2B", gbSellerVatRegistered: true });
    expect(res.totals.importTax.amount).toBe(0);
    expect(res.totals.salesVat.amount).toBe(2000);
    expect(codes(res)).toContain("GB_B2B_VAT_NUMBER_NOT_PROVIDED");
  });

  it("ignores a VAT number given by a B2C buyer", () => {
    const res = gbQuote({ buyerIdsProvided: { vat_number: "GB123456789" } });
    expect(res.totals.salesVat.amount).toBe(2000);
    expect(codes(res)).toContain("GB_SELLER_VAT_REGISTRATION_REQUIRED");
  });

  it("keeps import VAT for a consignment that may contain excise goods (s 7(5B)(d)(i))", () => {
    const res = gbQuote({ unitMinor: 5000, hs6: "220421" });
    expect(res.totals.salesVat.amount).toBe(0);
    expect(res.totals.importTax.amount).toBeGreaterThan(0);
    expect(res.collection.expectedAtImport).toContain("import_tax");
    expect(codes(res)).toContain("GB_LOW_VALUE_EXCISE_ASSUMED");
    expect(codes(res)).not.toContain("GB_SELLER_VAT_REGISTRATION_REQUIRED");
  });

  it("applies only to GB imports from 1 January 2021", () => {
    const before = gbQuote({ asOf: "2020-12-31" });
    expect(before.totals.salesVat.amount).toBe(0);
    expect(before.totals.importTax.amount).toBeGreaterThan(0);

    const domestic = gbQuote({ origin: { country: "GB" } });
    expect(domestic.trace.some((t) => t.step.startsWith("gb_low_value"))).toBe(false);
    expect(codes(domestic)).not.toContain("GB_SELLER_VAT_REGISTRATION_REQUIRED");
  });

  it("cites its source and labels the new trace steps unverified", () => {
    for (const res of [
      gbQuote({ gbSellerVatRegistered: true }),
      gbQuote({ buyerType: "B2B", buyerIdsProvided: { vat_number: "GB123456789" } }),
    ]) {
      const step = res.trace.find((t) => t.step.startsWith("gb_low_value"));
      expect(step?.citation).toContain("Value Added Tax Act 1994");
      expect(step?.sourceUrl).toMatch(/^https:\/\/www\.legislation\.gov\.uk\/ukpga\/1994\/23\//);
      expect(step?.verification).toBe("unverified");
    }
  });
});
