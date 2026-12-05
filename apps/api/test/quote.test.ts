import { describe, expect, it } from "vitest";
import { quoteLandedCost } from "../src/customs/quote.js";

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
    expect(res.rulesetVersion).toBe("2026.12.05");
    expect(res.effectiveAt).toBe("2026-12-05");
    expect(res.unknowns).toEqual([]);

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
    expect(res.trace.some((t) => t.sourceUrl?.includes("trade-tariff.service.gov.uk"))).toBe(true);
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
      expect(res.unknowns).toEqual([]);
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

      const origins = parcel({
        items: [usShirt("a", 5000), { ...usShirt("b", 5000), originCountry: "CN" }],
      });
      expect(origins.totals.duty.amount).toBe(600);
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

    it("keeps line totals summing to the landed total when the handling fee applies", () => {
      const res = parcel({ euIossImport: true });
      const sum = res.lines.reduce((acc, l) => acc + l.lineLandedTotal.amount, 0);
      expect(sum).toBe(res.totals.landedTotal.amount);
    });
  });

  it("stacks US Chapter 99 rules with add, cap_total, and bitemporal override modes", () => {
    // 1. CN origin -> add stacking: 2.0% MFN + 7.5% Sec 301 + 20.0% Ch.99 = 29.5% on FOB value
    const cnToUs = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "USD",
      shipping: { amount: 2500, currency: "USD" },
      preferentialOriginProof: true,
      items: [
        {
          id: "cn_sg",
          hs6: "900410",
          originCountry: "CN",
          quantity: 1,
          unitPrice: { amount: 10000, currency: "USD" },
          taxMode: "net",
        },
      ],
    });

    expect(cnToUs.lines[0]?.dutyMethod).toBe("ch99_stacked");
    expect(cnToUs.lines[0]?.dutyRatePct).toBe(29.5);
    // US uses FOB valuation base -> shipping excluded from duty base -> 29.5% of $100 = $29.50
    expect(cnToUs.lines[0]?.duty.amount).toBe(2950);
    expect(cnToUs.totals.importTax.amount).toBe(0);

    // 2. DE (EU) origin cotton T-shirt (16.5% MFN) -> cap_total 15.0%
    const deToUs = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "DE" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "USD",
      preferentialOriginProof: true,
      items: [
        {
          id: "de_tshirt",
          hs6: "610910",
          originCountry: "DE",
          quantity: 1,
          unitPrice: { amount: 10000, currency: "USD" },
          taxMode: "net",
        },
      ],
    });

    expect(deToUs.lines[0]?.dutyRatePct).toBe(15.0);
    expect(deToUs.lines[0]?.duty.amount).toBe(1500);

    // 3. Bitemporal CH -> US: May 2026 (2.0% + 10.0% add = 12.0%) vs Dec 2026 (5.0% override)
    const chMay = quoteLandedCost({
      asOf: "2026-05-01",
      origin: { country: "CH" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "USD",
      preferentialOriginProof: true,
      items: [
        {
          id: "ch_sg",
          hs6: "900410",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 10000, currency: "USD" },
          taxMode: "net",
        },
      ],
    });
    expect(chMay.lines[0]?.dutyRatePct).toBe(12.0);
    expect(chMay.lines[0]?.duty.amount).toBe(1200);

    const chDec = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "USD",
      preferentialOriginProof: true,
      items: [
        {
          id: "ch_sg",
          hs6: "900410",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 10000, currency: "USD" },
          taxMode: "net",
        },
      ],
    });
    expect(chDec.lines[0]?.dutyRatePct).toBe(5.0);
    expect(chDec.lines[0]?.duty.amount).toBe(500);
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
    expect(gbLow.totals.importTax.amount).toBe(2000);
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
});
