import { describe, expect, it } from "vitest";
import { quoteLandedCost } from "../src/customs/quote.js";
import { QuoteRequestSchema } from "../src/customs/schemas.js";

describe("quoteLandedCost() core customs engine", () => {
  it("computes the DESIGN.md CH -> DE DDP quote with FTA 0% duty and 19% CIF+Duty VAT", () => {
    const res = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "CH", originVatRate: 8.1 },
      destination: { country: "DE", region: null },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      discount: { amount: 2000, currency: "EUR" },
      shipping: { amount: 1200, currency: "EUR" },
      preferentialOriginProof: true,
      items: [
        {
          id: "line_1",
          hs6: "900490",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 22000, currency: "EUR" },
          taxMode: "net",
        },
      ],
    });

    expect(res.basis).toBe("estimate");
    expect(res.rulesetVersion).toBe("2026.12.10.7");
    expect(res.effectiveAt).toBe("2026-12-05");
    // The Swiss origin of spectacles turns on the open "simple assembly" question; DE has a
    // reduced VAT rate for imported goods that the engine does not map goods to.
    expect(res.unknowns.map((u) => u.code)).toEqual([
      "ORIGIN_RULE_OPEN_QUESTION",
      "REDUCED_VAT_RATE_NOT_EVALUATED",
    ]);

    const line = res.lines[0];
    expect(line).toBeDefined();
    expect(line?.dutyMethod).toBe("fta");
    expect(line?.dutyRatePct).toBe(0);
    expect(line?.duty.amount).toBe(0);
    expect(line?.customsValueNet.amount).toBe(20000);
    expect(line?.allocatedShipping.amount).toBe(1200);
    // 19% of (200.00 goods + 12.00 shipping + 0.00 duty + 2.00 handling fee) = 40.66 EUR
    expect(line?.importTax.amount).toBe(4066);
    // B2C distance sale: EUR 2 Union handling fee per item from 2026-11-01, regardless of value
    expect(line?.unionHandlingFee.amount).toBe(200);
    expect(line?.lineLandedTotal.amount).toBe(25466);

    expect(res.totals.subtotalBeforeDiscount.amount).toBe(22000);
    expect(res.totals.discount.amount).toBe(2000);
    expect(res.totals.subtotal.amount).toBe(20000);
    expect(res.totals.shipping.amount).toBe(1200);
    expect(res.totals.duty.amount).toBe(0);
    expect(res.totals.importTax.amount).toBe(4066);
    expect(res.totals.unionHandlingFee.amount).toBe(200);
    expect(res.totals.checkoutTotal.amount).toBe(25466);
    expect(res.totals.dueOnDelivery.amount).toBe(0);
    expect(res.totals.landedTotal.amount).toBe(25466);
    expect(res.collection.payer).toBe("merchant");
    // The duty step links the EU tariff claims behind the preference and carries no unverified label.
    const fta = res.trace.find((t) => t.step === "tariff_fta");
    expect(fta?.claims?.map((c) => c.id)).toEqual(["EU.900490.CH", "EU.CH.proof", "EU.900490.mfn"]);
    expect(fta?.sourceUrl).toBe(
      "https://muchasbananas.com/customs/tariffs/eu/900490#claim-EU.900490.CH",
    );
    expect(fta?.verification).toBeUndefined();
  });

  it("strips origin VAT on gross-priced exports before computing duty and destination VAT", () => {
    const res = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "CH", originVatRate: 8.1 },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      shipping: { amount: 1000, currency: "EUR" },
      preferentialOriginProof: true,
      items: [
        {
          id: "gross_line",
          hs6: "900490",
          originCountry: "CH",
          quantity: 2,
          // 108.10 EUR gross each (includes 8.1% CH VAT) -> 100.00 EUR net each
          unitPrice: { amount: 10810, currency: "EUR" },
          taxMode: "gross",
        },
      ],
    });

    expect(res.lines[0]?.unitNet.amount).toBe(10000);
    expect(res.lines[0]?.subtotal.amount).toBe(20000);
    expect(res.lines[0]?.originVatStripped.amount).toBe(1620);
    expect(res.totals.originVatStripped.amount).toBe(1620);
    // 19% of (200.00 goods + 10.00 shipping + 2.00 handling fee for one item) = 40.28 EUR
    expect(res.totals.importTax.amount).toBe(4028);
    expect(res.trace.some((t) => t.step === "origin_vat_strip")).toBe(true);
  });

  describe("EU low-value consignments (Reg. (EU) 2026/382) and Union handling fee (Reg. (EU) 2026/2152)", () => {
    const parcel = (overrides: Partial<Parameters<typeof quoteLandedCost>[0]> = {}) =>
      quoteLandedCost({
        asOf: "2026-12-05",
        origin: { country: "CH" },
        destination: { country: "DE" },
        incoterms: "DDP",
        buyerType: "B2C",
        currency: "EUR",
        preferentialOriginProof: true,
        items: [
          {
            id: "sunglasses",
            hs6: "900410",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 8000, currency: "EUR" },
            taxMode: "net",
          },
          {
            id: "rx_lenses",
            hs6: "900150",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 6000, currency: "EUR" },
            taxMode: "net",
          },
        ],
        ...overrides,
      });

    const usShirt = (id: string, amount: number) => ({
      id,
      hs6: "610910",
      originCountry: "US",
      quantity: 1,
      unitPrice: { amount, currency: "EUR" },
      taxMode: "net" as const,
    });

    it("charges EUR 3 per item on B2C distance sales <= EUR 150 with no preferential rate", () => {
      const res = parcel({
        items: [
          usShirt("shirt", 6000),
          { ...usShirt("sunglasses", 6000), hs6: "900410", originCountry: "CN" },
        ],
      });
      expect(res.lines.map((l) => l.dutyMethod)).toEqual([
        "eu_low_value_per_item",
        "eu_low_value_per_item",
      ]);
      expect(res.totals.duty.amount).toBe(600);
      // Handling fee is EUR 2 per item, not per parcel
      expect(res.totals.unionHandlingFee.amount).toBe(400);
      // IOSS status still matters here: it decides whether the fee enters the import VAT base
      expect(res.unknowns.map((u) => u.code).sort()).toEqual([
        "EU_IOSS_STATUS_UNKNOWN",
        "REDUCED_VAT_RATE_NOT_EVALUATED",
      ]);
      expect(res.unknowns.find((u) => u.code === "EU_IOSS_STATUS_UNKNOWN")?.message).toContain(
        "collected at checkout",
      );
    });

    it("lets non-IOSS lines with a preferential rate keep it (2015/2446 Art. 1(24) as amended)", () => {
      const res = parcel({ euIossImport: false });
      expect(res.lines.map((l) => l.dutyMethod)).toEqual(["fta", "fta"]);
      expect(res.totals.duty.amount).toBe(0);
      expect(res.unknowns.some((u) => u.code === "EU_IOSS_STATUS_UNKNOWN")).toBe(false);
    });

    it("charges IOSS imports EUR 3 per item even when a preference exists (2026/382 Art. 2(a))", () => {
      const res = parcel({ euIossImport: true });
      expect(res.lines.map((l) => l.duty.amount)).toEqual([300, 300]);
      expect(
        res.trace.some((t) => t.citation?.startsWith("Council Regulation (EU) 2026/382, Art. 2")),
      ).toBe(true);
    });

    it("flags unknown IOSS status when it changes the result, assuming non-IOSS", () => {
      const res = parcel();
      expect(res.totals.duty.amount).toBe(0);
      expect(res.unknowns.find((u) => u.code === "EU_IOSS_STATUS_UNKNOWN")?.message).toContain(
        "sunglasses, rx_lenses",
      );
    });

    it("charges B2B imports <= EUR 150 the normal tariff: not a distance sale", () => {
      const res = parcel({ buyerType: "B2B", items: [usShirt("shirt", 10000)] });
      expect(res.lines[0]?.dutyMethod).toBe("mfn");
      expect(res.lines[0]?.duty.amount).toBe(1200);
    });

    it("counts goods sharing classification, description and origin as one item (2015/2446 Art. 1(61))", () => {
      const same = parcel({
        asOf: "2026-08-15",
        items: [usShirt("a", 5000), { ...usShirt("b", 2000), quantity: 3 }],
      });
      expect(same.totals.duty.amount).toBe(300);
      expect(same.lines.map((l) => l.duty.amount)).toEqual([136, 164]);
      expect(same.totals.unionHandlingFee.amount).toBe(0); // fee applies from 2026-11-01

      const descriptions = parcel({
        items: [
          { ...usShirt("a", 5000), description: "T-shirt, black" },
          { ...usShirt("b", 5000), description: "T-shirt, white" },
        ],
      });
      expect(descriptions.totals.duty.amount).toBe(600);

      // <= EUR 150: H7 has no origin data element, but H1 (with origin) is mandatory for goods
      // under prohibitions and restrictions. The quote cannot tell, so it keeps the higher H1
      // count and warns how many items fewer an H6/H7 declaration would give.
      const origins = parcel({
        items: [usShirt("a", 5000), { ...usShirt("b", 5000), originCountry: "CN" }],
      });
      expect(origins.totals.duty.amount).toBe(600);
      expect(origins.totals.unionHandlingFee.amount).toBe(400);
      const grouping = origins.unknowns.find((u) => u.code === "EU_ITEM_GROUPING_ASSUMED_H1");
      expect(grouping?.severity).toBe("warning");
      expect(grouping?.message).toContain("a, b");
      expect(grouping?.message).toContain("1 fewer item");
      // No warning when origin does not change the count
      expect(same.unknowns.some((u) => u.code === "EU_ITEM_GROUPING_ASSUMED_H1")).toBe(false);

      // > EUR 150: the H1 declaration has origin, so different origins are separate items
      const overLimit = parcel({
        items: [usShirt("a", 10000), { ...usShirt("b", 10000), originCountry: "CN" }],
      });
      expect(overLimit.totals.unionHandlingFee.amount).toBe(400);
      const overLimitSameOrigin = parcel({ items: [usShirt("a", 10000), usShirt("b", 10000)] });
      expect(overLimitSameOrigin.totals.unionHandlingFee.amount).toBe(200);

      // Non-IOSS lines keeping a preference are separate items from the EUR 3 lines
      const preferential = parcel({
        euIossImport: false,
        items: [
          { ...usShirt("ch", 4000), originCountry: "CH", hs6: "900410" },
          { ...usShirt("us", 4000), hs6: "900410" },
        ],
      });
      expect(preferential.lines.map((l) => l.dutyMethod)).toEqual(["fta", "eu_low_value_per_item"]);
      expect(preferential.totals.unionHandlingFee.amount).toBe(400);
    });

    it("keeps the EUR 150 duty relief only before it was deleted on 2026-07-01 (Art. 1, Art. 4)", () => {
      const items = [
        {
          id: "shirt",
          hs6: "610910",
          originCountry: "US",
          quantity: 1,
          unitPrice: { amount: 10000, currency: "EUR" },
          taxMode: "net" as const,
        },
      ];
      const before = parcel({ asOf: "2026-06-30", items });
      expect(before.lines[0]?.dutyMethod).toBe("de_minimis_relief");
      expect(before.totals.duty.amount).toBe(0);

      const after = parcel({ asOf: "2026-07-01", items });
      expect(after.lines[0]?.dutyMethod).toBe("eu_low_value_per_item");
      expect(after.totals.duty.amount).toBe(300);

      // The temporary measure ends on 1 July 2028; the normal tariff applies from then
      const ended = parcel({ asOf: "2028-07-01", items });
      expect(ended.lines[0]?.dutyMethod).toBe("mfn");
      expect(ended.totals.duty.amount).toBe(1200);
    });

    it("charges the handling fee on B2C distance sales of any value, never on B2B", () => {
      const items = [
        {
          id: "frame",
          hs6: "900490",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 50000, currency: "EUR" },
          taxMode: "net" as const,
        },
      ];
      expect(parcel({ items }).totals.unionHandlingFee.amount).toBe(200);
      const b2b = parcel({ items, buyerType: "B2B" });
      expect(b2b.totals.unionHandlingFee.amount).toBe(0);
      // B2C import VAT includes the fee: 19% of (500.00 + 2.00) = 95.38; B2B: 19% of 500.00 = 95.00
      expect(parcel({ items }).totals.importTax.amount).toBe(9538);
      expect(b2b.totals.importTax.amount).toBe(9500);
    });

    it("reports IOSS VAT as sales VAT collected at checkout, never as import VAT (Art. 143(1)(ca); guidance 9.2.1)", () => {
      const items = [usShirt("shirt", 5000)];
      const ioss = parcel({ items, euIossImport: true });
      const nonIoss = parcel({ items, euIossImport: false });
      const unknown = parcel({ items });

      // IOSS, DDP: 19% of (50.00 goods + 3.00 duty + 2.00 fee charged at checkout) = 10.45
      expect(ioss.totals.importTax.amount).toBe(0);
      expect(ioss.totals.salesVat.amount).toBe(1045);
      expect(ioss.lines[0]?.salesVat.amount).toBe(1045);
      expect(ioss.totals.checkoutTotal.amount).toBe(5000 + 300 + 200 + 1045);
      expect(ioss.totals.dueOnDelivery.amount).toBe(0);
      expect(ioss.collection.collectedAtCheckout).toContain("sales_vat");

      // IOSS, DAP: VAT is still collected at checkout; only duty and fee are due on delivery.
      // The fee is not charged at sale, so it stays out of the sales VAT base: 19% of 50.00
      const iossDap = parcel({ items, euIossImport: true, incoterms: "DAP" });
      expect(iossDap.totals.importTax.amount).toBe(0);
      expect(iossDap.totals.salesVat.amount).toBe(950);
      expect(iossDap.totals.checkoutTotal.amount).toBe(5000 + 950);
      expect(iossDap.totals.dueOnDelivery.amount).toBe(300 + 200);
      expect(iossDap.collection.expectedAtImport).not.toContain("import_tax");

      // Non-IOSS: import VAT on 50.00 + 3.00 duty + 2.00 fee = 10.45, no sales VAT field
      expect(nonIoss.totals.importTax.amount).toBe(1045);
      expect(nonIoss.totals.salesVat.amount).toBe(0);
      // Unknown status assumes non-IOSS and says so
      expect(unknown.totals.importTax.amount).toBe(1045);
      expect(unknown.unknowns.some((u) => u.code === "EU_IOSS_STATUS_UNKNOWN")).toBe(true);
      expect(nonIoss.unknowns.some((u) => u.code === "EU_IOSS_STATUS_UNKNOWN")).toBe(false);

      const vatStep = ioss.trace.find((t) => t.step === "eu_union_handling_fee_vat");
      expect(vatStep?.description).toContain("IOSS sales VAT base");
      expect(vatStep?.description).toContain("assumes it follows the Incoterm");
      expect(vatStep?.citation).toContain("9.2.1");
      expect(vatStep?.sourceUrl).toContain("taxation-customs.ec.europa.eu");
      expect(ioss.trace.some((t) => t.step === "eu_sales_vat")).toBe(true);
      const sum = ioss.lines.reduce((acc, l) => acc + l.lineLandedTotal.amount, 0);
      expect(sum).toBe(ioss.totals.landedTotal.amount);
    });

    it("warns about unknown IOSS status even before the handling fee applies, and moves VAT under IOSS", () => {
      const items = [usShirt("shirt", 5000)];
      const base = { asOf: "2026-10-15", incoterms: "DAP" as const, items };
      const unknown = parcel(base);
      expect(unknown.totals.unionHandlingFee.amount).toBe(0);
      expect(unknown.unknowns.some((u) => u.code === "EU_IOSS_STATUS_UNKNOWN")).toBe(true);
      // Assumed non-IOSS: 19% of (50.00 + 3.00 duty) = 10.07 import VAT, due on delivery
      expect(unknown.totals.importTax.amount).toBe(1007);
      expect(unknown.totals.dueOnDelivery.amount).toBe(300 + 1007);

      const ioss = parcel({ ...base, euIossImport: true });
      expect(ioss.totals.importTax.amount).toBe(0);
      expect(ioss.totals.salesVat.amount).toBe(950);
      expect(ioss.totals.dueOnDelivery.amount).toBe(300);
    });

    it("does not apply IOSS to possible excise goods, before 1 July 2021, or above EUR 150 (Art. 369l)", () => {
      const wine = parcel({
        euIossImport: true,
        items: [{ ...usShirt("wine", 5000), hs6: "220421" }],
      });
      expect(wine.totals.salesVat.amount).toBe(0);
      expect(wine.totals.importTax.amount).toBeGreaterThan(0);
      expect(wine.unknowns.some((u) => u.code === "EU_IOSS_EXCISE_ASSUMED")).toBe(true);

      // Mixed consignment: the shirt stays under IOSS, the wine does not
      const mixed = parcel({
        euIossImport: true,
        items: [usShirt("shirt", 5000), { ...usShirt("wine", 5000), hs6: "220421" }],
      });
      expect(mixed.lines.map((l) => [l.importTax.amount > 0, l.salesVat.amount > 0])).toEqual([
        [false, true],
        [true, false],
      ]);

      const before = parcel({
        asOf: "2021-06-30",
        euIossImport: true,
        items: [usShirt("shirt", 5000)],
      });
      expect(before.totals.salesVat.amount).toBe(0);
      expect(before.totals.importTax.amount).toBeGreaterThan(0);
      expect(before.unknowns.find((u) => u.code === "EU_IOSS_NOT_AVAILABLE")?.message).toContain(
        "1 July 2021",
      );

      const over = parcel({ euIossImport: true, items: [usShirt("shirt", 20000)] });
      expect(over.totals.salesVat.amount).toBe(0);
      expect(over.unknowns.some((u) => u.code === "EU_IOSS_NOT_AVAILABLE")).toBe(true);
    });

    it("labels the EUR 3 duty trace (IOSS) per item, not from the request flag", () => {
      const res = parcel({
        euIossImport: true,
        items: [usShirt("shirt", 5000), { ...usShirt("wine", 5000), hs6: "220421" }],
      });
      const duty = res.trace.filter((t) => t.step === "eu_low_value_duty");
      expect(duty.find((t) => t.description.includes("lines shirt"))?.description).toContain(
        "(IOSS)",
      );
      expect(duty.find((t) => t.description.includes("lines wine"))?.description).not.toContain(
        "(IOSS)",
      );
      // The wine code is not in the tariff data: flagged on the flat-duty path, labelled unverified
      const missing = res.unknowns.find((u) => u.code === "MISSING_TARIFF_CELL");
      expect(missing?.lineId).toBe("wine");
      expect(missing?.verification).toBe("unverified");
    });

    it("rejects euIossImport outside EU imports with a warning instead of ignoring it", () => {
      for (const [origin, destination] of [
        ["US", "US"],
        ["FR", "DE"],
      ]) {
        const res = quoteLandedCost({
          asOf: "2026-12-05",
          origin: { country: origin as string },
          destination: { country: destination as string },
          incoterms: "DDP",
          buyerType: "B2C",
          preferentialOriginProof: true,
          currency: "EUR",
          euIossImport: true,
          items: [usShirt("shirt", 5000)],
        });
        expect(res.unknowns.some((u) => u.code === "EU_IOSS_NOT_AVAILABLE")).toBe(true);
        expect(res.totals.salesVat.amount).toBe(0);
      }
    });

    it("flags the ambiguous end date of the EUR 3 duty on 1 July 2028 only", () => {
      const items = [usShirt("shirt", 5000)];
      const onDate = parcel({ asOf: "2028-07-01", items, euIossImport: false });
      expect(onDate.lines[0]?.dutyMethod).toBe("mfn");
      expect(
        onDate.unknowns.find((u) => u.code === "EU_LOW_VALUE_END_DATE_AMBIGUOUS")?.message,
      ).toContain("until 1 July 2028");
      const before = parcel({ asOf: "2028-06-30", items, euIossImport: false });
      expect(before.unknowns.some((u) => u.code === "EU_LOW_VALUE_END_DATE_AMBIGUOUS")).toBe(false);
    });

    it("marks the buyer-pays split under IOSS and DAP as an assumption (guidance 6.4; 2026/2108 Art. 20(5))", () => {
      const items = [usShirt("shirt", 5000)];
      const dap = parcel({ items, euIossImport: true, incoterms: "DAP" });
      expect(dap.collection.payer).toBe("buyer");
      expect(dap.collection.assumptions?.[0]).toContain("does not establish");
      expect(parcel({ items, euIossImport: true }).collection.assumptions).toBeUndefined();
      expect(
        parcel({ items, euIossImport: false, incoterms: "DAP" }).collection.assumptions,
      ).toBeUndefined();
    });

    it("includes contractual brokerage collected at checkout in the IOSS sales VAT base (Art. 78(b))", () => {
      const res = parcel({
        euIossImport: true,
        items: [usShirt("shirt", 5000)],
        carrierBrokerage: { contractual: { amount: 1000, currency: "EUR" } },
      });
      // 19% of (50.00 goods + 3.00 duty + 2.00 fee + 10.00 brokerage) = 12.35
      expect(res.totals.salesVat.amount).toBe(1235);
      expect(res.totals.checkoutTotal.amount).toBe(5000 + 300 + 200 + 1000 + 1235);
    });

    it("labels every trace step and legal warning as unverified (AGENTS.md transitional rule)", () => {
      const res = parcel({ items: [usShirt("shirt", 5000)] });
      expect(res.trace.length).toBeGreaterThan(0);
      expect(res.trace.every((t) => t.verification === "unverified")).toBe(true);
      const reduced = res.unknowns.find((u) => u.code === "REDUCED_VAT_RATE_NOT_EVALUATED");
      expect(reduced?.verification).toBe("unverified");
      expect(res.unknowns.find((u) => u.code === "EU_IOSS_STATUS_UNKNOWN")?.verification).toBe(
        "unverified",
      );
    });

    it("cites the fee amount and the fee's VAT treatment as separate trace steps", () => {
      const res = parcel({ items: [usShirt("shirt", 5000)], euIossImport: false });
      const fee = res.trace.find((t) => t.step === "eu_union_handling_fee");
      const vat = res.trace.find((t) => t.step === "eu_union_handling_fee_vat");
      expect(fee?.citation).toContain("2026/2152, Arts. 1");
      expect(fee?.sourceUrl).toBe("https://eur-lex.europa.eu/eli/reg_del/2026/2152/oj");
      expect(vat?.citation).toContain("section");
      expect(vat?.citation).toContain("9.2");
      expect(vat?.sourceUrl).toContain("Guidance_5_October_2026.pdf");
    });

    it("keeps the fee in the VAT base when IOSS is claimed above EUR 150 (guidance section 9.2.3)", () => {
      const items = [usShirt("shirt", 20000)];
      const res = parcel({ items, euIossImport: true });
      // 19% of (200.00 goods + 24.00 duty at 12% + 2.00 fee) = 42.94
      expect(res.totals.importTax.amount).toBe(4294);
    });

    it("flags an HS6 code missing from the tariff data on the EUR 3 path too", () => {
      const res = parcel({
        euIossImport: true,
        items: [{ ...usShirt("bag", 5000), hs6: "420222" }],
      });
      expect(res.lines[0]?.dutyMethod).toBe("eu_low_value_per_item");
      expect(res.lines[0]?.duty.amount).toBe(300);
      const missing = res.unknowns.find((u) => u.code === "MISSING_TARIFF_CELL");
      expect(missing?.lineId).toBe("bag");
    });

    it("keeps line totals summing to the landed total when the handling fee applies", () => {
      const res = parcel({ euIossImport: true });
      const sum = res.lines.reduce((acc, l) => acc + l.lineLandedTotal.amount, 0);
      expect(sum).toBe(res.totals.landedTotal.amount);
    });
  });

  it("applies US note 52 all-in rates and additive rates on top of the column 1 rate", () => {
    const us = (origin: string, hs6: string, asOf = "2026-12-05") =>
      quoteLandedCost({
        asOf,
        origin: { country: "CH" },
        destination: { country: "US" },
        incoterms: "DDP",
        buyerType: "B2C",
        currency: "USD",
        shipping: { amount: 2500, currency: "USD" },
        preferentialOriginProof: true,
        items: [
          {
            id: "l",
            hs6,
            originCountry: origin,
            quantity: 1,
            unitPrice: { amount: 10000, currency: "USD" },
            taxMode: "net",
          },
        ],
      });
    // CN: 2% + 12.5% (9903.05.31) + 7.5% (9903.88.15, List 4A) on the FOB value of USD 100.
    const cn = us("CN", "900410");
    expect(cn.lines[0]?.dutyMethod).toBe("ch99_stacked");
    expect(cn.lines[0]?.dutyRatePct).toBe(22);
    expect(cn.lines[0]?.duty.amount).toBe(2200);
    expect(cn.totals.importTax.amount).toBe(0);
    // CH: 12.5% all-in (9903.05.74), whatever the column 1 rate below it.
    expect(us("CH", "900410").lines[0]?.dutyRatePct).toBe(12.5);
    expect(us("CH", "900319").lines[0]?.dutyRatePct).toBe(12.5);
    // An EU member state: 10% all-in (9903.05.39).
    expect(us("DE", "900311").lines[0]?.dutyRatePct).toBe(10);
    // An origin the overlay knows has no note 52 heading: column 1 only.
    expect(us("IS", "900311").lines[0]?.dutyRatePct).toBe(2.5);
    // An origin note 52 lists but the rule pack does not load: unknown, never column 1 alone.
    const br = us("BR", "900410");
    expect(br.lines[0]?.dutyRatePct).toBeNull();
    expect(br.unknowns.find((u) => u.code === "US_CH99_ORIGIN_NOT_MODELLED")?.severity).toBe(
      "blocking",
    );
    // The removed IEEPA, EU cap and India-heading rules no longer exist.
    const steps = cn.trace.map((t) => t.ruleId).filter(Boolean);
    expect(steps).toEqual(["us-301-n52-cn", "us-301-cn-list4a"]);
  });

  it("handles mixed-origin orders with exact remainder-safe discount and shipping allocation", () => {
    const res = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      discount: { amount: 1000, currency: "EUR" },
      shipping: { amount: 1500, currency: "EUR" },
      preferentialOriginProof: true,
      items: [
        {
          id: "ch_frame",
          hs6: "900490",
          originCountry: "CH", // FTA 0%
          quantity: 1,
          unitPrice: { amount: 15000, currency: "EUR" },
          taxMode: "net",
        },
        {
          id: "cn_case",
          hs6: "900410",
          originCountry: "CN", // MFN 2.9%
          quantity: 1,
          unitPrice: { amount: 15000, currency: "EUR" },
          taxMode: "net",
        },
        {
          id: "it_shirt",
          hs6: "610910",
          originCountry: "US", // MFN 12.0%
          quantity: 1,
          unitPrice: { amount: 15000, currency: "EUR" },
          taxMode: "net",
        },
      ],
    });

    // Exact sum invariants
    const sumDiscount = res.lines.reduce((acc, l) => acc + l.discount.amount, 0);
    const sumShipping = res.lines.reduce((acc, l) => acc + l.allocatedShipping.amount, 0);
    const sumLineLanded = res.lines.reduce((acc, l) => acc + l.lineLandedTotal.amount, 0);

    expect(sumDiscount).toBe(1000);
    expect(sumShipping).toBe(1500);
    expect(sumLineLanded).toBe(res.totals.landedTotal.amount);

    expect(res.lines[0]?.dutyMethod).toBe("fta");
    expect(res.lines[0]?.duty.amount).toBe(0);
    expect(res.lines[1]?.dutyMethod).toBe("mfn");
    expect(res.lines[1]?.dutyRatePct).toBe(2.9);
    expect(res.lines[2]?.dutyMethod).toBe("mfn");
    expect(res.lines[2]?.dutyRatePct).toBe(12.0);
  });

  it("never silently guesses missing origin, missing HS6, or unsupported tariff schedules", () => {
    const missingOriginAndHs = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "USD",
      preferentialOriginProof: true,
      items: [
        {
          id: "no_origin",
          hs6: "900410",
          originCountry: null,
          quantity: 1,
          unitPrice: { amount: 10000, currency: "USD" },
          taxMode: "net",
        },
        {
          id: "no_hs",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 10000, currency: "USD" },
          taxMode: "net",
        },
      ],
    });

    const codes = missingOriginAndHs.unknowns.map((u) => u.code);
    expect(codes).toContain("MISSING_ORIGIN_COUNTRY");
    expect(codes).toContain("US_CH99_ORIGIN_REQUIRED");
    expect(codes).toContain("MISSING_HS6");

    // Country with VAT metadata but no Top-7 tariff schedule (AU)
    const auQuote = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "AU" },
      incoterms: "DAP",
      buyerType: "B2C",
      currency: "AUD",
      preferentialOriginProof: true,
      items: [
        {
          id: "au_item",
          hs6: "900410",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 150000, currency: "AUD" }, // > AUD 1,000 de minimis
          taxMode: "net",
        },
      ],
    });

    expect(auQuote.unknowns.some((u) => u.code === "UNSUPPORTED_TARIFF_JURISDICTION")).toBe(true);
    expect(auQuote.lines[0]?.dutyMethod).toBe("unknown");
    expect(auQuote.totals.importTax.amount).toBe(15000); // 10% AU GST still computed
    expect(auQuote.totals.dueOnDelivery.amount).toBe(15000);
    expect(auQuote.collection.payer).toBe("buyer");
  });

  it("applies 3-way de minimis (JP intrinsic, GB £135 duty-only, CH CHF 5 tax_amount) and brokerage tiers", () => {
    // Japan <= ¥10,000 intrinsic -> 0 duty AND 0 consumption tax
    const jpLow = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "US" },
      destination: { country: "JP" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "JPY",
      preferentialOriginProof: false,
      items: [
        {
          id: "jp_item",
          hs6: "900410",
          originCountry: "US",
          quantity: 1,
          unitPrice: { amount: 9000, currency: "JPY" },
          taxMode: "net",
        },
      ],
    });
    expect(jpLow.totals.duty.amount).toBe(0);
    expect(jpLow.totals.importTax.amount).toBe(0);
    expect(jpLow.totals.landedTotal.decimals).toBe(0);

    // UK <= £135 -> duty relief, but 20% UK VAT still applies
    const gbLow = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "US" },
      destination: { country: "GB" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "GBP",
      preferentialOriginProof: false,
      carrierBrokerage: {
        contractual: { amount: 500, currency: "GBP" },
        observedVariable: {
          min: { amount: 800, currency: "GBP" },
          max: { amount: 1500, currency: "GBP" },
          median: { amount: 1100, currency: "GBP" },
          sampleSize: 42,
        },
        contingent: [
          {
            code: "CUSTOMS_EXAM",
            description: "Physical customs inspection fee",
            amount: { amount: 3500, currency: "GBP" },
          },
        ],
      },
      items: [
        {
          id: "gb_item",
          hs6: "900410",
          originCountry: "US",
          quantity: 1,
          unitPrice: { amount: 10000, currency: "GBP" },
          taxMode: "net",
        },
      ],
    });
    expect(gbLow.lines[0]?.dutyMethod).toBe("de_minimis_relief");
    expect(gbLow.totals.duty.amount).toBe(0);
    // GBP 135 or less: VAT is due on the sale, not on import (VATA 1994, ss 7(5B), 37(A1)).
    expect(gbLow.totals.importTax.amount).toBe(0);
    // 20% of GBP 100 goods + GBP 5 contractual brokerage charged at checkout under DDP.
    expect(gbLow.totals.salesVat.amount).toBe(2100);
    expect(gbLow.totals.brokerageContractual.amount).toBe(500);
    expect(gbLow.carrierBrokerage?.observedVariable?.sampleSize).toBe(42);
    expect(gbLow.carrierBrokerage?.contingent).toHaveLength(1);

    // Switzerland: 8.1% VAT on CHF 50 = CHF 4.05 <= CHF 5 tax_amount threshold -> waived!
    const chLow = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "DE" },
      destination: { country: "CH" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "CHF",
      preferentialOriginProof: true,
      items: [
        {
          id: "ch_small",
          hs6: "900410",
          originCountry: "DE",
          quantity: 1,
          unitPrice: { amount: 5000, currency: "CHF" },
          taxMode: "net",
        },
      ],
    });
    expect(chLow.totals.importTax.amount).toBe(0);
    expect(chLow.trace.some((t) => t.step === "vat_tax_amount_de_minimis")).toBe(true);
  });

  it("treats domestic and intra-EU shipments as domestic with 0 customs duty", () => {
    const intraEu = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "DE" },
      destination: { country: "FR" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      preferentialOriginProof: true,
      items: [
        {
          id: "phone",
          hs6: "851713",
          originCountry: "CN",
          quantity: 1,
          unitPrice: { amount: 50000, currency: "EUR" },
          taxMode: "gross",
        },
      ],
    });

    expect(intraEu.lines[0]?.dutyMethod).toBe("domestic");
    expect(intraEu.totals.duty.amount).toBe(0);
    expect(intraEu.totals.originVatStripped.amount).toBe(0);
    expect(intraEu.totals.importTax.amount).toBe(0);
  });
  it("rejects duplicate line ids, which would break every per-line result", () => {
    const line = {
      id: "dup",
      hs6: "610910",
      originCountry: "US",
      quantity: 1,
      unitPrice: { amount: 10000, currency: "EUR" },
      taxMode: "net" as const,
    };
    const request = {
      asOf: "2026-12-05",
      origin: { country: "US" },
      destination: { country: "DE" },
      incoterms: "DDP" as const,
      buyerType: "B2C" as const,
      preferentialOriginProof: true,
      currency: "EUR",
      items: [line, { ...line, unitPrice: { amount: 30000, currency: "EUR" } }],
    };
    const parsed = QuoteRequestSchema.safeParse(request);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(["items", 1, "id"]);
    expect(() => quoteLandedCost(request)).toThrow(/Duplicate line id/);
  });

  it("warns that reduced VAT rates are not evaluated, naming them, instead of silently using the standard rate", () => {
    const quote = (country: string) =>
      quoteLandedCost({
        asOf: "2026-12-05",
        origin: { country: "CH" },
        destination: { country },
        currency: "EUR",
        incoterms: "DDP",
        buyerType: "B2B",
        preferentialOriginProof: true,
        items: [
          {
            id: "food",
            hs6: "610910",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 20000, currency: "EUR" },
            taxMode: "net",
          },
        ],
      });
    const at = quote("AT");
    expect(at.lines[0]?.importTaxRatePct).toBe(20);
    const warning = at.unknowns.find((u) => u.code === "REDUCED_VAT_RATE_NOT_EVALUATED");
    expect(warning?.severity).toBe("warning");
    expect(warning?.message).toContain("food");
    expect(warning?.message).toContain("13%");
    expect(warning?.message).toContain("10%");

    // Romania: 21% standard rate since 1 August 2025 (Codul fiscal art 291(1)); one reduced rate
    // of 11% (art 291(2)); the former 9% and 5% rates are gone.
    const ro = quote("RO");
    const roLine = ro.lines[0];
    expect(roLine?.importTaxRatePct).toBe(21);
    expect(roLine?.importTax.amount).toBe(Math.round(((roLine?.duty.amount ?? 0) + 20000) * 0.21));
    const roWarning = ro.unknowns.find((u) => u.code === "REDUCED_VAT_RATE_NOT_EVALUATED");
    expect(roWarning?.message).toContain("standard rate (21%)");
    expect(roWarning?.message).toContain("11% (");
    expect(roWarning?.message).not.toMatch(/\b(9|5|19)%/);

    // No warning where the destination has no reduced rate for imported goods
    const sg = quote("SG");
    expect(sg.totals.importTax.amount).toBeGreaterThan(0);
    expect(sg.unknowns.some((u) => u.code === "REDUCED_VAT_RATE_NOT_EVALUATED")).toBe(false);
  });
  it("needs no EUR rate for quotes that are not EU imports", () => {
    const res = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "US" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2C",
      preferentialOriginProof: true,
      currency: "MXN",
      items: [
        {
          id: "shirt",
          hs6: "610910",
          originCountry: "US",
          quantity: 1,
          unitPrice: { amount: 50000, currency: "MXN" },
          taxMode: "net",
        },
      ],
    });
    expect(res.currency).toBe("MXN");
    expect(res.totals.subtotal.amount).toBe(50000);
  });

  it("needs no EUR rate for an EU B2B import, where the EUR 150 IOSS test cannot matter", () => {
    const res = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "US" },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2B",
      preferentialOriginProof: true,
      currency: "MXN",
      items: [
        {
          id: "shirt",
          hs6: "610910",
          originCountry: "US",
          quantity: 1,
          unitPrice: { amount: 100000, currency: "MXN" },
          taxMode: "net",
        },
      ],
    });
    // 12% MFN duty on MXN 1,000.00 = MXN 120.00
    expect(res.totals.duty.amount).toBe(12000);
  });

  it("does not name lines in the reduced-rate warning when their VAT was waived", () => {
    // CH waives import VAT below its minimum collection amount
    const res = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "US" },
      destination: { country: "CH" },
      incoterms: "DDP",
      buyerType: "B2C",
      preferentialOriginProof: true,
      currency: "CHF",
      items: [
        {
          id: "cheap",
          hs6: "610910",
          originCountry: "US",
          quantity: 1,
          unitPrice: { amount: 1000, currency: "CHF" },
          taxMode: "net",
        },
      ],
    });
    expect(res.totals.importTax.amount).toBe(0);
    expect(res.trace.some((t) => t.step === "vat_tax_amount_de_minimis")).toBe(true);
    expect(res.unknowns.some((u) => u.code === "REDUCED_VAT_RATE_NOT_EVALUATED")).toBe(false);
    const taxSummary = res.trace.find((t) => t.step === "destination_tax_summary");
    expect(taxSummary?.description).toContain(
      "waived under VAT minimum collection threshold, no import VAT",
    );
    expect(taxSummary?.description).not.toContain("cif_plus_duty");
  });

  it("flags historical Romania VAT dates before 2025-08-01 instead of applying 21%", () => {
    const res = quoteLandedCost({
      asOf: "2025-07-31",
      origin: { country: "CH" },
      destination: { country: "RO" },
      incoterms: "DDP",
      buyerType: "B2C",
      preferentialOriginProof: true,
      currency: "EUR",
      items: [
        {
          id: "item1",
          hs6: "900410",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 20000, currency: "EUR" },
          taxMode: "net",
        },
      ],
    });
    expect(res.totals.importTax.amount).toBe(0);
    expect(res.unknowns.some((u) => u.code === "HISTORICAL_RULES_NOT_MODELLED")).toBe(true);
  });

  it("excludes wine (HS 2204) from Canada's CAD 20 courier reliefs, and keeps them for other goods", () => {
    // rules/evidence/claims/CA.json, CA.lv.engineLimitation: alcoholic beverages, tobacco and
    // e-cigarette goods (excludedHsPrefixes) are outside the remission orders.
    const caQuote = (hs6: string) =>
      quoteLandedCost({
        asOf: "2026-12-10",
        origin: { country: "CN" },
        destination: { country: "CA" },
        incoterms: "DAP",
        buyerType: "B2C",
        preferentialOriginProof: false,
        currency: "CAD",
        items: [
          {
            id: "line_1",
            hs6,
            originCountry: "CN",
            quantity: 1,
            unitPrice: { amount: 1500, currency: "CAD" },
            taxMode: "net",
          },
        ],
      });
    const wine = caQuote("220421");
    expect(wine.trace.some((t) => t.step.endsWith("de_minimis"))).toBe(false);
    expect(wine.unknowns.some((u) => u.code === "DE_MINIMIS_EXCLUDED_GOODS")).toBe(true);
    expect(wine.totals.importTax.amount).toBeGreaterThan(0);
    const shirt = caQuote("610910");
    expect(shirt.trace.map((t) => t.step)).toEqual(
      expect.arrayContaining(["duty_de_minimis", "vat_de_minimis"]),
    );
    expect(shirt.unknowns.some((u) => u.code === "DE_MINIMIS_EXCLUDED_GOODS")).toBe(false);
    expect(shirt.totals.importTax.amount).toBe(0);
  });

  it("excludes perfumes (HS 3303) from historical Romania EUR 150 duty relief and omits bee-feed from 2025-08-01 reduced-rate warning", () => {
    // Regulation (EC) No 1186/2009 art 24 excludes perfumes and toilet waters from the EUR 150 duty relief.
    const perfume = quoteLandedCost({
      asOf: "2025-07-31",
      origin: { country: "CH" },
      destination: { country: "RO" },
      incoterms: "DDP",
      buyerType: "B2C",
      preferentialOriginProof: false,
      currency: "EUR",
      items: [
        {
          id: "perfume1",
          hs6: "330300",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 5000, currency: "EUR" },
          taxMode: "net",
        },
      ],
    });
    expect(perfume.trace.some((t) => t.step === "duty_de_minimis")).toBe(false);
    expect(perfume.unknowns.some((u) => u.code === "DE_MINIMIS_EXCLUDED_GOODS")).toBe(true);

    // On 2025-08-01 (when 21% took effect, before Law 199/2026 added bee feed on 2026-10-18),
    // the reduced-rate warning must not quote later-added bee-feed scope text.
    const aug2025 = quoteLandedCost({
      asOf: "2025-08-01",
      origin: { country: "CH" },
      destination: { country: "RO" },
      incoterms: "DDP",
      buyerType: "B2C",
      preferentialOriginProof: true,
      currency: "EUR",
      items: [
        {
          id: "item1",
          hs6: "900410",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 20000, currency: "EUR" },
          taxMode: "net",
        },
      ],
    });
    expect(aug2025.totals.importTax.amount).toBe(4200);
    const reducedWarn = aug2025.unknowns.find((u) => u.code === "REDUCED_VAT_RATE_NOT_EVALUATED");
    expect(reducedWarn).toBeDefined();
    expect(reducedWarn?.message).not.toContain("bees");
    expect(reducedWarn?.message).toContain("Historical reduced-rate scopes");
  });
});
