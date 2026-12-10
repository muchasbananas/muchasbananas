import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { SqliteD1 } from "../../../scripts/lib/sqlite-d1.js";
import {
  bundledStatements,
  dutySetFromD1,
  isStale,
  RATE_SOURCE,
  type TradeDefenceData,
  tradeDefenceFor,
  tradeDefenceFromD1,
} from "../src/customs/duty/d1.js";
import { compileTariffFile } from "../src/customs/duty/legacy.js";
import { quoteLandedCost } from "../src/customs/quote.js";
import { loadDefaultRulePack } from "../src/customs/rulepack.js";
import type { TariffJurisdiction } from "../src/customs/schemas.js";

const MIGRATIONS = fileURLToPath(new URL("../../ingest-worker/migrations", import.meta.url));
const pack = loadDefaultRulePack();
const JURS = Object.keys(pack.tariffs) as TariffJurisdiction[];

function seeded() {
  const db = new SqliteD1(new DatabaseSync(":memory:")).migrate(MIGRATIONS);
  return db;
}

describe("duty sets in D1 (duty/d1.ts)", () => {
  const db = seeded();
  beforeAll(async () => {
    for (const jur of JURS) {
      await db
        .asD1<D1Database>()
        .batch(bundledStatements(db.asD1<D1Database>(), compileTariffFile(pack.tariffs[jur])));
    }
  });

  it("reads back every bundled tariff exactly as compiled", async () => {
    for (const jur of JURS) {
      const file = pack.tariffs[jur];
      const set = await dutySetFromD1(db.asD1<D1Database>(), jur, "bundled", file.defaultCurrency);
      expect(set).toEqual(compileTariffFile(file));
    }
  });

  it("serves every jurisdiction from the bundled data until the owner switches it", () => {
    expect(Object.values(RATE_SOURCE)).toEqual(JURS.map(() => "bundled"));
  });

  it("compiles the EU low-value duty and handling fee as per-item measures", () => {
    const eu = compileTariffFile(pack.tariffs.EU);
    const perItem = eu.measures.filter((m) => m.goodsCode === "*");
    expect(perItem.map((m) => [m.kind, m.duty, m.validFrom, m.validTo])).toEqual([
      [
        "low_value_flat",
        expect.objectContaining({ op: "specific", amount: "3", currency: "EUR" }),
        "2026-07-01",
        "2028-07-01",
      ],
      [
        "handling_fee",
        expect.objectContaining({ op: "specific", amount: "2", currency: "EUR" }),
        "2026-11-01",
        null,
      ],
    ]);
  });
});

describe("trade-defence measures", () => {
  const db = seeded();
  const sha = "a".repeat(64);
  const quote = (data: TradeDefenceData | undefined, origin: string, hs6 = "851713") =>
    quoteLandedCost(
      {
        asOf: "2026-12-10",
        origin: { country: origin },
        destination: { country: "DE" },
        incoterms: "DDP",
        buyerType: "B2B",
        currency: "EUR",
        items: [
          {
            id: "l1",
            hs6,
            description: "Phone",
            originCountry: origin,
            quantity: 1,
            taxMode: "net",
            unitPrice: { amount: 50_000, currency: "EUR" },
          },
        ],
      },
      { rulePack: { ...pack, ...(data && { tradeDefence: { EU: data } }) } },
    );

  beforeAll(async () => {
    const run = (sql: string, ...args: unknown[]) =>
      db
        .prepare(sql)
        .bind(...args)
        .run();
    await run(
      "INSERT INTO raw_artifacts (sha256, source_id, request_url, retrieved_at, http_status, content_type, bytes) VALUES (?, 'eu.taric.monthly', 'https://x', '2026-12-01T00:00:00Z', 200, 'x', 1)",
      sha,
    );
    const measure = (id: string, code: string, geo: string, verified: string | null) =>
      run(
        `INSERT INTO measures (id, jurisdiction, source_id, native_key, hs6, goods_code, applies_to_descendants,
         kind, geo_include, duty, valid_from, source_url, legal_act) VALUES (?, 'EU', 'eu.taric', ?, ?, ?, 1,
         'anti_dumping', ?, '{"op":"unparsed","raw":"x"}', '2026-01-01', 'https://x', 'Regulation 1/26')`,
        id,
        id,
        code.slice(0, 6),
        code,
        JSON.stringify([geo]),
      ).then(() =>
        run(
          `INSERT INTO provenance (measure_id, artifact, locator, extracted_text, in_force_version, in_force_from, parser, verified_at)
           VALUES (?, ?, '{"kind":"xlsx","row":2,"cols":["A"]}', 'x', 'v', '2026-01-01', 'p', ?)`,
          id,
          sha,
          verified,
        ),
      );
    await measure("ad-cn", "8517130010", "CN", "2026-12-01T01:00:00Z");
    await measure("ad-group", "9004000000", "TARIC:9999", "2026-12-01T01:00:00Z");
    await measure("ad-unverified", "6109100000", "*", null);
    await run(
      `INSERT INTO geo_groups (jurisdiction, group_id, member, valid_from, source_id, artifact, locator, extracted_text, verified_at)
       VALUES ('EU', 'TARIC:9999', 'VN', '2020-01-01', 'eu.taric', ?, '{}', 'x', '2026-12-01')`,
      sha,
    );
    await run(
      "INSERT INTO ingest_runs (id, source_id, started_at, finished_at, status) VALUES ('r', 'eu.taric.daily', '2026-12-09T19:30:00Z', '2026-12-09T19:31:00Z', 'ok')",
    );
  });

  it("loads verified measures only, groups resolved, with the last successful ingest", async () => {
    const data = await tradeDefenceFromD1(db.asD1<D1Database>(), "EU", "2026-12-09");
    expect(data?.measures.map((m) => [m.id, m.origins])).toEqual([
      ["ad-cn", ["CN"]],
      ["ad-group", ["VN"]],
    ]);
    expect(data?.lastSuccess).toBe("2026-12-09T19:31:00Z");
    expect(data && isStale(data, new Date("2026-12-10T12:00:00Z"))).toBe(false);
    expect(data && isStale(data, new Date("2026-12-20T12:00:00Z"))).toBe(true);
  });

  it("makes a line blocking when a measure may apply to its HS6 and origin", async () => {
    const data = await tradeDefenceFromD1(db.asD1<D1Database>(), "EU", "2026-12-09");
    const blocked = quote(data ?? undefined, "CN");
    expect(blocked.unknowns).toContainEqual(
      expect.objectContaining({
        code: "TRADE_DEFENCE_MEASURE",
        severity: "blocking",
        lineId: "l1",
        message: expect.stringContaining("anti-dumping duty (Regulation 1/26) on 8517130010"),
      }),
    );
    // Another origin, and the same quote without D1 data, are unchanged.
    expect(quote(data ?? undefined, "JP")).toEqual(quote(undefined, "JP"));
    // A group measure on the heading covers every code under it for the group's members.
    expect(tradeDefenceFor(data ?? undefined, "900490", null, "VN", "2026-12-10")).toHaveLength(1);
    expect(tradeDefenceFor(data ?? undefined, "900490", null, "CN", "2026-12-10")).toHaveLength(0);
    // With a national code, only the measures on that code or above it apply.
    expect(tradeDefenceFor(data ?? undefined, "851713", "8517130090", "CN", "2026-12-10")).toEqual(
      [],
    );
  });
});
