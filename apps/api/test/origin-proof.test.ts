/**
 * Per-line proof of preferential origin for goods shipped from Switzerland: Swiss-assembled
 * spectacles (Swiss origin) and spectacles made in the EU and resold unaltered from Switzerland
 * (EU origin), to the EU, GB, the US and Canada. Research: docs/research/origin-proof-ch-eyewear.md.
 */
import { describe, expect, it } from "vitest";
import { quoteLandedCost } from "../src/customs/quote.js";
import type { OriginProof, QuoteLineOutput } from "../src/customs/schemas.js";

const quote = (
  to: string,
  currency: string,
  items: { id: string; originCountry: string; originProof?: OriginProof; hs6?: string }[],
  extra: Record<string, unknown> = {},
) =>
  quoteLandedCost({
    asOf: "2026-12-10",
    origin: { country: "CH" },
    destination: { country: to },
    incoterms: "DAP",
    buyerType: "B2C",
    currency,
    shipping: { amount: 1500, currency },
    items: items.map((i) => ({
      hs6: "900490",
      quantity: 1,
      unitPrice: { amount: 30000, currency },
      taxMode: "net",
      ...i,
    })),
    ...extra,
  });

const line = (res: ReturnType<typeof quoteLandedCost>, id: string): QuoteLineOutput => {
  const l = res.lines.find((x) => x.id === id);
  if (!l) throw new Error(`no line ${id}`);
  return l;
};
const codesOf = (res: ReturnType<typeof quoteLandedCost>, id: string) =>
  res.unknowns.filter((u) => u.lineId === id).map((u) => u.code);

describe("Swiss-assembled spectacles (Swiss origin)", () => {
  it("to the EU: 0% with an origin declaration, and names the declaration and its conditions", () => {
    const res = quote("DE", "EUR", [
      { id: "ch", originCountry: "CH", originProof: "origin_declaration" },
    ]);
    const l = line(res, "ch");
    expect(l.dutyMethod).toBe("fta");
    expect(l.duty.amount).toBe(0);
    expect(l.preference).toMatchObject({
      status: "applied",
      reason: "proof_stated",
      origin: "CH",
      ratePct: 0,
      proofStated: "origin_declaration",
      verification: "unverified",
    });
    expect(l.preference?.proof?.ruleId).toBe("eu-ch-origin-proof");
    expect(l.preference?.proof?.declarationText).toContain(
      "declares that, except where otherwise clearly indicated, these products are of CH preferential origin.",
    );
    expect(l.preference?.proof?.conditions.join(" ")).toContain("EUR 6,000");
    expect(l.preference?.proof?.retrospective).toContain("within two years after the importation");
    // The simple-assembly question is open: named, not decided.
    expect(codesOf(res, "ch")).toContain("ORIGIN_RULE_OPEN_QUESTION");
    expect(l.preference?.openQuestions?.[0]).toContain("simple assembly");
  });

  it("to GB: 0% under the UK–Switzerland agreement with an origin declaration", () => {
    const res = quote("GB", "GBP", [
      { id: "ch", originCountry: "CH", originProof: "origin_declaration" },
    ]);
    const l = line(res, "ch");
    expect(l.duty.amount).toBe(0);
    expect(l.preference?.program).toBe("UK–Switzerland Trade Agreement");
    expect(l.preference?.proof?.ruleId).toBe("gb-ch-origin-proof");
    expect(l.preference?.proof?.conditions.join(" ")).toContain("CUMULATION APPLIED WITH");
    expect(codesOf(res, "ch")).toContain("ORIGIN_RULE_OPEN_QUESTION");
  });

  it("names the list rule of heading 9004 only for spectacles, and no rule before it applies", () => {
    const lenses = quote("DE", "EUR", [
      { id: "lens", originCountry: "CH", originProof: "origin_declaration", hs6: "900150" },
    ]);
    const conditions = line(lenses, "lens").preference?.proof?.conditions.join(" ") ?? "";
    expect(conditions).toContain("EUR 6,000");
    expect(conditions).not.toContain("heading 9004");
    expect(codesOf(lenses, "lens")).not.toContain("ORIGIN_RULE_OPEN_QUESTION");

    const before = quote("DE", "EUR", [{ id: "ch", originCountry: "CH" }], { asOf: "2025-12-31" });
    expect(line(before, "ch").preference?.proof).toBeUndefined();
  });

  it("asks no origin question when the stated proof rules the preference out", () => {
    const res = quote("DE", "EUR", [{ id: "ch", originCountry: "CH", originProof: "none" }]);
    expect(line(res, "ch").dutyRatePct).toBe(2.9);
    expect(line(res, "ch").preference?.status).toBe("not_applied");
    expect(codesOf(res, "ch")).not.toContain("ORIGIN_RULE_OPEN_QUESTION");
  });
});

describe("spectacles made in the EU, resold unaltered from Switzerland (EU origin)", () => {
  it("to the EU: 0% (SWITZ 1007) with an origin declaration stating EU origin", () => {
    const res = quote("DE", "EUR", [
      { id: "cz", originCountry: "CZ", originProof: "origin_declaration" },
    ]);
    const l = line(res, "cz");
    expect(l.duty.amount).toBe(0);
    expect(l.preference).toMatchObject({ status: "applied", origin: "EU" });
    expect(l.preference?.proof?.ruleId).toBe("eu-reimport-from-ch-origin-proof");
    expect(l.preference?.proof?.declarationText).toContain("of EU preferential origin");
    expect(l.preference?.proof?.conditions.join(" ")).toContain("never Swiss origin");
  });

  it("to the EU with only the supplier's proof: MFN, and says to make out the declaration", () => {
    const res = quote("DE", "EUR", [
      { id: "cz", originCountry: "CZ", originProof: "supplier_declaration" },
    ]);
    const l = line(res, "cz");
    expect(l.dutyMethod).toBe("mfn");
    expect(l.dutyRatePct).toBe(2.9);
    expect(l.preference).toMatchObject({
      status: "not_applied",
      reason: "supplier_declaration_only",
    });
    const u = res.unknowns.find((x) => x.code === "PREFERENCE_SUPPLIER_PROOF_ONLY");
    expect(u?.message).toContain("stating EU origin");
    expect(u?.field).toBe("originProof");
  });

  it("to GB: MFN, with the range to 0% and the TCA conditions that decide it", () => {
    const res = quote("GB", "GBP", [
      { id: "cz", originCountry: "CZ", originProof: "origin_declaration" },
    ]);
    const l = line(res, "cz");
    expect(l.dutyRatePct).toBe(2);
    expect(l.dutyRange?.min.amount).toBe(0);
    expect(l.preference).toMatchObject({ status: "unknown", reason: "indirect_shipment" });
    const u = res.unknowns.find((x) => x.code === "PREFERENCE_INDIRECT_SHIPMENT");
    expect(u?.message).toContain("customs supervision");
    expect(u?.message).toContain("exporter located in a Party");
  });

  it("to the US: the Chapter 99 duty of the origin (EU), not of the country shipped from", () => {
    const res = quote("US", "USD", [
      { id: "cz", originCountry: "CZ" },
      { id: "ch", originCountry: "CH" },
    ]);
    const heading = (id: string) =>
      res.trace.find((t) => t.lineId === id && t.description.includes("9903.05."))?.description;
    expect(heading("cz")).toContain("9903.05.39");
    expect(heading("ch")).toContain("9903.05.74");
    expect(line(res, "cz").dutyRatePct).toBe(10);
    expect(line(res, "ch").dutyRatePct).toBe(12.5);
  });

  it("to Canada: CETA for any EU origin shipped directly, conditions named when shipped from CH", () => {
    const direct = quoteLandedCost({
      asOf: "2026-12-10",
      origin: { country: "CZ" },
      destination: { country: "CA", region: "ON" },
      incoterms: "DAP",
      buyerType: "B2C",
      currency: "CAD",
      originProof: "origin_declaration",
      items: [
        {
          id: "cz",
          hs6: "900490",
          originCountry: "CZ",
          quantity: 1,
          unitPrice: { amount: 30000, currency: "CAD" },
          taxMode: "net",
        },
      ],
    });
    expect(line(direct, "cz").duty.amount).toBe(0);
    expect(line(direct, "cz").preference?.program).toBe("CETA");

    const viaCh = quote("CA", "CAD", [
      { id: "cz", originCountry: "CZ", originProof: "origin_declaration" },
    ]);
    expect(line(viaCh, "cz").dutyRatePct).toBe(5);
    const u = viaCh.unknowns.find((x) => x.code === "PREFERENCE_INDIRECT_SHIPMENT");
    expect(u?.message).toContain("under customs control");
  });
});

describe("one order mixing both cases", () => {
  it("decides each line by its own origin and proof", () => {
    const res = quote("DE", "EUR", [
      { id: "ch", originCountry: "CH", originProof: "origin_declaration" },
      { id: "cz", originCountry: "CZ", originProof: "supplier_declaration" },
    ]);
    expect(line(res, "ch").dutyMethod).toBe("fta");
    expect(line(res, "cz").dutyMethod).toBe("mfn");
    expect(line(res, "ch").preference?.proof?.declarationText).toContain("CH preferential origin");
    expect(line(res, "cz").preference?.proof?.declarationText).toContain("EU preferential origin");
  });

  it("keeps preferentialOriginProof working: true is a proof of unnamed kind", () => {
    const res = quote("DE", "EUR", [{ id: "ch", originCountry: "CH" }], {
      preferentialOriginProof: true,
    });
    expect(line(res, "ch").dutyMethod).toBe("fta");
    expect(line(res, "ch").preference?.proofStated).toBe("unspecified");
  });

  it("returns no preference block for an origin without a preference", () => {
    const res = quote("DE", "EUR", [{ id: "cn", originCountry: "CN" }]);
    expect(line(res, "cn").preference).toBeUndefined();
  });
});
