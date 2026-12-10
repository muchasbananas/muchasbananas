/**
 * Quote accuracy against carrier practice: what the quote assumes when the request does not
 * establish a fact the charges depend on (proof of origin), and the rule types added for it.
 */
import { describe, expect, it } from "vitest";
import { quoteLandedCost } from "../src/customs/quote.js";
import type { QuoteRequest } from "../src/customs/schemas.js";

const spectacles = (over: Partial<QuoteRequest> = {}): QuoteRequest => ({
  asOf: "2026-12-09",
  origin: { country: "CH" },
  destination: { country: "DE" },
  incoterms: "DDP",
  buyerType: "B2C",
  currency: "EUR",
  euIossImport: false,
  shipping: { amount: 2000, currency: "EUR" },
  items: [
    {
      id: "l1",
      nationalCode: "9004901000",
      originCountry: "CH",
      quantity: 1,
      unitPrice: { amount: 40000, currency: "EUR" },
      taxMode: "net",
    },
  ],
  ...over,
});

describe("proof of preferential origin (#61)", () => {
  it("charges MFN with a range down to the preference when the request does not state the proof", () => {
    const q = quoteLandedCost(spectacles());
    const line = q.lines[0];
    expect(line?.dutyMethod).toBe("mfn");
    expect(line?.dutyRatePct).toBe(2.9);
    // 2.9% of EUR 420 (goods and shipping)
    expect(line?.duty.amount).toBe(1218);
    expect(line?.dutyRange?.min.amount).toBe(0);
    expect(line?.dutyRange?.max.amount).toBe(1218);
    const u = q.unknowns.find((x) => x.code === "PREFERENCE_PROOF_UNKNOWN");
    expect(u?.lineId).toBe("l1");
    expect(u?.field).toBe("preferentialOriginProof");
    expect(u?.message).toContain(
      "Switzerland Agreement (TARIC tariff preference, Switzerland) at 0%",
    );
    expect(u?.message).toContain(
      "Proof required: Movement certificate EUR.1 or origin declaration",
    );
    expect(q.unknowns.some((x) => x.code === "PREFERENCE_NOT_CLAIMED")).toBe(false);
  });

  it("grants the preference only when the request states the proof, and drops the range when it denies it", () => {
    const proven = quoteLandedCost(spectacles({ preferentialOriginProof: true }));
    expect(proven.lines[0]?.dutyMethod).toBe("fta");
    expect(proven.lines[0]?.duty.amount).toBe(0);
    expect(proven.unknowns.some((x) => x.code.startsWith("PREFERENCE_"))).toBe(false);

    const denied = quoteLandedCost(spectacles({ preferentialOriginProof: false }));
    expect(denied.lines[0]?.duty.amount).toBe(1218);
    expect(denied.lines[0]?.dutyRange).toBeUndefined();
    expect(denied.unknowns.map((x) => x.code)).toContain("PREFERENCE_NOT_CLAIMED");
    expect(denied.unknowns.map((x) => x.code)).not.toContain("PREFERENCE_PROOF_UNKNOWN");
  });

  it("lets a line's own flag override the unset request", () => {
    const base = spectacles();
    const q = quoteLandedCost({
      ...base,
      items: base.items.map((i) => ({ ...i, preferentialOriginProof: true })),
    });
    expect(q.lines[0]?.dutyMethod).toBe("fta");
  });

  it("charges GB MFN 2% on Swiss spectacles without stated proof", () => {
    const q = quoteLandedCost(
      spectacles({
        destination: { country: "GB" },
        currency: "GBP",
        shipping: { amount: 0, currency: "GBP" },
        items: [
          {
            id: "l1",
            nationalCode: "9004901000",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 20000, currency: "GBP" },
            taxMode: "net",
          },
        ],
      }),
    );
    expect(q.lines[0]?.dutyRatePct).toBe(2);
    expect(q.lines[0]?.duty.amount).toBe(400);
    expect(q.unknowns.map((x) => x.code)).toContain("PREFERENCE_PROOF_UNKNOWN");
  });
});

describe("Canada: HST by province and zero-rated prescription eyewear (#60)", () => {
  const toCanada = (
    region: string | null,
    attrs: Record<string, unknown>,
    over: Partial<QuoteRequest> = {},
  ): QuoteRequest => ({
    asOf: "2026-12-09",
    origin: { country: "CH" },
    destination: { country: "CA", region },
    incoterms: "DDP",
    buyerType: "B2C",
    currency: "CAD",
    preferentialOriginProof: true,
    items: [
      {
        id: "l1",
        originCountry: "CH",
        quantity: 1,
        unitPrice: { amount: 48000, currency: "CAD" },
        taxMode: "net",
        vertical: "eyewear",
        verticalAttrs: attrs,
      },
    ],
    ...over,
  });
  const sunglasses = { category: "sunglasses", lensTint: "tinted", lensOpticallyWorked: false };
  const rate = (q: ReturnType<typeof quoteLandedCost>) => q.lines[0]?.importTaxRatePct;
  const codes = (q: ReturnType<typeof quoteLandedCost>) => q.unknowns.map((u) => u.code);

  it("charges the HST of the buyer's province, linked to the claims that prove the rate", () => {
    expect(rate(quoteLandedCost(toCanada("ON", sunglasses)))).toBe(13);
    expect(rate(quoteLandedCost(toCanada("CA-NS", sunglasses)))).toBe(14);
    expect(rate(quoteLandedCost(toCanada("pe", sunglasses)))).toBe(15);
    const q = quoteLandedCost(toCanada("ON", sunglasses));
    const step = q.trace.find((t) => t.step === "regional_rate");
    expect(step?.claims?.map((c) => c.id)).toEqual(
      expect.arrayContaining(["CA.hst.on.rate", "CA.hst.on.scope", "CA.hst.on.import"]),
    );
    expect(step?.verification).toBe("unverified");
    // The province decided the provincial rows: no generic warning that names them.
    expect(codes(q)).not.toContain("REGIONAL_RATE_REGION_MISSING");
    const generic = q.unknowns.find((u) => u.code === "REDUCED_VAT_RATE_NOT_EVALUATED");
    expect(generic?.message).toContain("rate for the buyer's region (13%)");
    expect(generic?.message).not.toContain("Ontario HST");
  });

  it("charges the GST only, with a warning, where the province is missing, unknown or has its own sales tax", () => {
    const missing = quoteLandedCost(toCanada(null, sunglasses));
    expect(rate(missing)).toBe(5);
    expect(codes(missing)).toContain("REGIONAL_RATE_REGION_MISSING");
    const unknown = quoteLandedCost(toCanada("XX", sunglasses));
    expect(rate(unknown)).toBe(5);
    expect(codes(unknown)).toContain("REGIONAL_RATE_REGION_UNKNOWN");
    const bc = quoteLandedCost(toCanada("BC", sunglasses));
    expect(rate(bc)).toBe(5);
    expect(codes(bc)).toContain("REGIONAL_TAX_NOT_EVALUATED");
    const ab = quoteLandedCost(toCanada("AB", sunglasses));
    expect(rate(ab)).toBe(5);
    expect(codes(ab).filter((c) => c.startsWith("REGIONAL_"))).toEqual([]);
  });

  it("charges a business buyer the GST only (commercial goods)", () => {
    const q = quoteLandedCost(toCanada("ON", sunglasses, { buyerType: "B2B" }));
    expect(rate(q)).toBe(5);
    expect(q.trace.find((t) => t.step === "regional_rate")?.description).toContain(
      "commercial goods",
    );
  });

  it("charges no GST or HST on prescription eyeglasses, and warns when the prescription is not stated", () => {
    const rx = quoteLandedCost(toCanada("ON", { category: "rx_spectacles", isPrescription: true }));
    expect(rate(rx)).toBe(0);
    expect(rx.totals.importTax.amount).toBe(0);
    const step = rx.trace.find((t) => t.step === "goods_rate_applied");
    expect(step?.ruleId).toBe("CA.eyewear.rx");
    expect(step?.verification).toBeUndefined();
    const rxSun = quoteLandedCost(toCanada("ON", { ...sunglasses, isPrescription: true }));
    expect(rate(rxSun)).toBe(0);

    const unstated = quoteLandedCost(toCanada("ON", { category: "rx_spectacles" }));
    expect(rate(unstated)).toBe(13);
    expect(codes(unstated)).toContain("REDUCED_VAT_RATE_CONDITIONAL");
  });

  it("leaves other destinations without a region rule unchanged", () => {
    const q = quoteLandedCost(spectacles({ destination: { country: "DE", region: "BY" } }));
    expect(q.trace.some((t) => t.step === "regional_rate")).toBe(false);
  });
});

describe("EU customs value: transport only up to the place of entry (#64)", () => {
  it("charges duty on the part of the shipping up to the border when the request states it, and VAT on all of it", () => {
    const q = quoteLandedCost(
      spectacles({
        preferentialOriginProof: false,
        shippingToEntry: { amount: 1200, currency: "EUR" },
      }),
    );
    const line = q.lines[0];
    // 2.9% of EUR 412 (goods and EUR 12 of the EUR 20 shipping)
    expect(line?.duty.amount).toBe(1195);
    // 19% of EUR 400 + EUR 20 shipping + EUR 11.95 duty + the EUR 2 Union handling fee
    expect(line?.importTax.amount).toBe(8245);
    const step = q.trace.find((t) => t.step === "customs_value_transport");
    expect(step?.claims?.map((c) => c.id)).toEqual([
      "EU.valuation.transport",
      "EU.valuation.vatTransport",
    ]);
    expect(step?.verification).toBe("unverified");
    expect(q.unknowns.map((u) => u.code)).not.toContain("CUSTOMS_VALUE_TRANSPORT_UNSTATED");
  });

  it("keeps the whole shipping in the duty base, and warns, when the request does not state it", () => {
    const q = quoteLandedCost(spectacles({ preferentialOriginProof: false }));
    expect(q.lines[0]?.duty.amount).toBe(1218);
    expect(q.unknowns.map((u) => u.code)).toContain("CUSTOMS_VALUE_TRANSPORT_UNSTATED");
  });

  it("caps the stated part at the shipping charge, and says nothing when no duty is charged on shipping", () => {
    const capped = quoteLandedCost(
      spectacles({
        preferentialOriginProof: false,
        shippingToEntry: { amount: 9999, currency: "EUR" },
      }),
    );
    expect(capped.lines[0]?.duty.amount).toBe(1218);
    const free = quoteLandedCost(spectacles({ preferentialOriginProof: true }));
    expect(free.unknowns.map((u) => u.code)).not.toContain("CUSTOMS_VALUE_TRANSPORT_UNSTATED");
    const gb = quoteLandedCost(
      spectacles({ destination: { country: "GB" }, preferentialOriginProof: false }),
    );
    expect(gb.unknowns.map((u) => u.code)).not.toContain("CUSTOMS_VALUE_TRANSPORT_UNSTATED");
  });
});

describe("Swiss import VAT base: carrier charges related to the transport (#62)", () => {
  const toSwitzerland = (over: Partial<QuoteRequest> = {}): QuoteRequest => ({
    asOf: "2026-12-09",
    origin: { country: "CZ" },
    destination: { country: "CH" },
    incoterms: "DAP",
    buyerType: "B2B",
    currency: "CHF",
    preferentialOriginProof: true,
    items: [
      {
        id: "l1",
        hs6: "900150",
        originCountry: "CZ",
        quantity: 1,
        unitPrice: { amount: 30000, currency: "CHF" },
        taxMode: "net",
      },
    ],
    ...over,
  });

  it("adds the carrier charges the request states to the import VAT base", () => {
    const without = quoteLandedCost(toSwitzerland());
    const withFee = quoteLandedCost(
      toSwitzerland({ carrierBrokerage: { contractual: { amount: 2000, currency: "CHF" } } }),
    );
    // 8.1% of CHF 20
    expect(withFee.totals.importTax.amount - without.totals.importTax.amount).toBe(162);
    expect(withFee.totals.duty.amount).toBe(without.totals.duty.amount);
    const step = withFee.trace.find((t) => t.step === "import_vat_related_costs");
    expect(step?.description).toContain("Art. 54 Abs. 3 Bst. b");
    expect(step?.verification).toBe("unverified");
    expect(step?.claims?.map((c) => c.id)).toEqual([
      "CH.importVat.relatedCosts",
      "CH.importVat.carrierCharges",
    ]);
    expect(step?.claims?.[0]?.url).toBe(
      "https://muchasbananas.com/customs/calculation/ch#claim-CH.importVat.relatedCosts",
    );
    expect(without.unknowns.map((u) => u.code)).toContain("IMPORT_VAT_RELATED_COSTS_UNSTATED");
    expect(withFee.unknowns.map((u) => u.code)).not.toContain("IMPORT_VAT_RELATED_COSTS_UNSTATED");
  });

  it("leaves other destinations' import VAT base without the carrier charges", () => {
    const fee = { carrierBrokerage: { contractual: { amount: 2000, currency: "EUR" } } };
    const a = quoteLandedCost(spectacles({ preferentialOriginProof: true, incoterms: "DAP" }));
    const b = quoteLandedCost(
      spectacles({ preferentialOriginProof: true, incoterms: "DAP", ...fee }),
    );
    expect(b.totals.importTax.amount).toBe(a.totals.importTax.amount);
  });
});

describe("proof of origin under a flat duty per item (#61)", () => {
  it("charges the flat duty when the proof is unknown, and says the preference would keep the rate", () => {
    const low = (proof?: boolean) =>
      quoteLandedCost(
        spectacles({
          ...(proof !== undefined && { preferentialOriginProof: proof }),
          items: [
            {
              id: "l1",
              nationalCode: "9004901000",
              originCountry: "CH",
              quantity: 1,
              unitPrice: { amount: 10000, currency: "EUR" },
              taxMode: "net",
            },
          ],
          shipping: { amount: 0, currency: "EUR" },
        }),
      );
    const unknown = low();
    expect(unknown.lines[0]?.dutyMethod).toBe("eu_low_value_per_item");
    expect(unknown.unknowns.map((u) => u.code)).toContain("PREFERENCE_PROOF_UNKNOWN");
    expect(unknown.unknowns.find((u) => u.code === "PREFERENCE_PROOF_UNKNOWN")?.message).toContain(
      "instead of the flat duty per item",
    );
    const proven = low(true);
    expect(proven.lines[0]?.dutyMethod).toBe("fta");
    expect(proven.unknowns.map((u) => u.code)).not.toContain("PREFERENCE_PROOF_UNKNOWN");
  });
});
