import { beforeEach, describe, expect, it } from "vitest";
import { SERVICE_BINDING_CALL } from "../src/env.js";
import { app } from "../src/index.js";
import { resetRateLimitStateForTests } from "../src/middleware/caller.js";

describe("Hono Worker API (/v1/customs/*, /v1/openapi.json, limits & headers)", () => {
  beforeEach(() => {
    resetRateLimitStateForTests();
  });

  it("serves root, /health, /v1/openapi.json, and /v1/customs/coverage with required headers", async () => {
    const res = await app.request("/v1/customs/coverage");
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Ruleset-Version")).toBe("2026.12.10.7");
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
    expect(res.headers.get("X-RateLimit-Limit")).toBe("30");
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=3600");

    const body = (await res.json()) as { countryCount: number; verticals: string[] };
    expect(body.countryCount).toBe(38);
    expect(body.verticals).toContain("eyewear");

    const openapi = await app.request("/v1/openapi.json");
    expect(openapi.status).toBe(200);
    const spec = (await openapi.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/v1/customs/quote"]).toBeDefined();
  });

  it("reports the API release version (apps/api/package.json), build and data version", async () => {
    const pkg = (await import("../package.json")).default as { version: string };
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+(-rc\.\d+)?$/);

    const health = await app.request("/health");
    expect(health.headers.get("X-API-Version")).toBe(pkg.version);
    const body = (await health.json()) as {
      version: string;
      build: { time: string | null; commit: string | null };
      rulesetVersion: string;
    };
    expect(body.version).toBe(pkg.version);
    expect(body.build).toEqual({ time: null, commit: null });
    expect(body.rulesetVersion).toBe("2026.12.10.7");

    const spec = (await (await app.request("/v1/openapi.json")).json()) as {
      info: { version: string; "x-ruleset-version": string };
    };
    expect(spec.info.version).toBe(pkg.version);
    expect(spec.info["x-ruleset-version"]).toBe("2026.12.10.7");
  });

  it("handles POST /v1/customs/quote, POST /v1/customs/requirements, GET tariffs & countries", async () => {
    const quoteRes = await app.request("/v1/customs/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2026-12-05",
        origin: { country: "CH", originVatRate: 8.1 },
        destination: { country: "DE" },
        incoterms: "DDP",
        buyerType: "B2C",
        currency: "EUR",
        discount: { amount: 2000, currency: "EUR" },
        shipping: { amount: 1200, currency: "EUR" },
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
      }),
    });
    expect(quoteRes.status).toBe(200);
    const quote = (await quoteRes.json()) as {
      basis: string;
      totals: { checkoutTotal: { amount: number } };
    };
    expect(quote.basis).toBe("estimate");
    // No preferentialOriginProof: the Swiss preference is not granted (MFN 2.9% duty).
    expect(quote.totals.checkoutTotal.amount).toBe(26198);

    const reqRes = await app.request("/v1/customs/requirements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: { country: "CH" },
        destination: { country: "KR" },
        incoterms: "DAP",
        buyerType: "B2C",
        currency: "USD",
        items: [
          {
            id: "k1",
            hs6: "900410",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 10000, currency: "USD" },
          },
        ],
      }),
    });
    expect(reqRes.status).toBe(200);
    const reqBody = (await reqRes.json()) as { blockers: Array<{ code: string }> };
    expect(reqBody.blockers.map((b) => b.code)).toContain("MISSING_BUYER_ID_PCCC");

    const tariffRes = await app.request("/v1/customs/tariffs/EU/900410");
    expect(tariffRes.status).toBe(200);
    const tariff = (await tariffRes.json()) as { entry: { mfnRatePct: number } };
    expect(tariff.entry.mfnRatePct).toBe(2.9);

    const countryRes = await app.request("/v1/customs/countries/DE");
    expect(countryRes.status).toBe(200);
    const country = (await countryRes.json()) as { country: { standardRatePct: number } };
    expect(country.country.standardRatePct).toBe(19);
  });

  it("returns 400 unsupported_currency, not 500, when a quote needs a missing FX rate", async () => {
    const res = await app.request("/v1/customs/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2026-12-05",
        origin: { country: "US" },
        destination: { country: "DE" },
        buyerType: "B2C",
        currency: "MXN",
        items: [
          {
            id: "shirt",
            hs6: "610910",
            originCountry: "US",
            quantity: 1,
            unitPrice: { amount: 100000, currency: "MXN" },
          },
        ],
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; currency: string };
    expect(body.error).toBe("unsupported_currency");
    expect(body.currency).toBe("MXN");
  });

  it("links Austria API outputs to the claims they rely on, and policy blockers to the policy", async () => {
    const page = "https://muchasbananas.com/customs/countries/at";
    const item = {
      id: "l1",
      hs6: "610910",
      originCountry: "CH",
      quantity: 1,
      unitPrice: { amount: 5000, currency: "EUR" },
    };
    const base = {
      origin: { country: "CH" },
      destination: { country: "AT" },
      incoterms: "DDP",
      currency: "EUR",
      items: [item],
    };
    type Linked = {
      verification?: string;
      step?: string;
      code?: string;
      sourceUrl?: string;
      citation?: string;
      claims?: { id: string; kind: string }[];
    };

    const req = await app.request("/v1/customs/requirements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...base,
        asOf: "2026-12-05",
        buyerType: "B2B",
        buyerIdsProvided: { vat_number: "DE123" },
      }),
    });
    const rb = (await req.json()) as {
      blockers: Linked[];
      requiredDocuments: {
        code: string;
        required: boolean;
        sourceUrl?: string;
        verification?: string;
      }[];
    };
    const invalid = rb.blockers.find((b) => b.code === "INVALID_BUYER_ID_VAT_NUMBER");
    expect(invalid?.sourceUrl).toBe(`${page}#claim-AT.buyer.vat.format`);
    expect(invalid?.claims).toEqual([
      expect.objectContaining({ id: "AT.buyer.vat.format", kind: "policy" }),
    ]);
    expect(invalid?.citation).toBeUndefined();
    const invoice = rb.requiredDocuments.find((d) => d.code === "COMMERCIAL_INVOICE");
    expect(invoice?.required).toBe(true);
    expect(invoice?.verification).toBe("unverified");
    expect(invoice?.sourceUrl).toBeUndefined();
    const cn23 = rb.requiredDocuments.find((d) => d.code === "CN23");
    expect(cn23?.required).toBe(false);
    expect(cn23?.verification).toBe("unverified");
    expect(cn23?.sourceUrl).toBeUndefined();

    const quote = await app.request("/v1/customs/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...base, asOf: "2026-06-01", buyerType: "B2C" }),
    });
    const qb = (await quote.json()) as { trace: Linked[] };
    const ids = (step: string) => qb.trace.find((t) => t.step === step)?.claims?.map((c) => c.id);
    expect(ids("destination_tax_summary")).toEqual(["AT.vat.standard.rate", "AT.vat.base"]);
    expect(ids("duty_de_minimis")).toEqual(["AT.lv.dutyRelief.name", "AT.lv.dutyRelief.status"]);
    const tax = qb.trace.find((t) => t.step === "destination_tax_summary");
    expect(tax?.verification, "tax step rests on evidenced claims").toBeUndefined();
    for (const t of qb.trace) {
      if (t.sourceUrl?.startsWith(page))
        expect(t.sourceUrl === page || t.sourceUrl.startsWith(`${page}#claim-`)).toBe(true);
    }
  });

  it("serves Austria with claim-level evidence and no legacy citations", async () => {
    const res = await app.request("/v1/customs/countries/AT");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      verification: string;
      citations: unknown[];
      country: { originDeclarationThreshold: unknown; reducedRates: { ratePct: number }[] };
      evidence: {
        page: string;
        claims: {
          id: string;
          dataPaths: string[];
          evidence?: {
            pinpoint: string;
            quote: string;
            snapshotSha256: string;
            snapshotUrl: string;
            viewerUrl: string;
            captureUrl?: string;
          }[];
        }[];
      };
    };
    expect(body.verification).toBe("claim_level_evidence");
    expect(body.citations).toEqual([]);
    expect(body.country.originDeclarationThreshold).toBeNull();
    expect(body.evidence.page).toBe("https://muchasbananas.com/customs/countries/at");

    // Every rate the API returns is a data path of a claim whose own quote states that rate.
    for (const { ratePct } of body.country.reducedRates) {
      const claim = body.evidence.claims.find((c) =>
        c.dataPaths.includes(`country.reducedRates[ratePct=${ratePct}].ratePct`),
      );
      const shown = String(ratePct).replace(".", ",");
      expect(
        claim?.evidence?.some((e) => e.quote.includes(`${shown}%`)),
        `${ratePct}%`,
      ).toBe(true);
    }
    const r49 = body.evidence.claims.find((c) => c.id === "AT.vat.r4_9.rate");
    expect(r49?.evidence?.[0]?.pinpoint).toBe("s 10(1a)");
    const e49 = r49?.evidence?.[0];
    expect(e49?.viewerUrl).toMatch(
      /^https:\/\/muchasbananas\.com\/evidence\/view\/\?ref=at-ustg-s10--[0-9a-f]{14}$/,
    );
    expect(e49?.snapshotUrl).toBe(
      `https://muchasbananas.com/evidence/archive/${e49?.snapshotSha256}.html.gz`,
    );
    // A screenshot is optional; when one is kept it is still linked.
    if (e49?.captureUrl)
      expect(e49.captureUrl).toMatch(/^https:\/\/muchasbananas\.com\/evidence\//);

    const legacy = (await (await app.request("/v1/customs/countries/DE")).json()) as {
      verification: string;
      evidence: unknown;
    };
    expect(legacy.verification).toBe("unverified");
    expect(legacy.evidence).toBeNull();
  });

  it("serves Romania at 21% and 11% with claim-level evidence, and links its tax step", async () => {
    const res = await app.request("/v1/customs/countries/RO");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      verification: string;
      citations: unknown[];
      country: { standardRatePct: number; reducedRates: { ratePct: number }[] };
      evidence: {
        page: string;
        claims: { id: string; dataPaths: string[]; evidence?: { quote: string }[] }[];
      };
    };
    expect(body.verification).toBe("claim_level_evidence");
    expect(body.citations).toEqual([]);
    expect(body.country.standardRatePct).toBe(21);
    expect(body.country.reducedRates.map((r) => r.ratePct)).toEqual([11]);
    expect(body.evidence.page).toBe("https://muchasbananas.com/customs/countries/ro");
    for (const [path, rate] of [
      ["country.standardRatePct", 21],
      ["country.reducedRates[ratePct=11].ratePct", 11],
    ] as const) {
      const claim = body.evidence.claims.find((c) => c.dataPaths.includes(path));
      expect(
        claim?.evidence?.some((e) => e.quote.includes(`${rate}%`)),
        path,
      ).toBe(true);
    }

    const quote = await app.request("/v1/customs/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2026-12-05",
        origin: { country: "CH" },
        destination: { country: "RO" },
        incoterms: "DDP",
        buyerType: "B2B",
        currency: "EUR",
        items: [
          {
            id: "l1",
            hs6: "610910",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
          },
        ],
      }),
    });
    const qb = (await quote.json()) as {
      lines: { importTaxRatePct: number }[];
      trace: {
        step?: string;
        description?: string;
        verification?: string;
        claims?: { id: string }[];
      }[];
    };
    expect(qb.lines[0]?.importTaxRatePct).toBe(21);
    const tax = qb.trace.find((t) => t.step === "destination_tax_summary");
    expect(tax?.claims?.map((c) => c.id)).toEqual([
      "RO.vat.standard.rate",
      "RO.vat.base",
      "RO.vat.engineBase",
    ]);
    expect(tax?.verification).toBe("unverified");
    expect(tax?.description).toContain("estimated import base: cif_plus_duty");

    // The VAT ID format check is our policy: the blocker must not call it a legal format.
    const req = await app.request("/v1/customs/requirements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2026-12-05",
        origin: { country: "CH" },
        destination: { country: "RO" },
        incoterms: "DDP",
        buyerType: "B2B",
        currency: "EUR",
        buyerIdsProvided: { vat_number: "DE123" },
        items: [
          {
            id: "l1",
            hs6: "610910",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
          },
        ],
      }),
    });
    const rb = (await req.json()) as {
      requiredDocuments: {
        code: string;
        required: boolean;
        reason: string;
        sourceUrl?: string;
        verification?: string;
      }[];
      blockers: { code: string; message: string; claims?: { id: string; kind: string }[] }[];
      trace: { step?: string; sourceUrl?: string; verification?: string }[];
    };
    const reqTrace = rb.trace.find((t) => t.step === "requirements_evaluated");
    expect(reqTrace?.sourceUrl).toBeUndefined();
    expect(reqTrace?.verification).toBe("unverified");
    // Commercial invoice and CN23 operational hints must not cite the verified Romania country page.
    const invoice = rb.requiredDocuments.find((d) => d.code === "COMMERCIAL_INVOICE");
    expect(invoice).toBeDefined();
    expect(invoice?.required).toBe(true);
    expect(invoice?.verification).toBe("unverified");
    expect(invoice?.sourceUrl).toBeUndefined();
    expect(invoice?.reason).toContain("unverified");
    const cn23 = rb.requiredDocuments.find((d) => d.code === "CN23");
    expect(cn23).toBeDefined();
    expect(cn23?.required).toBe(false);
    expect(cn23?.verification).toBe("unverified");
    expect(cn23?.sourceUrl).toBeUndefined();
    expect(cn23?.reason).toContain("unverified");
    const prefProof = rb.requiredDocuments.find((d) => d.code === "PREFERENTIAL_ORIGIN_PROOF");
    expect(prefProof).toBeDefined();
    expect(prefProof?.sourceUrl).toBeUndefined();
    expect(prefProof?.verification).toBe("unverified");
    // With an approved exporter / REX number, ORIGIN_DECLARATION also omits the Romania page URL and stays unverified.
    const reqWithRex = await app.request("/v1/customs/requirements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2026-12-05",
        origin: { country: "CH" },
        destination: { country: "RO" },
        incoterms: "DDP",
        buyerType: "B2B",
        currency: "EUR",
        merchantCompliance: { rexOrApprovedExporterNumber: "CHREX12345" },
        items: [
          {
            id: "l1",
            hs6: "610910",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
          },
        ],
      }),
    });
    const rbRex = (await reqWithRex.json()) as {
      requiredDocuments: { code: string; sourceUrl?: string; verification?: string }[];
    };
    const origDecl = rbRex.requiredDocuments.find((d) => d.code === "ORIGIN_DECLARATION");
    expect(origDecl).toBeDefined();
    expect(origDecl?.sourceUrl).toBeUndefined();
    expect(origDecl?.verification).toBe("unverified");
    const invalid = rb.blockers.find((b) => b.code === "INVALID_BUYER_ID_VAT_NUMBER");
    expect(invalid?.message).toContain("Muchas Bananas policy, not a legal format of Romania");
    expect(invalid?.message).not.toContain("required format");
    expect(invalid?.claims).toEqual([
      expect.objectContaining({ id: "RO.buyer.vat.format", kind: "policy" }),
    ]);

    // Historical perfume shipment (HS 330300) to Romania on 2025-07-31 must not receive verified duty_de_minimis.
    const perfumeRes = await app.request("/v1/customs/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2025-07-31",
        origin: { country: "CH" },
        destination: { country: "RO" },
        incoterms: "DDP",
        buyerType: "B2C",
        preferentialOriginProof: false,
        currency: "EUR",
        items: [
          {
            id: "p1",
            hs6: "330300",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
            taxMode: "net",
          },
        ],
      }),
    });
    const perfumeBody = (await perfumeRes.json()) as {
      trace: { step: string }[];
      unknowns: { code: string }[];
    };
    expect(perfumeBody.trace.some((t) => t.step === "duty_de_minimis")).toBe(false);
    expect(perfumeBody.unknowns.some((u) => u.code === "DE_MINIMIS_EXCLUDED_GOODS")).toBe(true);

    // Historical classified shipment (HS 900410, €50) on 2026-06-30 receives duty relief, but the
    // step stays unverified because the Reg 1186/2009 art 24 HS-prefix exclusions are unverified.
    const classifiedLowRes = await app.request("/v1/customs/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2026-06-30",
        origin: { country: "CH" },
        destination: { country: "RO" },
        incoterms: "DDP",
        buyerType: "B2C",
        currency: "EUR",
        items: [
          {
            id: "l1",
            hs6: "900410",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
          },
        ],
      }),
    });
    const classifiedLow = (await classifiedLowRes.json()) as {
      totals: { duty: { amount: number } };
      trace: { step?: string; verification?: string; claims?: { id: string }[] }[];
    };
    expect(classifiedLow.totals.duty.amount).toBe(0);
    const reliefStep = classifiedLow.trace.find((t) => t.step === "duty_de_minimis");
    expect(reliefStep).toBeDefined();
    expect(reliefStep?.verification).toBe("unverified");

    // IOSS sales-VAT shipment to Romania must not link the import-VAT base claim (RO.vat.base)
    // and must keep destination_tax_summary marked unverified.
    const iossRes = await app.request("/v1/customs/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2026-12-05",
        origin: { country: "CH" },
        destination: { country: "RO" },
        incoterms: "DDP",
        buyerType: "B2C",
        euIossImport: true,
        currency: "EUR",
        items: [
          {
            id: "l1",
            hs6: "610910",
            originCountry: "CH",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
          },
        ],
      }),
    });
    const iossBody = (await iossRes.json()) as {
      totals: { importTax: { amount: number }; salesVat: { amount: number } };
      trace: { step?: string; verification?: string; claims?: { id: string }[] }[];
    };
    expect(iossBody.totals.importTax.amount).toBe(0);
    expect(iossBody.totals.salesVat.amount).toBeGreaterThan(0);
    const iossSummary = iossBody.trace.find((t) => t.step === "destination_tax_summary");
    expect(iossSummary?.claims?.map((c) => c.id)).toEqual(["RO.vat.standard.rate"]);
    expect(iossSummary?.verification).toBe("unverified");

    // Gross-priced intra-EU shipment (DE -> RO) treats local VAT as already included:
    // zero import VAT, zero sales VAT, no import-base wording or RO.vat.base/engineBase links.
    const intraEuRes = await app.request("/v1/customs/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2026-12-05",
        origin: { country: "DE" },
        destination: { country: "RO" },
        incoterms: "DDP",
        buyerType: "B2C",
        currency: "EUR",
        items: [
          {
            id: "l1",
            hs6: "610910",
            originCountry: "DE",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
            taxMode: "gross",
          },
        ],
      }),
    });
    const intraEuBody = (await intraEuRes.json()) as {
      totals: { importTax: { amount: number }; salesVat: { amount: number } };
      trace: {
        step?: string;
        description?: string;
        verification?: string;
        claims?: { id: string }[];
      }[];
    };
    expect(intraEuBody.totals.importTax.amount).toBe(0);
    expect(intraEuBody.totals.salesVat.amount).toBe(0);
    const intraEuSummary = intraEuBody.trace.find((t) => t.step === "destination_tax_summary");
    expect(intraEuSummary?.description).toContain("no import VAT");
    expect(intraEuSummary?.description).not.toContain("cif_plus_duty");
    expect(intraEuSummary?.claims?.map((c) => c.id)).toEqual(["RO.vat.standard.rate"]);
    expect(intraEuSummary?.verification).toBe("unverified");

    // Net and mixed-price intra-EU quotes (DE -> RO) must describe the engine estimate and omit
    // the statutory import-base claim (RO.vat.base).
    for (const [label, items] of [
      [
        "net",
        [
          {
            id: "l1",
            hs6: "610910",
            originCountry: "DE",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
            taxMode: "net",
          },
        ],
      ],
      [
        "mixed",
        [
          {
            id: "l1",
            hs6: "610910",
            originCountry: "DE",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
            taxMode: "gross",
          },
          {
            id: "l2",
            hs6: "610910",
            originCountry: "DE",
            quantity: 1,
            unitPrice: { amount: 5000, currency: "EUR" },
            taxMode: "net",
          },
        ],
      ],
    ] as const) {
      const resIntra = await app.request("/v1/customs/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          asOf: "2026-12-05",
          origin: { country: "DE" },
          destination: { country: "RO" },
          incoterms: "DDP",
          buyerType: "B2C",
          currency: "EUR",
          items,
        }),
      });
      const bIntra = (await resIntra.json()) as {
        trace: {
          step?: string;
          description?: string;
          verification?: string;
          claims?: { id: string }[];
        }[];
      };
      const summary = bIntra.trace.find((t) => t.step === "destination_tax_summary");
      expect(summary?.description, label).toContain("domestic/intra-EU");
      expect(summary?.description, label).toContain("engine-estimated base");
      expect(
        summary?.claims?.map((c) => c.id),
        label,
      ).toEqual(["RO.vat.standard.rate", "RO.vat.engineBase"]);
      expect(summary?.verification, label).toBe("unverified");
    }

    // Gross-priced export from Romania (RO -> CH) without caller-supplied originVatRate must
    // keep the RO.vat.standard.rate link, describe stripping as an assumption, and stay unverified.
    const exportGrossRes = await app.request("/v1/customs/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asOf: "2026-12-05",
        origin: { country: "RO" },
        destination: { country: "CH" },
        incoterms: "DDP",
        buyerType: "B2C",
        currency: "EUR",
        items: [
          {
            id: "l1",
            hs6: "610910",
            originCountry: "RO",
            quantity: 1,
            unitPrice: { amount: 12100, currency: "EUR" },
            taxMode: "gross",
          },
        ],
      }),
    });
    const exportGross = (await exportGrossRes.json()) as {
      totals: { originVatStripped: { amount: number } };
      trace: {
        step?: string;
        description?: string;
        verification?: string;
        claims?: { id: string }[];
      }[];
    };
    expect(exportGross.totals.originVatStripped.amount).toBe(2100);
    const stripStep = exportGross.trace.find((t) => t.step === "origin_vat_strip");
    expect(stripStep?.description).toContain("Engine assumption");
    expect(stripStep?.claims?.map((c) => c.id)).toEqual(["RO.vat.standard.rate"]);
    expect(stripStep?.verification).toBe("unverified");
  });

  it("enforces the anonymous line limit and trusts the service entrypoint", async () => {
    const items = Array.from({ length: 6 }, (_, i) => ({
      id: `item_${i}`,
      hs6: "900410",
      originCountry: "CH",
      quantity: 1,
      unitPrice: { amount: 5000, currency: "EUR" },
    }));

    const request = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: { country: "CH" },
        destination: { country: "DE" },
        currency: "EUR",
        items,
      }),
    };
    const anonRes = await app.request("/v1/customs/quote", request);
    expect(anonRes.status).toBe(400);

    const publicRes = await app.request("/v1/customs/quote", {
      ...request,
      headers: { ...request.headers, "x-mb-service-binding": "1" },
    });
    expect(publicRes.status).toBe(400);
    expect(publicRes.headers.get("X-RateLimit-Limit")).toBe("30");

    const internalRes = await app.request("/v1/customs/quote", request, {
      [SERVICE_BINDING_CALL]: true,
    });
    expect(internalRes.status).toBe(200);
    expect(internalRes.headers.get("X-RateLimit-Limit")).toBe("10000");
  });
});
