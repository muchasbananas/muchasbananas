import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Manifest } from "../../../apps/api/src/customs/schemas.js";
import { diffJson, formatDiffSummary } from "../src/diff.js";
import { evaluateFeedHealth } from "../src/health.js";
import { runIngest } from "../src/ingest.js";
import type { FetchFn } from "../src/types.js";

describe("diff utility, staleness watchdog, and --dry-run orchestrator", () => {
  it("computes semantic JSON diffs while ignoring volatile timestamps", () => {
    const prev = {
      readDate: "2026-12-01",
      entries: { "900410": { mfnRatePct: 2.9 } },
    };
    const next = {
      readDate: "2026-12-05",
      entries: { "900410": { mfnRatePct: 3.1 }, "900490": { mfnRatePct: 2.9 } },
    };

    const diffs = diffJson(prev, next);
    expect(diffs).toHaveLength(2);
    expect(diffs.map((d) => `${d.kind}:${d.path}`)).toEqual([
      "changed:entries.900410.mfnRatePct",
      "added:entries.900490",
    ]);
    expect(formatDiffSummary("rules/tariffs/eu.json", diffs)).toContain("2 change(s)");
    expect(formatDiffSummary("rules/tariffs/eu.json", [])).toContain("no semantic changes");
  });

  it("evaluates feed staleness and error states accurately", () => {
    const manifest: Manifest = {
      rulesetVersion: "2026.12.05",
      knownAt: "2026-12-05T00:00:00Z",
      jurisdictions: ["EU", "GB", "US", "JP", "CA", "SG", "CH"],
      verticals: ["eyewear"],
      feedHealth: {
        fx: {
          status: "ok",
          lastUpdated: "2026-12-01T00:00:00Z", // 4 days old > 3d max -> stale
          sourceUrl: "https://open.er-api.com/v6/latest/EUR",
        },
        "eu-xi": {
          status: "ok",
          lastUpdated: "2026-12-04T00:00:00Z", // 1 day old -> ok
          sourceUrl: "https://www.trade-tariff.service.gov.uk/xi/api/v2",
        },
        usitc: {
          status: "error",
          lastUpdated: "2026-12-05T00:00:00Z",
          sourceUrl: "https://hts.usitc.gov/reststop",
        },
      },
    };

    const report = evaluateFeedHealth(manifest, "2026-12-05T00:00:00Z");
    expect(report.healthy).toBe(false);
    expect(report.staleFeeds).toEqual(["fx"]);
    expect(report.errorFeeds).toEqual(["usitc"]);
  });

  it("runs orchestrator in --dry-run mode with mocked fetch without writing files", async () => {
    const mockFetch: FetchFn = async (input) => {
      const url = String(input);
      if (url.includes("open.er-api.com")) {
        return new Response(
          JSON.stringify({
            result: "success",
            base_code: "EUR",
            rates: {
              EUR: 1,
              USD: 1.08,
              GBP: 0.85,
              CHF: 0.94,
              JPY: 165,
              CAD: 1.5,
              SGD: 1.44,
              AUD: 1.66,
              NZD: 1.82,
              KRW: 1480,
              ILS: 4.02,
              NOK: 11.65,
              SEK: 11.4,
              DKK: 7.46,
              PLN: 4.3,
              CZK: 25.2,
              HUF: 405,
              RON: 4.97,
              BGN: 1.9558,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("ecb.europa.eu")) {
        return new Response(`<Cube currency='USD' rate='1.08'/>`, { status: 200 });
      }
      if (url.includes("api.fda.gov")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                product_code: "HQG",
                device_name: "Lens, Spectacle (Prescription)",
                regulation_number: "886.5844",
                device_class: "1",
                submission_type_id: "4",
              },
              {
                product_code: "HQZ",
                device_name: "Frame, Spectacle",
                regulation_number: "886.5842",
                device_class: "1",
                submission_type_id: "4",
              },
              {
                product_code: "HQY",
                device_name: "Sunglasses",
                regulation_number: "886.5850",
                device_class: "1",
                submission_type_id: "4",
              },
              {
                product_code: "HOI",
                device_name: "Spectacles, Magnifying",
                regulation_number: "886.5840",
                device_class: "1",
                submission_type_id: "4",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const report = await runIngest({
      dryRun: true,
      sources: ["fx", "openfda"],
      nowIso: "2026-12-05T12:00:00Z",
      fetchFn: mockFetch,
    });

    expect(report.dryRun).toBe(true);
    expect(report.hasErrors).toBe(false);
    expect(report.results).toHaveLength(2);
    expect(report.results.every((r) => r.ok)).toBe(true);
  });

  it("never overwrites rules/tariffs/eu.json from replica eu-xi and preserves evidence-backed GB entries", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "mb-ingest-test-"));
    try {
      mkdirSync(join(tmp, "rules/tariffs"), { recursive: true });
      mkdirSync(join(tmp, "rules/evidence/tariffs"), { recursive: true });

      const existingEu = {
        jurisdiction: "EU",
        sourceUrl: "https://ec.europa.eu/taxation_customs/dds2/taric/taric_consultation.jsp",
        readDate: "2026-12-05",
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
        defaultCurrency: "EUR",
        entries: {
          "900410": {
            hs6: "900410",
            description: "Verified EU sunglasses",
            mfnRatePct: 2.9,
            ftaRates: {},
            sourceUrl: "https://ec.europa.eu/taxation_customs/dds2/taric/taric_consultation.jsp",
            readDate: "2026-12-05",
            effectiveFrom: "2026-01-01",
            effectiveTo: null,
          },
        },
      };
      const existingGb = {
        jurisdiction: "GB",
        sourceUrl: "https://www.trade-tariff.service.gov.uk/uk/api/v2",
        readDate: "2026-12-05",
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
        defaultCurrency: "GBP",
        entries: {
          "900410": {
            hs6: "900410",
            description: "Verified UK sunglasses",
            mfnRatePct: 2.0,
            ftaRates: {},
            sourceUrl: "https://www.trade-tariff.service.gov.uk/uk/api/commodities/9004109100",
            readDate: "2026-12-05",
            effectiveFrom: "2021-01-01",
            effectiveTo: null,
          },
          "851713": {
            hs6: "851713",
            description: "Unrequested telephone",
            mfnRatePct: 0,
            ftaRates: {},
            sourceUrl: "https://www.trade-tariff.service.gov.uk/uk/api/commodities/8517130000",
            readDate: "2026-12-05",
            effectiveFrom: "2026-01-01",
            effectiveTo: null,
          },
          "610910": {
            hs6: "610910",
            description: "Unverified T-shirt",
            mfnRatePct: 12.0,
            ftaRates: {},
            sourceUrl: "https://www.trade-tariff.service.gov.uk/uk/api/commodities/6109100010",
            readDate: "2026-12-05",
            effectiveFrom: "2026-01-01",
            effectiveTo: null,
          },
        },
      };

      writeFileSync(join(tmp, "rules/tariffs/eu.json"), `${JSON.stringify(existingEu, null, 2)}\n`);
      writeFileSync(join(tmp, "rules/tariffs/gb.json"), `${JSON.stringify(existingGb, null, 2)}\n`);
      writeFileSync(
        join(tmp, "rules/evidence/tariffs/GB.json"),
        JSON.stringify({ jurisdiction: "GB", covers: ["900410"] }),
      );

      const mockFetch: FetchFn = async (input) => {
        const url = String(input);
        const is900410 = url.includes("9004109100");
        const rate = is900410 ? "9.90 %" : "10.00 %";
        return new Response(
          JSON.stringify({
            data: {
              id: is900410 ? "9004109100" : "6109100010",
              type: "commodity",
              attributes: {
                goods_nomenclature_item_id: is900410 ? "9004109100" : "6109100010",
                description: is900410 ? "Live feed sunglasses" : "Live feed T-shirt",
              },
            },
            included: [
              {
                id: "m_mfn",
                type: "measure",
                relationships: {
                  measure_type: { data: { id: "103", type: "measure_type" } },
                  duty_expression: { data: { id: "d_mfn", type: "duty_expression" } },
                  geographical_area: { data: { id: "1011", type: "geographical_area" } },
                },
              },
              { id: "d_mfn", type: "duty_expression", attributes: { formatted_base: rate } },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const report = await runIngest({
        dryRun: false,
        repoRoot: tmp,
        sources: ["eu-xi", "uk-gt"],
        hsCodes: ["900410", "610910"],
        nowIso: "2026-12-06T12:00:00Z",
        fetchFn: mockFetch,
      });

      expect(report.hasErrors).toBe(false);
      // eu-xi is cross-check only: eu.json must be completely untouched.
      const euAfter = JSON.parse(readFileSync(join(tmp, "rules/tariffs/eu.json"), "utf8"));
      expect(euAfter).toEqual(existingEu);
      expect(
        report.results
          .find((r) => r.sourceId === "eu-xi")
          ?.warnings.some((w) => w.includes("Cross-check only")),
      ).toBe(true);

      // uk-gt preserves evidence-backed 900410 verbatim, while updating unverified 610910.
      const gbAfter = JSON.parse(readFileSync(join(tmp, "rules/tariffs/gb.json"), "utf8"));
      expect(gbAfter.entries["900410"]).toEqual(existingGb.entries["900410"]);
      expect(gbAfter.entries["610910"].mfnRatePct).toBe(10);
      expect(gbAfter.entries["851713"]).toEqual(existingGb.entries["851713"]);
      expect(
        report.results
          .find((r) => r.sourceId === "uk-gt")
          ?.warnings.some((w) => w.includes("Preserved evidence-backed GB HS6 900410")),
      ).toBe(true);
      const attempts: string[] = [];
      const partial = await runIngest({
        repoRoot: tmp,
        sources: ["uk-gt"],
        hsCodes: ["900140", "610910"],
        nowIso: "2026-12-07T12:00:00Z",
        fetchFn: async (input) => {
          const url = String(input);
          attempts.push(url);
          if (url.endsWith("/9001402000")) return new Response("Not Found", { status: 404 });
          return mockFetch(input);
        },
      });

      expect(attempts.some((url) => url.endsWith("/9001402000"))).toBe(true);
      expect(partial.hasErrors).toBe(true);
      expect(partial.results[0]?.error).toContain("no observed entry for HS6 900140");
      expect(partial.results[0]?.warnings.some((warning) => warning.includes("9001402000"))).toBe(
        true,
      );
      expect(JSON.parse(readFileSync(join(tmp, "rules/tariffs/gb.json"), "utf8"))).toEqual(gbAfter);

      // A later run that observes the same data leaves the rules untouched and publishes no new
      // rulesetVersion; only the feed's freshness in the manifest moves.
      writeFileSync(
        join(tmp, "rules/manifest.json"),
        readFileSync(join(__dirname, "../../../rules/manifest.json"), "utf8"),
      );
      const manifestBefore = JSON.parse(readFileSync(join(tmp, "rules/manifest.json"), "utf8"));
      const gbBytes = readFileSync(join(tmp, "rules/tariffs/gb.json"), "utf8");
      const unchanged = await runIngest({
        dryRun: false,
        repoRoot: tmp,
        sources: ["uk-gt"],
        hsCodes: ["900410", "610910"],
        nowIso: "2026-12-14T12:00:00Z",
        fetchFn: mockFetch,
      });
      const manifestAfter = JSON.parse(readFileSync(join(tmp, "rules/manifest.json"), "utf8"));
      expect(unchanged.hasErrors).toBe(false);
      expect(readFileSync(join(tmp, "rules/tariffs/gb.json"), "utf8")).toBe(gbBytes);
      expect(manifestAfter.rulesetVersion).toBe(manifestBefore.rulesetVersion);
      expect(manifestAfter.knownAt).toBe(manifestBefore.knownAt);
      expect(manifestAfter.feedHealth["uk-gt"].status).toBe("ok");
      expect(manifestAfter.feedHealth["uk-gt"].lastUpdated).not.toBe(
        manifestBefore.feedHealth["uk-gt"].lastUpdated,
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
