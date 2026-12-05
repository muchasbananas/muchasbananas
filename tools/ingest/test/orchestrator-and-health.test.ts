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
});
