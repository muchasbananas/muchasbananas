import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SqliteD1 } from "../../../scripts/lib/sqlite-d1.js";
import { memoryArchiveStore, sha256Hex } from "../../api/src/customs/duty/archive.js";
import { replaceMonthly, verifyArtifactRows } from "../src/eu/taric-store.js";
import {
  centsToDollars,
  type HtsRow,
  parseHts,
  parseHtsRate,
  specialGroups,
} from "../src/us/hts.js";
import { HTS_SCOPE } from "../src/us/hts-run.js";

/**
 * An excerpt of the USITC export archived 2026-12-10 (sha256 39007812…5c60): rows 29793–29799
 * (heading 9004), a compound-rate row (6101.30.15.00) and a two-group special row (6116.10.17).
 */
const BYTES = new Uint8Array(
  readFileSync(
    fileURLToPath(new URL("./fixtures/hts/exportList-2026-12-10-excerpt.json", import.meta.url)),
  ),
);
const ROWS = JSON.parse(new TextDecoder().decode(BYTES)) as HtsRow[];

describe("HTS rates (us/hts.ts)", () => {
  it.each([
    ["2%", { op: "adValorem", pct: "2" }],
    ["2.5%", { op: "adValorem", pct: "2.5" }],
    ["Free", { op: "free" }],
    [
      "38.6¢/kg + 10%",
      {
        op: "sum",
        terms: [
          {
            op: "specific",
            amount: "0.386",
            currency: "USD",
            per: { measure: "mass", unit: "kg", qualifier: "net" },
            perQuantity: "1",
          },
          { op: "adValorem", pct: "10" },
        ],
      },
    ],
    [
      "$1.104/kg",
      {
        op: "specific",
        amount: "1.104",
        currency: "USD",
        per: { measure: "mass", unit: "kg", qualifier: "net" },
        perQuantity: "1",
      },
    ],
    [
      "5¢ each",
      {
        op: "specific",
        amount: "0.05",
        currency: "USD",
        per: { measure: "count", unit: "item", qualifier: "none" },
        perQuantity: "1",
      },
    ],
  ])("parses %j", (text, expected) => {
    expect(parseHtsRate(text)).toEqual(expected);
  });

  it.each([
    "The rate applicable to each garment in the ensemble if separately entered",
    "86.1¢/m2 of recording surface",
    "3.3¢/lin. m",
    "6 1/2%",
    "$2¢/kg",
  ])("leaves %j unparsed", (text) => {
    expect(parseHtsRate(text)).toEqual({ op: "unparsed", raw: text });
  });

  it("converts cents to dollars exactly", () => {
    expect(centsToDollars("3.9")).toBe("0.039");
    expect(centsToDollars("38.6")).toBe("0.386");
    expect(centsToDollars("150")).toBe("1.5");
    expect(centsToDollars("0.5")).toBe("0.005");
  });

  it("splits special-program groups", () => {
    expect(specialGroups("Free (AU,BH, CL) 22.5% (E)")).toEqual([
      ["Free", ["AU", "BH", "CL"]],
      ["22.5%", ["E"]],
    ]);
    expect(specialGroups("See subheading 9902")).toBeNull();
  });
});

describe("HTS export -> measures and codes", () => {
  const ctx = { artifact: "b".repeat(64), retrievedOn: "2026-12-10" };

  it("maps heading 9004: general, column 2 and special, on the codes the export gives", () => {
    const { goods, measures } = parseHts(ROWS, ctx);
    const sun = measures.filter((m) => m.goodsCode === "9004100000");
    expect(sun.map((m) => [m.kind, m.duty, m.geoInclude[0]])).toEqual([
      ["mfn", { op: "adValorem", pct: "2" }, "*"],
      ["non_mfn_base", { op: "adValorem", pct: "40" }, "US:GN3b"],
      ["preferential", { op: "free" }, "US:SPI:A"],
    ]);
    expect(sun[0]?.provenance).toMatchObject({
      locator: { kind: "jsonPointer", pointer: "/2/general" },
      extractedText: "2%",
    });
    expect(goods.find((g) => g.code === "9004900010")).toMatchObject({
      parent: "90049000",
      declarable: true,
    });
    expect(goods.find((g) => g.code === "90049000")?.declarable).toBe(false);
    const twoGroups = measures.filter(
      (m) => m.goodsCode === "61161017" && m.kind === "preferential",
    );
    expect(twoGroups.map((m) => [m.duty, m.geoInclude.length])).toEqual([
      [{ op: "free" }, 14],
      [{ op: "adValorem", pct: "22.5" }, 1],
    ]);
  });

  it("loads into D1 and verifies every quote against the archived bytes", async () => {
    const db = new SqliteD1(new DatabaseSync(":memory:")).migrate(
      fileURLToPath(new URL("../migrations", import.meta.url)),
    );
    const sha = await sha256Hex(BYTES);
    const archive = memoryArchiveStore();
    await archive.put(sha, BYTES, "application/json");
    await db
      .prepare(
        "INSERT INTO raw_artifacts (sha256, source_id, request_url, retrieved_at, http_status, content_type, bytes) VALUES (?, 'us.hts.exportList', 'https://hts.usitc.gov/x', '2026-12-10T07:00:00Z', 200, 'application/json', ?)",
      )
      .bind(sha, BYTES.byteLength)
      .run();
    const { goods, measures } = parseHts(ROWS, { artifact: sha, retrievedOn: "2026-12-10" });
    await replaceMonthly(
      db.asD1<D1Database>(),
      { measures, goods, geo: [], sourceUrl: "https://hts.usitc.gov/x" },
      HTS_SCOPE,
    );
    const v = await verifyArtifactRows(db.asD1<D1Database>(), archive, sha, "2026-12-10T08:00:00Z");
    expect(v.failed).toEqual([]);
    expect(v.verified).toBe(measures.length + goods.length);
    const hs6 = await db
      .prepare("SELECT DISTINCT hs6 FROM goods_codes WHERE code = '9004'")
      .first<{ hs6: string }>();
    expect(hs6?.hs6).toBe("900400");
  });
});
