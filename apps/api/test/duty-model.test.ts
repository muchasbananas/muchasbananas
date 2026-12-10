import { describe, expect, it } from "vitest";
import {
  captureFromArchive,
  decimalForms,
  extractAt,
  memoryArchiveStore,
  sha256Hex,
  verifyProvenance,
} from "../src/customs/duty/archive.js";
import {
  type DutyInputs,
  evaluateDuty,
  quantityFields,
  roundDuty,
} from "../src/customs/duty/evaluate.js";
import { lookupInputs } from "../src/customs/duty/inputs.js";
import { compileTariffFile } from "../src/customs/duty/legacy.js";
import {
  type DutyExpr,
  type DutySet,
  GoodsCodeSchema,
  type Measure,
  MeasureSchema,
} from "../src/customs/duty/model.js";
import {
  fromDecimal,
  rational,
  roundInteger,
  toDecimalString,
} from "../src/customs/duty/rational.js";
import { DUTY_ROUNDING } from "../src/customs/duty/rounding.js";
import { percentOf } from "../src/customs/money.js";
import { quoteLandedCost } from "../src/customs/quote.js";
import { activeReducedRates, loadDefaultRulePack, type RulePack } from "../src/customs/rulepack.js";
import { app } from "../src/index.js";

const POLICY = DUTY_ROUNDING.EU;
const inputs = (over: Partial<DutyInputs> = {}): DutyInputs => ({
  customsValueMinor: 100_000n,
  currency: "EUR",
  quantity: 1,
  fxRates: { EUR: 1, CHF: 0.94, JPY: 160 },
  ...over,
});
const exact = (expr: DutyExpr, over: Partial<DutyInputs> = {}) =>
  roundDuty(evaluateDuty(expr, inputs(over)), POLICY);
const perKgNet = (amount: string, currency = "EUR"): DutyExpr => ({
  op: "specific",
  amount,
  currency,
  per: { measure: "mass", unit: "kg", qualifier: "net" },
  perQuantity: "1",
});

describe("exact rationals", () => {
  it("reads decimals exactly, including the floats rule files hold", () => {
    expect(fromDecimal("2.9")).toEqual(rational(29n, 10n));
    expect(fromDecimal(0.1)).toEqual(rational(1n, 10n));
    expect(fromDecimal(1e-7)).toEqual(rational(1n, 10_000_000n));
    expect(toDecimalString(fromDecimal("17.90"))).toBe("17.9");
    expect(toDecimalString(rational(1n, 3n))).toBeNull();
    expect(() => fromDecimal("2.9%")).toThrow();
  });

  it("rounds halves by the named mode", () => {
    const half = rational(5n, 2n);
    expect(roundInteger(half, "half_away_from_zero")).toBe(3n);
    expect(roundInteger(rational(-5n, 2n), "half_away_from_zero")).toBe(-3n);
    expect(roundInteger(half, "half_even")).toBe(2n);
    expect(roundInteger(rational(7n, 2n), "half_even")).toBe(4n);
    expect(roundInteger(rational(26n, 10n), "down")).toBe(2n);
    expect(roundInteger(rational(21n, 10n), "up")).toBe(3n);
  });
});

describe("duty evaluator", () => {
  it("matches money.ts percentOf for every ad valorem rate and base (the migrated rates)", () => {
    const rates = [0, 2, 2.2, 2.5, 2.9, 5, 5.3, 10.9, 12, 16.5, 17.9, 18, 41.5, 0.125];
    for (const pct of rates) {
      for (const base of [0, 1, 7, 99, 101, 12_345, 99_999, 1_000_001]) {
        const out = exact(
          { op: "adValorem", pct: String(pct) },
          { customsValueMinor: BigInt(base) },
        );
        expect(out, `${pct}% of ${base}`).toEqual({
          min: percentOf(base, pct),
          max: percentOf(base, pct),
        });
      }
    }
  });

  it("evaluates a specific duty per 100 kg net from per-unit grams and the quantity", () => {
    // 1.7 EUR per 100 kg; 4 units of 12.5 kg = 50 kg -> 0.85 EUR = 85 cents.
    const expr: DutyExpr = {
      op: "specific",
      amount: "1.7",
      currency: "EUR",
      per: { measure: "mass", unit: "100kg", qualifier: "net" },
      perQuantity: "1",
    };
    expect(exact(expr, { quantity: 4, netWeightGrams: 12_500 })).toEqual({ min: 85, max: 85 });
  });

  it("converts a specific duty in another currency exactly, then rounds once", () => {
    // 3 CHF/kg, 1 kg, CHF->EUR at 1/0.94: 300 / 0.94 = 319.148... cents -> 319.
    expect(exact(perKgNet("3", "CHF"), { netWeightGrams: 1000 })).toEqual({ min: 319, max: 319 });
  });

  it("compound (sum), floor (max), ceiling (min) and clamp", () => {
    const av: DutyExpr = { op: "adValorem", pct: "8.8" };
    const kg = perKgNet("0.5");
    const w = { netWeightGrams: 3000 }; // 3 kg -> 150 cents; 8.8% of 1000.00 = 8800 cents
    expect(exact({ op: "sum", terms: [av, kg] }, w)).toEqual({ min: 8950, max: 8950 });
    expect(exact({ op: "max", terms: [{ op: "adValorem", pct: "0.1" }, kg] }, w)).toEqual({
      min: 150,
      max: 150,
    });
    expect(exact({ op: "min", terms: [av, kg] }, w)).toEqual({ min: 150, max: 150 });
    expect(exact({ op: "clamp", expr: av, max: kg }, w)).toEqual({ min: 150, max: 150 });
    expect(exact({ op: "clamp", expr: { op: "adValorem", pct: "0.01" }, min: kg }, w)).toEqual({
      min: 150,
      max: 150,
    });
  });

  it("a missing quantity gives an unbounded or bounded interval and names the input", () => {
    const av: DutyExpr = { op: "adValorem", pct: "10" };
    const sum = evaluateDuty({ op: "sum", terms: [av, perKgNet("1")] }, inputs());
    expect(sum.missing).toEqual(["netWeightGrams"]);
    expect(roundDuty(sum, POLICY)).toEqual({ min: 10_000, max: null });
    // "10% or 1 EUR/kg, whichever is the less": at most 10%, at least 0.
    const less = evaluateDuty({ op: "min", terms: [av, perKgNet("1")] }, inputs());
    expect(roundDuty(less, POLICY)).toEqual({ min: 0, max: 10_000 });
    const gross = evaluateDuty(
      {
        op: "specific",
        amount: "10",
        currency: "CHF",
        per: { measure: "mass", unit: "100kg", qualifier: "gross" },
        perQuantity: "1",
      },
      inputs(),
    );
    expect(gross.missing).toEqual(["grossWeightGrams"]);
    const alcohol = evaluateDuty(
      {
        op: "specific",
        amount: "16",
        currency: "EUR",
        per: { measure: "alcohol_volume", unit: "l", qualifier: "none" },
        perQuantity: "1",
      },
      inputs({ volumeLitres: 0.7 }),
    );
    expect(alcohol.missing).toEqual(["alcoholByVolumePct"]);
  });

  it("an unparsed duty or a missing FX rate is unknown, never 0", () => {
    const u = evaluateDuty({ op: "unparsed", raw: "Cond: A cert: D-018" }, inputs());
    expect(u.hi).toBeNull();
    expect(u.unparsed).toEqual(["Cond: A cert: D-018"]);
    const fx = evaluateDuty(perKgNet("1", "XAF"), inputs({ netWeightGrams: 1000 }));
    expect(fx.hi).toBeNull();
    expect(fx.missingFx).toEqual(["XAF"]);
  });

  it("lists the quantity inputs an expression needs", () => {
    expect(quantityFields({ op: "adValorem", pct: "5" })).toEqual([]);
    expect(
      quantityFields({
        op: "max",
        terms: [
          { op: "adValorem", pct: "5" },
          perKgNet("1"),
          {
            op: "specific",
            amount: "1",
            currency: "EUR",
            per: { measure: "count", unit: "pair", qualifier: "none" },
            perQuantity: "1",
          },
        ],
      }),
    ).toEqual(["netWeightGrams", "supplementaryUnits"]);
  });
});

describe("migration of rules/tariffs into measures", () => {
  const pack = loadDefaultRulePack();
  for (const jur of pack.manifest.jurisdictions) {
    it(`${jur}: every entry becomes valid goods codes, one MFN measure and one measure per preference`, () => {
      const file = pack.tariffs[jur];
      const set = compileTariffFile(file);
      for (const m of set.measures) MeasureSchema.parse(m);
      for (const g of set.goodsCodes) GoodsCodeSchema.parse(g);
      const entries = Object.values(file.entries);
      expect(set.measures.filter((m) => m.kind === "mfn")).toHaveLength(entries.length);
      expect(set.measures.filter((m) => m.kind === "preferential")).toHaveLength(
        entries.reduce((n, e) => n + Object.keys(e.ftaRates).length, 0),
      );
      for (const e of entries) {
        const mfn = set.measures.find((m) => m.id === `${jur}:${e.hs6}:mfn`);
        expect(mfn?.duty).toEqual({ op: "adValorem", pct: String(e.mfnRatePct) });
        expect(mfn?.claimPaths.duty).toEqual([`tariff.entries.${e.hs6}.mfnRatePct`]);
        expect(mfn?.validFrom).toBe(e.effectiveFrom);
      }
    });
  }

  it("turns an inclusive effectiveTo into an exclusive validTo", () => {
    const file = structuredClone(pack.tariffs.US);
    const entry = file.entries["900410"];
    if (!entry) throw new Error("fixture");
    entry.effectiveTo = "2026-12-31";
    const set = compileTariffFile(file);
    const m = set.measures.find((x) => x.id === "US:900410:mfn");
    expect(m?.validTo).toBe("2027-01-01");
    expect(set.goodsCodes.find((g) => g.code === "9004100000")?.validTo).toBe("2027-01-01");
  });
});

// ---------- quotes on duty data with specific duties (injected) ----------

const JP_HS6 = "220830";
function jpPack(
  duty: DutyExpr,
  codes: { code: string; validFrom: string; validTo: string | null }[],
) {
  const base = loadDefaultRulePack();
  const measure: Measure = MeasureSchema.parse({
    id: `JP:${JP_HS6}:mfn`,
    jurisdiction: "JP",
    goodsCode: JP_HS6,
    appliesToDescendants: true,
    kind: "mfn",
    geo: { include: ["*"] },
    preference: null,
    duty,
    validFrom: "2026-01-01",
    validTo: null,
    sourceUrl: "https://www.customs.go.jp/english/tariff/2026_12_03/data/e_22.htm",
  });
  const set: DutySet = {
    jurisdiction: "JP",
    currency: "JPY",
    measures: [measure],
    goodsCodes: codes.map((c) => ({
      jurisdiction: "JP" as const,
      code: c.code,
      hs6: JP_HS6,
      parent: JP_HS6,
      declarable: true,
      description: "Whisky (test fixture)",
      validFrom: c.validFrom,
      validTo: c.validTo,
    })),
  };
  return { ...base, dutySets: { JP: set } } satisfies RulePack;
}
const jpQuote = (pack: RulePack, item: Record<string, unknown> = {}, asOf = "2026-12-05") =>
  quoteLandedCost(
    {
      asOf,
      origin: { country: "GB" },
      destination: { country: "JP" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "JPY",
      preferentialOriginProof: true,
      items: [
        {
          id: "w",
          hs6: JP_HS6,
          originCountry: "GB",
          quantity: 2,
          unitPrice: { amount: 500_000, currency: "JPY" },
          taxMode: "net",
          ...item,
        },
      ],
    } as never,
    { rulePack: pack },
  );

describe("quotes with quantity inputs", () => {
  const perLitre: DutyExpr = {
    op: "specific",
    amount: "300",
    currency: "JPY",
    per: { measure: "alcohol_volume", unit: "l", qualifier: "none" },
    perQuantity: "1",
  };
  const pack = jpPack(perLitre, [{ code: "2208300000", validFrom: "2026-01-01", validTo: null }]);

  it("prices a specific duty exactly when the inputs are given", () => {
    // 2 bottles x 0.7 l x 40% = 0.56 l of pure alcohol x 300 JPY = 168 JPY.
    const res = jpQuote(pack, { volumeLitres: 0.7, alcoholByVolumePct: 40 });
    const line = res.lines[0];
    expect(line?.duty.amount).toBe(168);
    expect(line?.dutyMethod).toBe("mfn");
    expect(line?.dutyRatePct).toBeNull();
    expect(res.unknowns.map((u) => u.code)).not.toContain("INPUT_REQUIRED");
    expect(res.trace.find((t) => t.step === "tariff_mfn")?.description).toMatch(/300 JPY per l/);
  });

  it("returns an unknown duty and INPUT_REQUIRED naming each missing field", () => {
    const res = jpQuote(pack, { volumeLitres: 0.7 });
    const line = res.lines[0];
    expect(line?.dutyMethod).toBe("unknown");
    expect(line?.dutyRatePct).toBeNull();
    const req = res.unknowns.find((u) => u.code === "INPUT_REQUIRED");
    expect(req).toMatchObject({ lineId: "w", field: "alcoholByVolumePct", severity: "blocking" });
    expect(req?.message).toMatch(/alcoholByVolumePct/);
  });

  it("returns a dutyRange when the duty is bounded without the input", () => {
    const capped = jpPack({ op: "min", terms: [{ op: "adValorem", pct: "10" }, perLitre] }, [
      { code: "2208300000", validFrom: "2026-01-01", validTo: null },
    ]);
    const res = jpQuote(capped, {});
    const line = res.lines[0];
    expect(line?.dutyRange).toEqual({
      min: { amount: 0, currency: "JPY", decimals: 0 },
      max: { amount: 100_000, currency: "JPY", decimals: 0 },
    });
    expect(line?.duty.amount).toBe(100_000);
    const req = res.unknowns.find((u) => u.code === "INPUT_REQUIRED");
    expect(req).toMatchObject({ field: "volumeLitres", severity: "warning" });
    expect(req?.message).toMatch(/volumeLitres, alcoholByVolumePct/);
  });

  it("goods codes are in force by date: a code that ended is not loaded after its end", () => {
    const dated = jpPack(perLitre, [
      { code: "2208300010", validFrom: "2026-01-01", validTo: "2026-07-01" },
      { code: "2208300020", validFrom: "2026-07-01", validTo: null },
    ]);
    const before = jpQuote(
      dated,
      { nationalCode: "2208300010", volumeLitres: 1, alcoholByVolumePct: 40 },
      "2026-06-30",
    );
    expect(before.lines[0]?.duty.amount).toBe(240);
    const after = jpQuote(
      dated,
      { nationalCode: "2208300010", volumeLitres: 1, alcoholByVolumePct: 40 },
      "2026-07-01",
    );
    expect(after.unknowns.map((u) => u.code)).toContain("NATIONAL_CODE_NOT_LOADED");
    expect(after.lines[0]?.dutyMethod).toBe("unknown");
  });

  it("asks for a national code when measures are attached below the HS6", () => {
    const base = jpPack(perLitre, [{ code: "2208300000", validFrom: "2026-01-01", validTo: null }]);
    const set = base.dutySets.JP;
    if (!set) throw new Error("fixture");
    set.measures.push(
      MeasureSchema.parse({
        ...set.measures[0],
        id: "JP:2208300000:additional",
        goodsCode: "2208300000",
        kind: "additional",
      }),
    );
    const res = jpQuote(base, { volumeLitres: 1, alcoholByVolumePct: 40 });
    expect(res.unknowns.find((u) => u.code === "INPUT_REQUIRED")).toMatchObject({
      field: "nationalCode",
      severity: "blocking",
    });
  });
});

describe("GET /v1/customs/inputs", () => {
  it("lists nothing beyond the code for an ad valorem code, and the origin when preferences exist", async () => {
    const res = await app.request("/v1/customs/inputs?code=900410&to=DE");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      jurisdiction: string;
      loaded: boolean;
      nationalCodes: string[];
      inputs: { field: string }[];
    };
    expect(body.jurisdiction).toBe("EU");
    expect(body.loaded).toBe(true);
    expect(body.nationalCodes).toEqual(["9004101000", "9004109100", "9004109900"]);
    expect(body.inputs.map((i) => i.field)).toEqual(["originCountry"]);
    const withOrigin = (await (
      await app.request("/v1/customs/inputs?code=9004.10.10.00&to=DE&from=CH")
    ).json()) as {
      nationalCode: string;
      inputs: unknown[];
    };
    expect(withOrigin.nationalCode).toBe("9004101000");
    expect(withOrigin.inputs).toEqual([]);
  });

  it("names the quantity inputs of specific duties", () => {
    const pack = jpPack(
      {
        op: "specific",
        amount: "10",
        currency: "JPY",
        per: { measure: "mass", unit: "kg", qualifier: "gross" },
        perQuantity: "1",
      },
      [{ code: "2208300000", validFrom: "2026-01-01", validTo: null }],
    );
    const out = lookupInputs(pack, "JP", "2208300000", "GB", "2026-12-05", () => null);
    expect(out.inputs).toEqual([
      { field: "grossWeightGrams", reason: expect.any(String), measures: ["JP:220830:mfn"] },
    ]);
  });

  it("rejects bad parameters and unknown destinations", async () => {
    expect((await app.request("/v1/customs/inputs?code=9004&to=DE")).status).toBe(400);
    expect((await app.request("/v1/customs/inputs?code=900410&to=D")).status).toBe(400);
    expect((await app.request("/v1/customs/inputs?code=900410&to=DE&asOf=2026-1-1")).status).toBe(
      400,
    );
    expect((await app.request("/v1/customs/inputs?code=900410&to=ZZ")).status).toBe(404);
  });
});

describe("raw archive and locator verifier", () => {
  const json = new TextEncoder().encode(
    JSON.stringify([{ htsno: "9004.10.00.00", general: "2.5%", other: "40%" }]),
  );
  const csv = new TextEncoder().encode(
    'TARIFF,MFN,UST\n9004.10.00.00,5%,Free\n"0402.21.12","243% but not less than $2.82/kg",Free\n',
  );

  it("captures from the archived file and verifies the quote", async () => {
    const store = memoryArchiveStore();
    const sha = await sha256Hex(json);
    await store.put(sha, json, "application/json");
    const locator = { kind: "jsonPointer" as const, pointer: "/0/general" };
    const cap = await captureFromArchive(store, sha, locator);
    expect(cap).toEqual({ ok: true, extractedText: "2.5%" });
    expect(
      await verifyProvenance(
        store,
        { artifact: sha, locator, extractedText: "2.5%" },
        decimalForms("2.5"),
      ),
    ).toEqual([]);
  });

  it("fails on a changed quote, a quote without the value, a missing or tampered artifact, or a bad locator", async () => {
    const store = memoryArchiveStore();
    const sha = await sha256Hex(json);
    await store.put(sha, json, "application/json");
    const locator = { kind: "jsonPointer" as const, pointer: "/0/general" };
    expect(
      await verifyProvenance(store, { artifact: sha, locator, extractedText: "2.6%" }),
    ).toHaveLength(1);
    expect(
      await verifyProvenance(
        store,
        { artifact: sha, locator, extractedText: "2.5%" },
        decimalForms("4.5"),
      ),
    ).toHaveLength(1);
    const other = "0".repeat(64);
    expect(
      await verifyProvenance(store, { artifact: other, locator, extractedText: "2.5%" }),
    ).toEqual([`artifact ${other} is not in the archive`]);
    const tampered = memoryArchiveStore();
    await tampered.put(sha, new TextEncoder().encode("[]"), "application/json");
    expect(
      (await verifyProvenance(tampered, { artifact: sha, locator, extractedText: "2.5%" }))[0],
    ).toMatch(/hashes to/);
    expect(
      await verifyProvenance(store, {
        artifact: sha,
        locator: { kind: "jsonPointer", pointer: "/0/missing" },
        extractedText: "2.5%",
      }),
    ).toHaveLength(1);
  });

  it("resolves CSV cells (quoted fields) and text line ranges", () => {
    expect(extractAt(csv, { kind: "csvCell", delimiter: ",", row: 3, col: 1 })).toBe(
      "243% but not less than $2.82/kg",
    );
    expect(extractAt(csv, { kind: "csvCell", delimiter: ",", row: 9, col: 1 })).toBeNull();
    expect(extractAt(csv, { kind: "textLines", from: 2, to: 2 })).toBe("9004.10.00.00,5%,Free");
    expect(extractAt(csv, { kind: "textLines", from: 3, to: 2 })).toBeNull();
    expect(decimalForms("2.9")).toEqual(["2.9", "2,9"]);
  });
});

describe("reduced VAT rates with in-force dates", () => {
  const pack = loadDefaultRulePack();
  const se = pack.vatAndDeMinimis.countries.SE;
  if (!se) throw new Error("fixture");
  const dated = {
    ...se,
    reducedRates: [
      {
        ratePct: 6,
        category: "reduced" as const,
        label: "Reduced (6%)",
        scope: "Foodstuffs",
        appliesToImportGoods: true,
        effectiveFrom: "2026-04-01",
        effectiveTo: "2027-12-31",
      },
      {
        ratePct: 12,
        category: "reduced" as const,
        label: "Reduced (12%)",
        scope: "Foodstuffs",
        appliesToImportGoods: true,
        effectiveFrom: "2028-01-01",
      },
    ],
  };

  it("applies each rate from its own date", () => {
    expect(activeReducedRates(dated, "2027-12-31").map((r) => r.ratePct)).toEqual([6]);
    expect(activeReducedRates(dated, "2028-01-01").map((r) => r.ratePct)).toEqual([12]);
    expect(activeReducedRates(dated, "2026-03-31").map((r) => r.ratePct)).toEqual([]);
    expect(activeReducedRates(se, "2030-01-01")).toEqual(se.reducedRates);
  });

  it("the quote's reduced-rate warning names only the rates in force on the quote date", () => {
    const sePack: RulePack = {
      ...pack,
      vatAndDeMinimis: {
        ...pack.vatAndDeMinimis,
        countries: { ...pack.vatAndDeMinimis.countries, SE: dated },
      },
    };
    const quote = (asOf: string) =>
      quoteLandedCost(
        {
          asOf,
          origin: { country: "CH" },
          destination: { country: "SE" },
          currency: "EUR",
          items: [
            {
              id: "a",
              hs6: "610910",
              originCountry: "CH",
              quantity: 1,
              unitPrice: { amount: 50_000, currency: "EUR" },
            },
          ],
        } as never,
        { rulePack: sePack },
      ).unknowns.find((u) => u.code === "REDUCED_VAT_RATE_NOT_EVALUATED")?.message;
    expect(quote("2027-12-31")).toMatch(/6% \(Foodstuffs\)/);
    expect(quote("2027-12-31")).not.toMatch(/12%/);
    expect(quote("2028-01-01")).toMatch(/12% \(Foodstuffs\)/);
  });
});
