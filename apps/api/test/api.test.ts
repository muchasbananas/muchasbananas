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
    expect(res.headers.get("X-Ruleset-Version")).toBe("2026.12.05");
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
    expect(quote.totals.checkoutTotal.amount).toBe(25466);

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
