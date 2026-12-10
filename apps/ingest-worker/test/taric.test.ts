import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SqliteD1 } from "../../../scripts/lib/sqlite-d1.js";
import { extractAt, memoryArchiveStore, sha256Hex } from "../../api/src/customs/duty/archive.js";
import { forEachXlsxRow, type XlsxRow, zipEntry } from "../../api/src/customs/duty/xlsx.js";
import {
  dailyMeasure,
  geoOf,
  goodsTree,
  monthlyExclusion,
  monthlyGeoMember,
  monthlyMeasure,
  taricDate,
} from "../src/eu/taric.js";
import {
  fetchWithCookies,
  GEO_HEADER,
  listDailyPublications,
  parseDaily,
} from "../src/eu/taric-source.js";
import {
  applyDelta,
  replaceMonthly,
  verifyArtifactRows,
  withExclusions,
} from "../src/eu/taric-store.js";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/taric/${name}`, import.meta.url))));
const DAILY = fixture("TARIC_20261209_1920.zip");
const GEO = fixture("Geographical areas composition 2026-12.xlsx");
const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));

const row = (n: number, cells: Record<string, string>): XlsxRow => ({
  row: n,
  cells: new Map(Object.entries(cells)),
});
const ctx = {
  artifact: "a".repeat(64),
  versionId: "TARIC extract 2026-12-01",
  applicableFrom: "2026-12-01",
};

/** Row 166974 of "Duties Import 01-99.xlsx" (December 2026 extract), as the reader returns it. */
const MFN_9004 = row(166974, {
  A: "9004000000",
  B: "",
  C: "",
  D: "01-01-1999",
  E: "",
  F: "",
  G: "ERGA OMNES",
  H: "Third country duty",
  I: "Regulation 2261/98",
  J: "2.900 % ",
  K: "1011",
  L: "103",
});

function db() {
  return new SqliteD1(new DatabaseSync(":memory:")).migrate(MIGRATIONS);
}

describe("TARIC rows -> measures (eu/taric.ts)", () => {
  it("maps the MFN row of heading 9004 to an erga omnes mfn measure with its row as the quote", () => {
    const m = monthlyMeasure(MFN_9004, ctx);
    expect(m).toMatchObject({
      goodsCode: "9004000000",
      kind: "mfn",
      nativeType: "103",
      geoInclude: ["*"],
      legalAct: "Regulation 2261/98",
      duty: { op: "adValorem", pct: "2.9" },
      validFrom: "1999-01-01",
      validTo: null,
    });
    expect(m?.provenance.extractedText).toBe(
      "9004000000 |  |  | 01-01-1999 |  |  | ERGA OMNES | Third country duty | Regulation 2261/98 | 2.900 %  | 1011 | 103",
    );
    expect(m?.provenance.locator).toEqual({
      kind: "xlsx",
      sheet: "xl/worksheets/sheet1.xml",
      row: 166974,
      cols: ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"],
    });
  });

  it("stores an inclusive end date as an exclusive validTo", () => {
    const m = monthlyMeasure(
      row(2, { ...Object.fromEntries(MFN_9004.cells), E: "31-12-2026", L: "142", K: "JP" }),
      ctx,
    );
    expect(m).toMatchObject({ kind: "preferential", geoInclude: ["JP"], validTo: "2027-01-01" });
    expect(m?.preference?.proofRequired).toBeNull();
  });

  it("skips controls, other chapters and the header", () => {
    const cells = Object.fromEntries(MFN_9004.cells);
    expect(monthlyMeasure(row(2, { ...cells, L: "710" }), ctx)).toBeNull();
    expect(monthlyMeasure(row(2, { ...cells, A: "0702000007" }), ctx)).toBeNull();
    expect(monthlyMeasure(row(1, cells), ctx)).toBeNull();
  });

  it("reads TARIC dates and origins", () => {
    expect(taricDate("01-01-1999")).toBe("1999-01-01");
    expect(taricDate("07/12/2026 00:00")).toBe("2026-12-07");
    expect(taricDate("")).toBeNull();
    expect(geoOf("1011")).toBe("*");
    expect(geoOf("CH")).toBe("CH");
    expect(geoOf("2020")).toBe("TARIC:2020");
  });

  it("joins exclusions to their measure by native key", () => {
    const m = monthlyMeasure(
      row(2, { ...Object.fromEntries(MFN_9004.cells), K: "2020", L: "142" }),
      ctx,
    );
    if (!m) throw new Error("no measure");
    const e = monthlyExclusion(
      row(5, {
        A: "9004000000",
        B: "",
        C: "",
        D: "01-01-1999",
        I: "2020",
        J: "142",
        K: "IN",
      }),
    );
    expect(e?.nativeKey).toBe(m.nativeKey);
    expect(withExclusions([m], e ? [e] : [])[0]?.geoExclude).toEqual(["IN"]);
  });

  it("builds the goods tree past intermediate lines; leaves with suffix 80 are declarable", () => {
    const n = (r: number, code: string, hier: string, indent: string, desc: string) =>
      row(r, { A: code, B: "01-01-2000", C: "", E: hier, F: indent, G: desc, H: "01-01-2000" });
    const tree = goodsTree(
      [
        n(2, "9004000000 80", "4", "", "Spectacles"),
        n(3, "9004100000 80", "6", "- ", "Sunglasses"),
        n(4, "9004101000 80", "8", "- - ", "With lenses optically worked"),
        n(5, "9004109100 10", "8", "- - ", "Other"),
        n(6, "9004109100 80", "8", "- - - ", "With lenses of plastics"),
        n(7, "9004109900 80", "8", "- - - ", "Other"),
      ],
      ctx,
      "2026-12-10",
    );
    const by = (c: string, s = "80") => tree.find((t) => t.code === c && t.suffix === s);
    expect(by("9004100000")).toMatchObject({ parent: "9004000000", declarable: false });
    expect(by("9004101000")).toMatchObject({ parent: "9004100000", declarable: true });
    expect(by("9004109100")).toMatchObject({ parent: "9004100000", declarable: true });
    expect(by("9004109900")).toMatchObject({ parent: "9004100000", declarable: true });
    expect(by("9004109100", "10")?.declarable).toBe(false);
  });
});

describe("real archived TARIC files (fixtures)", () => {
  it("has the columns the geo parser reads", () => {
    let header = "";
    forEachXlsxRow(GEO, (r) => {
      header = [...r.cells.values()].join("|");
      return false;
    });
    expect(header).toBe(GEO_HEADER);
  });

  it("reads group memberships, e.g. GSP (2020)", () => {
    const members: string[] = [];
    forEachXlsxRow(GEO, (r) => {
      const g = monthlyGeoMember(r, ctx);
      if (g?.groupId === "TARIC:2020") members.push(g.member);
      return undefined;
    });
    expect(members.length).toBeGreaterThan(10);
    expect(members).toContain("IN");
  });

  it("parses the 2026-12-09 daily delta: its measures, their operations and their rows", async () => {
    const sha = await sha256Hex(DAILY);
    const { entry, ops } = parseDaily(DAILY, sha, "2026-12-09 19:20");
    expect(entry).toBe("Measures_20261209_1920.xlsx");
    // The two rows of that delta are a non-preferential quota on 7212600000 (chapter 72): out of scope.
    expect(ops).toEqual([]);
    const book = zipEntry(DAILY, entry);
    if (!book) throw new Error("no workbook");
    const all: ReturnType<typeof dailyMeasure>[] = [];
    forEachXlsxRow(book, (r) => {
      // Rewrite the goods code into scope to exercise the mapping on a real row.
      const cells = new Map(r.cells);
      if (r.row > 1) cells.set("A", "9004000000");
      all.push(dailyMeasure({ row: r.row, cells }, { ...ctx, entry }));
      return undefined;
    });
    const parsed = all.filter((x) => x !== null);
    expect(
      parsed.map((p) => [p?.op, p?.measure.kind, p?.measure.geoInclude, p?.measure.legalAct]),
    ).toEqual([
      ["INSERT", "mfn_quota", ["GB"], "Regulation 1457/26"],
      ["INSERT", "mfn_quota", ["EU"], "Regulation 1457/26"],
    ]);
    expect(parsed[0]?.measure).toMatchObject({
      orderNumber: "099501",
      validFrom: "2026-12-07",
      validTo: "2027-01-01",
      duty: { op: "adValorem", pct: "0" },
    });
  });

  it("verifies an xlsx locator inside the ZIP against the archived bytes, and rejects a wrong row", () => {
    const locator = {
      kind: "xlsx" as const,
      entry: "Measures_20261209_1920.xlsx",
      sheet: "xl/worksheets/sheet1.xml",
      row: 2,
      cols: ["A", "I", "J", "K", "L"],
    };
    expect(extractAt(DAILY, locator)).toBe("7212600000 | 0.000 %  | GB | 122 | INSERT");
    expect(extractAt(DAILY, { ...locator, row: 3 })).toBe(
      "7212600000 | 0.000 %  | EU | 122 | INSERT",
    );
    expect(extractAt(DAILY, { ...locator, row: 99 })).toBeNull();
    expect(extractAt(DAILY, { ...locator, entry: "Nope.xlsx" })).toBeNull();
  });
});

describe("TARIC rows in D1 (migrations + store, local SQLite)", () => {
  async function loaded() {
    const d = db();
    const archive = memoryArchiveStore();
    const sha = await sha256Hex(DAILY);
    await archive.put(sha, DAILY, "application/zip");
    await d
      .prepare(
        "INSERT INTO raw_artifacts (sha256, source_id, request_url, retrieved_at, http_status, content_type, bytes) VALUES (?, 'eu.taric.daily', 'https://ec.europa.eu/x', '2026-12-10T00:00:00Z', 200, 'application/zip', ?)",
      )
      .bind(sha, DAILY.byteLength)
      .run();
    // A real row of the archived delta, as a measure in scope (goods code rewritten after reading).
    const book = zipEntry(DAILY, "Measures_20261209_1920.xlsx");
    if (!book) throw new Error("no workbook");
    let first: NonNullable<ReturnType<typeof dailyMeasure>> | null = null;
    forEachXlsxRow(book, (r) => {
      if (r.row !== 2) return undefined;
      const cells = new Map(r.cells);
      cells.set("A", "9004000000");
      first = dailyMeasure(
        { row: 2, cells },
        { ...ctx, artifact: sha, entry: "Measures_20261209_1920.xlsx" },
      );
      return false;
    });
    if (!first) throw new Error("no row");
    return { d, archive, sha, first: first as NonNullable<ReturnType<typeof dailyMeasure>> };
  }

  it("verifies a stored quote that matches the archive and refuses one that does not", async () => {
    const { d, archive, sha, first } = await loaded();
    // The quote stored with the goods code as read: the archived row says 7212600000.
    const asRead = {
      ...first.measure,
      provenance: {
        ...first.measure.provenance,
        extractedText: first.measure.provenance.extractedText.replace("9004000000", "7212600000"),
      },
    };
    const tampered = {
      ...first.measure,
      id: `${first.measure.id}#tampered`,
      nativeKey: `${first.measure.nativeKey}#t`,
      provenance: {
        ...first.measure.provenance,
        extractedText: first.measure.provenance.extractedText.replace("0.000 %", "9.000 %"),
      },
    };
    await replaceMonthly(d.asD1<D1Database>(), {
      measures: [asRead, tampered],
      goods: [],
      geo: [],
      sourceUrl: "https://ec.europa.eu/x",
    });
    const v = await verifyArtifactRows(d.asD1<D1Database>(), archive, sha, "2026-12-10T20:00:00Z");
    expect(v.verified).toBe(1);
    expect(v.failed).toHaveLength(1);
    const rows = await d
      .prepare("SELECT measure_id, verified_at FROM provenance ORDER BY measure_id")
      .all<{ measure_id: string; verified_at: string | null }>();
    expect(rows.results.map((r) => r.verified_at)).toEqual(["2026-12-10T20:00:00Z", null]);
  });

  it("applies a delta: insert, update in place keeping exclusions, delete", async () => {
    const { d, first } = await loaded();
    const db1 = d.asD1<D1Database>();
    await replaceMonthly(db1, {
      measures: [{ ...first.measure, geoExclude: ["XX"] }],
      goods: [],
      geo: [],
      sourceUrl: "https://x.test",
    });
    const updated = { ...first.measure, duty: { op: "adValorem" as const, pct: "5" } };
    expect(await applyDelta(db1, [{ op: "UPDATE", measure: updated }], "https://x.test")).toEqual({
      inserted: 0,
      updated: 1,
      deleted: 0,
    });
    const row = await d
      .prepare("SELECT duty, geo_exclude FROM measures WHERE id = ?")
      .bind(first.measure.id)
      .first<{ duty: string; geo_exclude: string }>();
    expect(JSON.parse(row?.duty ?? "")).toEqual({ op: "adValorem", pct: "5" });
    expect(JSON.parse(row?.geo_exclude ?? "")).toEqual(["XX"]);
    await applyDelta(db1, [{ op: "DELETE", measure: updated }], "https://x.test");
    const left = await d.prepare("SELECT COUNT(*) AS n FROM measures").first<{ n: number }>();
    const prov = await d.prepare("SELECT COUNT(*) AS n FROM provenance").first<{ n: number }>();
    expect([left?.n, prov?.n]).toEqual([0, 0]);
  });
});

describe("TARIC source access (eu/taric-source.ts)", () => {
  it("lists daily publications from the publications page", async () => {
    const html =
      '<a href="taric_management.jsp?publicationDate=2026-12-09 19:20&message=extract">Download</a>' +
      '<a href="taric_management.jsp?publicationDate=2026-12-08 19:24&amp;message=extract">Download</a>';
    const pubs = await listDailyPublications(
      (async () => new Response(html)) as unknown as typeof fetch,
    );
    expect(pubs).toEqual(["2026-12-08 19:24", "2026-12-09 19:20"]);
  });

  it("follows the download redirects carrying the session cookie", async () => {
    const seen: (string | null)[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get("cookie"));
      if (url.endsWith("start")) {
        return new Response(null, {
          status: 302,
          headers: { location: "/next", "set-cookie": "JSESSIONID=abc; Path=/" },
        });
      }
      if (url.endsWith("next"))
        return new Response(null, { status: 302, headers: { location: "/zip" } });
      return new Response("PK");
    }) as unknown as typeof fetch;
    const res = await fetchWithCookies(fetcher, "https://ec.europa.eu/start");
    expect(await res.text()).toBe("PK");
    expect(seen).toEqual([null, "JSESSIONID=abc", "JSESSIONID=abc"]);
  });
});
