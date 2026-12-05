/**
 * Build-breaking checks for the evidence standard in AGENTS.md. Never weaken or skip these to
 * make a build pass: fix the data or the evidence instead.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  archivePath,
  type CapturesManifest,
  CapturesManifestSchema,
  type Claim,
  type CountryEvidence,
  CountryEvidenceSchema,
  countryRefs,
  derivedDisplay,
  ENUM_COLUMNS,
  type EvidenceRef,
  type EvidenceSource,
  EvidenceSourceSchema,
  evidenceKey,
  htmlToVisibleText,
  normalizeText,
  quoteInPinpoint,
  resolvePath,
  STATUS_COLUMNS,
  servedEvidence,
  sourceIndex,
  statusProblems,
  viewerPath,
} from "../src/customs/evidence.js";
import {
  COUNTRY_EVIDENCE,
  claimsForOutput,
  countryPageUrl,
  linkOutputToClaims,
} from "../src/customs/evidence-pack.js";
import { isOfficialGovUrl } from "../src/customs/schemas.js";

const ROOT = resolve(import.meta.dirname, "../../..");
const readJson = (rel: string) => JSON.parse(readFileSync(resolve(ROOT, rel), "utf8"));
const today = new Date().toISOString().slice(0, 10);

const sources = Object.fromEntries(
  Object.entries(readJson("rules/evidence/sources.json").sources as Record<string, unknown>).map(
    ([id, s]) => [id, EvidenceSourceSchema.parse(s)],
  ),
);
const captures = CapturesManifestSchema.parse(readJson("rules/evidence/captures.json"));
const overlay = readJson("rules/overlays/vat-and-deminimis.json");
const tariffs = { EU: readJson("rules/tariffs/eu.json") };

const countries: CountryEvidence[] = readdirSync(resolve(ROOT, "rules/evidence/claims"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => CountryEvidenceSchema.parse(readJson(`rules/evidence/claims/${f}`)));

/** Cloudflare Workers static assets: largest file served. */
const MAX_ASSET_BYTES = 25 * 1024 * 1024;

const readRepoFile = (rel: string) => readFileSync(resolve(ROOT, rel));

interface Archive {
  manifest: CapturesManifest;
  srcs: Record<string, EvidenceSource | undefined>;
  readFile: (rel: string) => Buffer;
}
const archive: Archive = { manifest: captures, srcs: sources, readFile: readRepoFile };

/**
 * The archived snapshot of a source, checked: listed in the manifest, named by its hash, small
 * enough to serve, and decompressing to exactly the bytes its SHA-256 names. Returns the page's
 * visible text, or the problems.
 */
function readSnapshot(
  sourceId: string,
  { manifest, readFile }: Archive = archive,
): { text: string; html: string } | { problems: string[] } {
  const snap = manifest.snapshots[sourceId];
  if (!snap) return { problems: [`${sourceId}: no archived snapshot`] };
  const problems: string[] = [];
  const named = `rules/evidence/snapshots/${sourceId}-${snap.sha256.slice(0, 16)}.html.gz`;
  if (snap.path !== named) problems.push(`${sourceId}: snapshot path must be ${named}`);
  let gz: Buffer;
  try {
    gz = readFile(snap.path);
  } catch {
    return { problems: [...problems, `${sourceId}: snapshot file missing: ${snap.path}`] };
  }
  if (gz.length > MAX_ASSET_BYTES) problems.push(`${sourceId}: snapshot too large to serve`);
  let bytes: Buffer;
  try {
    bytes = gunzipSync(gz);
  } catch {
    return { problems: [...problems, `${sourceId}: snapshot is not a valid gzip`] };
  }
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== snap.sha256)
    problems.push(`${sourceId}: snapshot SHA-256 is ${sha}, not ${snap.sha256}`);
  if (problems.length > 0) return { problems };
  const html = bytes.toString("utf8");
  return { text: htmlToVisibleText(html), html };
}

const snapshotCache = new Map<string, { text: string; html: string }>();
function archived(sourceId: string): { text: string; html: string } {
  const cached = snapshotCache.get(sourceId);
  if (cached !== undefined) return cached;
  const read = readSnapshot(sourceId);
  if ("problems" in read) throw new Error(read.problems.join("; "));
  snapshotCache.set(sourceId, read);
  return read;
}
const visibleSnapshot = (sourceId: string) => archived(sourceId).text;
/** Whether `quote` lies in the section `pinpoint` names in the archived copy of `sourceId`. */
const inPinpoint = (sourceId: string, pinpoint: string, quote: string) => {
  const { text, html } = archived(sourceId);
  return quoteInPinpoint(text, pinpoint, quote, html);
};

/**
 * Everything one quote needs to be published: a known official source; an intact archived
 * snapshot; the quote verbatim in it, inside the section its pinpoint names; emphasis inside the
 * quote; a translation for a non-English source; the snapshot and quote served where the viewer
 * reads them; and a screenshot only if the source requires one.
 */
function refProblems(ref: EvidenceRef, a: Archive = archive): string[] {
  const where = `${ref.sourceId} ${ref.pinpoint}`;
  const source = a.srcs[ref.sourceId];
  if (!source) return [`${where}: unknown source`];
  const problems: string[] = [];
  if (!isOfficialGovUrl(source.url) || !isOfficialGovUrl(source.captureUrl)) {
    problems.push(`${where}: source is not on an official government or legal domain`);
  }
  if (source.language !== "en" && !ref.translation) {
    problems.push(`${where}: non-English quote needs a translation`);
  }
  const q = normalizeText(ref.quote);
  for (const e of ref.emphasis) {
    if (!q.includes(normalizeText(e))) problems.push(`${where}: emphasis "${e}" not in quote`);
  }
  const read = a === archive ? archived(ref.sourceId) : readSnapshot(ref.sourceId, a);
  if ("problems" in read) return [...problems, ...read.problems];
  if (!read.text.includes(q)) problems.push(`${where}: quote not verbatim in archived source`);
  else if (quoteInPinpoint(read.text, ref.pinpoint, ref.quote, read.html) !== true) {
    problems.push(
      `${where}: quote not inside the section its pinpoint names (or pinpoint form not supported)`,
    );
  }
  problems.push(...servingProblems(ref, a));
  if (source.screenshot) problems.push(...screenshotProblems(ref, a));
  return problems;
}

/**
 * The viewer (apps/web/src/pages/evidence/view.astro) can show this quote: its link names the
 * source, the site serves the source's index with this quote, and the index points at the
 * archive path the site serves this snapshot under (apps/web/src/pages/evidence/archive).
 */
function servingProblems(ref: EvidenceRef, a: Archive): string[] {
  const key = evidenceKey(ref);
  const where = `${ref.sourceId} ${ref.pinpoint}`;
  const problems: string[] = [];
  const link = viewerPath(ref);
  // The viewer's own parse of its link (view.astro).
  const linked = /^([a-z0-9-]+)--[0-9a-f]{14}$/.exec(
    new URL(link, "https://x").searchParams.get("ref") ?? "",
  );
  if (linked?.[1] !== ref.sourceId) problems.push(`${where}: viewer link ${link} names no source`);
  const served = servedEvidence(countries, a.srcs, a.manifest)[ref.sourceId];
  const snap = a.manifest.snapshots[ref.sourceId];
  if (!served || !snap) return [...problems, `${where}: source not served`];
  const index = sourceIndex(served);
  const entry = index.refs[key];
  if (!entry || entry.quote !== ref.quote || entry.pinpoint !== ref.pinpoint) {
    problems.push(`${where}: quote not in the served source index`);
  }
  if (index.snapshot.href !== archivePath(snap.sha256) || index.snapshot.sha256 !== snap.sha256) {
    problems.push(`${where}: served index points at another snapshot`);
  }
  return problems;
}

/** For a source marked `screenshot: true`: a PNG from its current snapshot, intact. */
function screenshotProblems(ref: EvidenceRef, a: Archive): string[] {
  const where = `${ref.sourceId} ${ref.pinpoint}`;
  const image = a.manifest.images[evidenceKey(ref)];
  const snap = a.manifest.snapshots[ref.sourceId];
  if (!image) return [`${where}: source requires a screenshot; none captured`];
  let png: Buffer;
  try {
    png = a.readFile(image.path);
  } catch {
    return [`${where}: screenshot file missing: ${image.path}`];
  }
  const problems: string[] = [];
  if (createHash("sha256").update(png).digest("hex") !== image.sha256) {
    problems.push(`${where}: screenshot differs from its recorded SHA-256`);
  }
  if (image.snapshotSha256 !== snap?.sha256)
    problems.push(`${where}: screenshot of an older snapshot`);
  return problems;
}

/** "4.9" also as "4,9"; whole-number match only (no 150 inside 1500). */
function numberAppearsIn(n: number, haystack: string): boolean {
  const forms = new Set([String(n), String(n).replace(".", ",")]);
  return [...forms].some((f) =>
    new RegExp(`(?<![\\d.,])${f.replace(/[.,]/g, "[.,]")}(?![\\d]|[.,]\\d)`).test(haystack),
  );
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const GERMAN_MONTHS = [
  "Jänner|Januar",
  "Februar|Feber",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

/** "4.9" as a regex that also matches "4,9"; never part of a longer number. */
const num = (token: string) => `(?<![\\d.,])${token.replace(/[.,]/g, "[.,]")}(?![\\d]|[.,]\\d)`;

const CURRENCY_CODES = [...Intl.supportedValuesOf("currency"), "NIS"].filter(
  (c) => c !== "EUR" && c !== "USD",
);
const CURRENCY_AMOUNT = new RegExp(
  `\\b(${CURRENCY_CODES.join("|")}) ?(\\d+(?:[.,]\\d+)?)|(\\d+(?:[.,]\\d+)?) ?(${CURRENCY_CODES.join("|")})\\b`,
  "g",
);

/**
 * Every value a reader sees in a claim (its label and its displayed text) must appear in the
 * claim's quotes with its unit:
 * - amounts: "€22" needs "EUR 22", "€22", "22 EUR", "22 Euro" or "22 euro" ("Article 22" does not count);
 *   "USD 75" needs "USD 75", "$75", "75$" or "75 דולר"; any other ISO currency code (and NIS)
 *   needs that code next to the number ("NIS 75" is not proven by "75$")
 * - percentages: "4.9%" needs "4.9%", "4,9 %", "4.9 per cent" or "4,9 Prozent"
 * - dates: "1 July 2026" needs "1 July 2026", "01.07.2026" or "1. Juli 2026"
 * Any other number (an article, annex or CN code) must appear in the quotes as a whole number.
 */
function unquotedNumbers(shown: string, quotes: string): string[] {
  const missing: string[] = [];
  const check = (whole: string, forms: string[]) => {
    if (!forms.some((f) => new RegExp(f).test(quotes))) missing.push(whole);
    return " ";
  };
  const dateRe = new RegExp(`\\b(\\d{1,2}) (${MONTHS.join("|")}) (\\d{4})\\b`, "g");
  let rest = shown.replace(dateRe, (whole, d: string, month: string, y: string) => {
    const m = MONTHS.indexOf(month);
    const dd = d.padStart(2, "0");
    const mm = String(m + 1).padStart(2, "0");
    return check(whole, [
      `(?<!\\d)${d} ${month} ${y}`,
      `(?<!\\d)0?${d}\\.0?${m + 1}\\.${y}`,
      `(?<!\\d)${d}\\. (?:${GERMAN_MONTHS[m]}) ${y}`,
      `(?<!\\d)${dd}\\.${mm}\\.${y}`,
    ]);
  });
  const amount = /(?:€|EUR) ?(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?) ?(?:€|EUR\b|[Ee]uros?\b)/g;
  rest = rest.replace(amount, (whole, a?: string, b?: string) => {
    const n = num(a ?? b ?? "");
    return check(whole, [`(?:€|EUR) ?${n}`, `${n} ?(?:€|EUR\\b|[Ee]uros?\\b)`]);
  });
  const usd = /(?:USD|\$) ?(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?) ?(?:USD\b|\$)/g;
  rest = rest.replace(usd, (whole, a?: string, b?: string) => {
    const n = num(a ?? b ?? "");
    return check(whole, [`(?:USD|\\$) ?${n}`, `${n} ?(?:USD\\b|\\$|דולר)`]);
  });
  // Any other currency, by ISO code (and NIS for the shekel): its code must be quoted with it.
  rest = rest.replace(
    CURRENCY_AMOUNT,
    (whole, code1?: string, a?: string, b?: string, code2?: string) => {
      const n = num(a ?? b ?? "");
      const code = code1 ?? code2 ?? "";
      return check(whole, [`${code} ?${n}`, `${n} ?${code}\\b`]);
    },
  );
  rest = rest.replace(/(\d+(?:[.,]\d+)?) ?%/g, (whole, n: string) =>
    check(whole, [`${num(n)} ?%`, `${num(n)} (?:per cent|Prozent)`]),
  );
  for (const token of rest.match(/\d+(?:[.,]\d+)?/g) ?? []) check(token, [num(token)]);
  return missing;
}

/**
 * Displayed values that do not follow their data or quotes: enum, category and status cells,
 * and "per <unit>" phrases no quote states.
 */
function displayProblems(doc: CountryEvidence, resolve: (path: string) => unknown): string[] {
  const problems: string[] = [];
  for (const t of doc.tables) {
    const rowRates = t.rows.map(
      (row) =>
        row
          .flatMap((id) => doc.claims[id]?.binds ?? [])
          .find((b) => /(^country\.standardRatePct|\.ratePct)$/.test(b.path))?.equals,
    );
    t.columns.forEach((column, col) => {
      t.rows.forEach((row, r) => {
        const id = row[col] ?? "";
        const claim = doc.claims[id];
        if (!claim) return;
        const field = ENUM_COLUMNS[column];
        if (field) {
          const bind = claim.binds.find((b) => b.path.endsWith(`.${field}`));
          const want = bind && derivedDisplay(field, resolve(bind.path));
          const ok =
            want !== undefined &&
            (claim.display === want ||
              (field === "category" && claim.display.startsWith(`${want}, `)));
          if (!ok)
            problems.push(`${id}: "${claim.display}" is not derived from ${field} (${want})`);
        }
        if (column === "Category") {
          // A category may name the other rows' rates it yields to, never its own.
          for (const [, n] of claim.display.matchAll(/(\d+(?:[.,]\d+)?) ?%/g)) {
            const rate = Number(n?.replace(",", "."));
            const others = rowRates.filter((_, i) => i !== r);
            if (rate === rowRates[r] || !others.includes(rate)) {
              problems.push(`${id}: ${rate}% is not another row's rate`);
            }
          }
        }
        if (STATUS_COLUMNS.has(column)) {
          for (const p of statusProblems(claim, resolve, today)) problems.push(`${id}: ${p}`);
        }
      });
    });
  }
  for (const [id, claim] of Object.entries(doc.claims)) {
    if (claim.kind !== "fact") continue;
    const quotes = claim.evidence.map((e) => normalizeText(e.quote));
    for (const [per] of claim.display.matchAll(/\bper [a-z]+/g)) {
      if (!quotes.some((q) => q.includes(per))) problems.push(`${id}: "${per}" is in no quote`);
    }
  }
  return problems;
}

describe("claim-level evidence (AGENTS.md citation standard)", () => {
  it("has at least one fully evidenced country", () => {
    expect(countries.map((c) => c.country)).toEqual(expect.arrayContaining(["AT", "IL"]));
  });

  it("serves every evidenced country from the API", () => {
    expect(Object.keys(COUNTRY_EVIDENCE).sort()).toEqual(countries.map((c) => c.country).sort());
  });

  it("catches a displayed value that no quote states with its unit", () => {
    expect(unquotedNumbers("up to €22", "not exceeding EUR 22")).toEqual([]);
    expect(unquotedNumbers("up to €22", "deren Gesamtwert 22 Euro nicht übersteigt")).toEqual([]);
    expect(unquotedNumbers("up to €25", "not exceeding EUR 22")).toEqual(["€25"]);
    expect(unquotedNumbers("up to €22", "see Article 22 and 22%")).toEqual(["€22"]);
    expect(unquotedNumbers("4.9%", "ermäßigt sich auf 4,9%")).toEqual([]);
    expect(unquotedNumbers("20%", "Article 20 of the Regulation")).toEqual(["20%"]);
    expect(unquotedNumbers("from 1 July 2026", "treten mit 1. Juli 2026 in Kraft")).toEqual([]);
    expect(unquotedNumbers("from 1 July 2026", "Inkrafttretensdatum 01.07.2026")).toEqual([]);
    expect(unquotedNumbers("from 1 July 2027", "treten mit 1. Juli 2026 in Kraft")).toEqual([
      "1 July 2027",
    ]);
    expect(unquotedNumbers("CN 0808", "Positionen 0808 und 0809")).toEqual([]);
    expect(unquotedNumbers("€150", "EUR 1500")).toEqual(["€150"]);
    expect(unquotedNumbers("up to USD 75", "שערכם הכולל עד 75$ - פטור")).toEqual([]);
    expect(unquotedNumbers("up to USD 500", 'אינו עולה על 500 דולר ארה"ב')).toEqual([]);
    expect(unquotedNumbers("up to USD 150", "בהפרש של עד 150 שעות")).toEqual(["USD 150"]);
    expect(unquotedNumbers("up to USD 75", "אינו עולה על 750 דולר")).toEqual(["USD 75"]);
    expect(unquotedNumbers("above NIS 75", "שערכם הכולל עד 75$ - פטור")).toEqual(["NIS 75"]);
    expect(unquotedNumbers("above GBP 135", "not exceeding GBP 135")).toEqual([]);
    expect(unquotedNumbers("above 135 GBP", "not exceeding £135")).toEqual(["135 GBP"]);
  });

  it("rejects the historical €22 exemption displayed as €23 (quotes contain 'Article 23')", () => {
    const claim = countries.find((c) => c.country === "AT")?.claims["AT.lv.vatRelief.name"];
    expect(claim).toBeDefined();
    const quotes = (claim?.evidence ?? []).map((e) => normalizeText(e.quote)).join(" \u0000 ");
    expect(quotes).toContain("Article 23");
    const shown = `${claim?.label} ${claim?.display}`;
    expect(unquotedNumbers(shown, quotes)).toEqual([]);
    expect(unquotedNumbers(shown.replaceAll("22", "23"), quotes)).toEqual(
      expect.arrayContaining(["€23"]),
    );
  });

  it("locates quotes in the section their pinpoint names, not anywhere on the page", () => {
    const s10 = visibleSnapshot("at-ustg-s10");
    const q = "Die Steuer ermäßigt sich auf 4,9% für die Lieferungen und die Einfuhr";
    expect(quoteInPinpoint(s10, "s 10(1a)", q)).toBe(true);
    expect(quoteInPinpoint(s10, "s 10(2)", q)).toBe(false);
    expect(quoteInPinpoint(s10, "s 10 somewhere", q)).toBe(null);
    const reg382 = visibleSnapshot("eu-reg-2026-382");
    const a4 = "It shall apply from 1 July 2026.";
    expect(quoteInPinpoint(reg382, "art 4", a4)).toBe(true);
    expect(quoteInPinpoint(reg382, "art 2", a4)).toBe(false);
    const art2 = "a customs duty of EUR 3 per item in a consignment";
    expect(quoteInPinpoint(reg382, "art 2", art2)).toBe(true);
    expect(quoteInPinpoint(reg382, "art 2(9)", art2)).toBe(false);
    const d1022 = visibleSnapshot("eu-reg-del-2026-1022");
    const item = "‘item’ means one or more goods in a consignment";
    expect(quoteInPinpoint(d1022, "art 1(1)(b)", item)).toBe(true);
    expect(quoteInPinpoint(d1022, "art 1(10)", item)).toBe(false);
    const maintained = "the customs duty relief for goods below EUR 150 was maintained";
    expect(quoteInPinpoint(reg382, "recital 2", maintained)).toBe(true);
    expect(quoteInPinpoint(reg382, "art 1", maintained)).toBe(false);
  });

  it("resolves gov.il and Israeli tariff pinpoints to the section they name, and rejects wrong ones", () => {
    const sec = "עלויות המשלוח והביטוח מתווספות לערך המוצר לצורך מסים";
    const info = "il-ita-personal-import-info";
    expect(inPinpoint(info, 'section "כללי" (General)', sec)).toBe(true);
    // A sentence from another section of the same page.
    expect(inPinpoint(info, 'section "כללי" (General)', "יבוא רכב הינו תהליך מורכב")).toBe(false);
    expect(inPinpoint(info, 'section "כללי" (General)', "טובין שערכם אינו עולה על 200$")).toBe(
      false,
    );
    expect(inPinpoint(info, 'section "יבוא רכב" (Vehicle import)', sec)).toBe(false);
    expect(inPinpoint(info, 'section "No such section"', sec)).toBe(null);
    expect(inPinpoint(info, 'section "General"', sec)).toBe(null);
    expect(inPinpoint(info, "ch 1", sec)).toBe(null);
    // Without the HTML the section cannot be located.
    expect(quoteInPinpoint(visibleSnapshot(info), 'section "כללי" (General)', sec)).toBe(null);

    const ch4 = "il-ita-guide-ch4";
    const q75 = "משלוח המכיל חפצים שערכם הכולל עד 75$ - פטור לחלוטין מתשלום מסי יבוא.";
    expect(inPinpoint(ch4, "ch 4", q75)).toBe(true);
    expect(inPinpoint(ch4, "ch 5", q75)).toBe(null);
    expect(inPinpoint(ch4, "ch 99", q75)).toBe(null);
    // A chapter-menu entry and the page header are not chapter text.
    expect(inPinpoint(ch4, "ch 4", "יבוא משלוח שערכו מעל $1,000")).toBe(false);
    expect(inPinpoint(ch4, "ch 4", "מדריך זה מרכז את כל המידע")).toBe(false);

    const vh = "il-ita-vat-history";
    expect(inPinpoint(vh, "list of rate changes", '1.1.25 עלה המע"מ ל-18%')).toBe(true);
    expect(inPinpoint(vh, "list of rate changes", 'בדף זה מרוכזים שינויי שיעור המע"מ')).toBe(false);

    const t02 = "il-tariff-9802000000";
    const q02 = 'ובלבד שמחיר העסקה שלהם אינו עולה על 75 דולר ארה"ב';
    expect(inPinpoint(t02, "First Addition, item 98.02 (discount code 9802000000)", q02)).toBe(
      true,
    );
    // Item number and code disagree.
    expect(inPinpoint(t02, "First Addition, item 98.99 (discount code 9802000000)", q02)).toBe(
      null,
    );
    expect(
      inPinpoint(t02, "First Addition, item 98.02 (discount code 9802000000) whole page", q02),
    ).toBe(null);
    // The item text is not its parent group's.
    expect(inPinpoint(t02, "First Addition, item 90.00 (discount code 9000000000)", q02)).toBe(
      false,
    );
    const leaf = "il-tariff-9803300000";
    const q03 = 'אינו עולה על 500 דולר ארה"ב';
    const rate = "כללי פטור כל אחד 11/11/2019 31/12/2069";
    expect(inPinpoint(leaf, "First Addition, item 98.03 (discount code 9803000000)", q03)).toBe(
      true,
    );
    expect(inPinpoint(leaf, "First Addition, item 98.03, discount code 9803300000", q03)).toBe(
      false,
    );
    expect(
      inPinpoint(leaf, "First Addition, item 98.03, discount code 9803300000, customs rate", rate),
    ).toBe(true);
    // The rates table belongs to the page's own item only.
    expect(
      inPinpoint(leaf, "First Addition, item 98.03, discount code 9803000000, customs rate", rate),
    ).toBe(null);
    expect(
      inPinpoint(
        "il-tariff-9803101000",
        "First Addition, item 98.03, discount code 9803102000, customs rate",
        rate,
      ),
    ).toBe(null);
    // The purchase-tax table is not the customs rate.
    expect(
      inPinpoint(
        leaf,
        "First Addition, item 98.03, discount code 9803300000, customs rate",
        'מס קניה שיעור מס יחידת מידה תמ"א',
      ),
    ).toBe(false);
  });

  it("cites each corrigendum: verbatim, in its pinpoint, archived, served, and reflected in the citation", () => {
    const corrected = Object.values(sources).filter((s) => s.correctedBy.length > 0);
    expect(corrected.map((s) => s.id)).toContain("eu-reg-del-2026-1022");
    for (const source of corrected) {
      for (const ref of source.correctedBy) {
        const where = `${source.id} corrected by ${ref.sourceId} ${ref.pinpoint}`;
        expect(refProblems(ref), where).toEqual([]);
        for (const e of ref.emphasis) {
          expect(ref.quote.includes(e), `${where}: emphasis "${e}" not in quote`).toBe(true);
          expect(source.oscola.includes(e), `${where}: citation lacks the corrected "${e}"`).toBe(
            true,
          );
        }
      }
    }
  });

  it("serves every cited snapshot at its hash-addressed path, within the static-asset limits", () => {
    const served = servedEvidence(countries, sources, captures);
    const refs = countries.flatMap((doc) => countryRefs(doc, sources));
    expect(Object.keys(served).sort()).toEqual([...new Set(refs.map((r) => r.sourceId))].sort());
    for (const ref of refs) expect(servingProblems(ref, archive), ref.sourceId).toEqual([]);
    for (const [id, { snapshot }] of Object.entries(served)) {
      expect(archivePath(snapshot.sha256), id).toBe(`/evidence/archive/${snapshot.sha256}.html.gz`);
      expect(readSnapshot(id), id).toHaveProperty("text");
    }
  });

  it("fails the gate when a snapshot byte or its recorded hash changes, and not when a PNG is deleted", () => {
    const at = countries.find((c) => c.country === "AT");
    expect(at).toBeDefined();
    const refs = countryRefs(at as CountryEvidence, sources);
    const ref = refs.find((r) => r.sourceId === "at-ustg-s10") as EvidenceRef;
    const snap = captures.snapshots["at-ustg-s10"];
    if (!snap) throw new Error("no snapshot for at-ustg-s10");
    const path = snap.path;

    // One byte of the archived page changed (re-gzipped, so the file is still a valid gzip).
    const page = gunzipSync(readRepoFile(path));
    const at4 = page.indexOf("4,9%");
    expect(at4).toBeGreaterThan(0);
    const edited = Buffer.from(page);
    edited[at4] = "5".charCodeAt(0);
    const byteChanged: Archive = {
      ...archive,
      readFile: (rel) => (rel === path ? gzipSync(edited) : readRepoFile(rel)),
    };
    expect(refProblems(ref, byteChanged).join()).toMatch(/SHA-256 is [0-9a-f]{64}, not/);

    // A byte of the gzip file itself changed.
    const gz = Buffer.from(readRepoFile(path));
    gz[gz.length - 9] = (gz[gz.length - 9] ?? 0) ^ 0xff;
    const gzChanged: Archive = {
      ...archive,
      readFile: (rel) => (rel === path ? gz : readRepoFile(rel)),
    };
    expect(refProblems(ref, gzChanged)).not.toEqual([]);

    // The recorded hash changed.
    const otherHash = `${snap.sha256.slice(0, 63)}${snap.sha256.endsWith("0") ? "1" : "0"}`;
    const hashChanged: Archive = {
      ...archive,
      manifest: {
        ...captures,
        snapshots: {
          ...captures.snapshots,
          "at-ustg-s10": { ...snap, sha256: otherHash },
        },
      },
    };
    expect(refProblems(ref, hashChanged).join()).toMatch(/SHA-256 is [0-9a-f]{64}, not/);

    // The snapshot file deleted.
    const deleted: Archive = {
      ...archive,
      readFile: (rel) => {
        if (rel === path) throw new Error("ENOENT");
        return readRepoFile(rel);
      },
    };
    expect(refProblems(ref, deleted).join()).toMatch(/snapshot file missing/);

    // Every PNG deleted: nothing fails, because no source requires a screenshot.
    const noPngs: Archive = {
      ...archive,
      manifest: { ...captures, images: {} },
      readFile: (rel) => {
        if (rel.endsWith(".png")) throw new Error("ENOENT");
        return readRepoFile(rel);
      },
    };
    for (const r of refs) expect(refProblems(r, noPngs), `${r.sourceId} ${r.pinpoint}`).toEqual([]);

    // A source that keeps screenshots still fails without its PNG.
    const s10 = sources["at-ustg-s10"] as EvidenceSource;
    const requiresPng: Archive = {
      ...noPngs,
      srcs: { ...sources, "at-ustg-s10": { ...s10, screenshot: true } },
    };
    expect(refProblems(ref, requiresPng).join()).toMatch(/requires a screenshot/);
  });

  it("keeps each optional screenshot paired with the current archived snapshot of its source", () => {
    const keys = new Set(
      countries.flatMap((doc) => countryRefs(doc, sources).map((ref) => evidenceKey(ref))),
    );
    for (const [key, image] of Object.entries(captures.images)) {
      const snap = captures.snapshots[image.sourceId];
      expect(snap, `${key}: no snapshot for ${image.sourceId}`).toBeDefined();
      expect(image.snapshotSha256, `${key}: image is from an older snapshot`).toBe(snap?.sha256);
      expect(image.capturedAt, `${key}: image date differs from snapshot date`).toBe(
        snap?.fetchedAt,
      );
      expect(keys.has(key), `${key}: stale capture no claim uses`).toBe(true);
      const png = resolve(ROOT, image.path);
      expect(
        existsSync(png) && createHash("sha256").update(readFileSync(png)).digest("hex"),
        `${key}: PNG differs from its recorded SHA-256`,
      ).toBe(image.sha256);
      expect(image.path, `${key}: image path must name its snapshot hash`).toContain(
        `-${image.snapshotSha256.slice(0, 12)}.png`,
      );
    }
    for (const [id, snap] of Object.entries(captures.snapshots)) {
      expect(snap.path, `${id}: snapshot path must name its hash`).toBe(
        `rules/evidence/snapshots/${id}-${snap.sha256.slice(0, 16)}.html.gz`,
      );
    }
  });

  it("keeps an evidenced country's overlay sourceUrl at the page; outputs link to their own claims", () => {
    for (const doc of countries) {
      expect(overlay.countries[doc.country].sourceUrl, doc.country).toBe(
        countryPageUrl(doc.country),
      );
      const tax = claimsForOutput(doc.country, "destination_tax_summary");
      const taxPaths = tax.flatMap((c) => doc.claims[c.id]?.binds.map((b) => b.path) ?? []);
      expect(taxPaths, `${doc.country}: tax step`).toEqual(
        expect.arrayContaining(["country.standardRatePct", "country.valuationBase"]),
      );
      for (const c of tax) {
        expect(c.url).toBe(`${countryPageUrl(doc.country)}#claim-${encodeURIComponent(c.id)}`);
      }
      // The step is verified only if a fact claim proves every value it states.
      const step = linkOutputToClaims({
        step: "destination_tax_summary",
        sourceUrl: countryPageUrl(doc.country),
        verification: "unverified" as const,
      });
      expect(step.verification, doc.country).toBe(
        tax.every((c) => c.kind === "fact") ? undefined : "unverified",
      );
    }
  });

  it("keeps an output unverified when a value it relies on has no fact claim", () => {
    const at = countryPageUrl("AT");
    const step = {
      step: "destination_tax_summary",
      sourceUrl: at,
      verification: "unverified" as const,
    };
    expect(linkOutputToClaims(step).verification).toBeUndefined();
    const doc = COUNTRY_EVIDENCE.AT;
    if (!doc) throw new Error("AT evidence missing");
    const base = Object.entries(doc.claims).find(([, c]) =>
      c.binds.some((b) => b.path === "country.valuationBase"),
    );
    expect(base).toBeDefined();
    const [id, claim] = base ?? ["", doc.claims[""]];
    if (!claim) return;
    // Unbinding the base (or proving it only by policy) must not leave the step verified.
    for (const changed of [
      { ...claim, binds: [] },
      { ...claim, kind: "policy" as const, evidence: [], policyNote: "x" },
    ]) {
      COUNTRY_EVIDENCE.AT = { ...doc, claims: { ...doc.claims, [id]: changed } };
      try {
        expect(linkOutputToClaims(step).verification, JSON.stringify(changed.binds)).toBe(
          "unverified",
        );
      } finally {
        COUNTRY_EVIDENCE.AT = doc;
      }
    }
  });

  it("keeps the rule data null where a page omits a value as null", () => {
    for (const doc of countries) {
      for (const o of doc.omitted) {
        if (o.overlayValue !== null) continue;
        expect(
          resolvePath({ country: overlay.countries[doc.country] }, o.path),
          `${doc.country} ${o.path}`,
        ).toBeNull();
      }
    }
  });

  it("names the omitted value as null in the data when its reason says so", () => {
    for (const doc of countries) {
      for (const o of doc.omitted) {
        if (/overlay value is null/.test(o.reason)) {
          expect(o.overlayValue, `${doc.country} ${o.path}: set overlayValue: null`).toBeNull();
        }
      }
    }
  });

  it("cites only official government or legal sources", () => {
    for (const s of Object.values(sources)) {
      expect(isOfficialGovUrl(s.url), `${s.id} url ${s.url}`).toBe(true);
      expect(isOfficialGovUrl(s.captureUrl), `${s.id} captureUrl ${s.captureUrl}`).toBe(true);
    }
  });

  it("archives every source as fetched (HTTP response bytes, or the DOM a browser rendered), proves its version in force, and is not dated in the future", () => {
    for (const [id, snap] of Object.entries(captures.snapshots)) {
      const source = sources[id];
      expect(source, `snapshot for unknown source ${id}`).toBeDefined();
      expect(snap.fetchedAt <= today, `${id} fetchedAt in the future`).toBe(true);
      expect(
        visibleSnapshot(id).includes(normalizeText(source?.versionQuote ?? "\u0000")),
        `${id}: versionQuote not in archived page`,
      ).toBe(true);
    }
  });

  for (const doc of countries) {
    // The quote engine applies the standard rate to every imported line (quote.ts), so these are
    // the values the API acts on for the standard-rate row.
    const country = overlay.countries[doc.country];
    const context = {
      country: {
        ...country,
        standardRate: { category: "standard", appliesToImportGoods: true },
      },
      tariffs,
    };
    const entries = Object.entries(doc.claims) as [string, Claim][];

    describe(doc.country, () => {
      it("renders only defined claims and defines no unused ones", () => {
        const used = new Set([
          ...doc.cards.map((c) => c.claim),
          ...doc.tables.flatMap((t) => [...t.rows.flat(), ...t.notes]),
        ]);
        for (const id of used) expect(doc.claims[id], `undefined claim ${id}`).toBeDefined();
        for (const [id] of entries)
          expect(used.has(id), `claim ${id} is never displayed`).toBe(true);
        for (const t of doc.tables) {
          for (const row of t.rows) expect(row.length, `${t.id} row width`).toBe(t.columns.length);
        }
      });

      it("binds every displayed rule value to a claim, or omits it with a reason", () => {
        const country = context.country;
        expect(country, `${doc.country} missing from overlay`).toBeDefined();
        const required = [
          "country.standardRatePct",
          "country.valuationBase",
          "country.tariffJurisdiction",
          "country.originDeclarationThreshold",
          "country.currency",
          ...country.reducedRates.flatMap((r: { ratePct: number }) =>
            ["ratePct", "scope", "appliesToImportGoods"].map(
              (f) => `country.reducedRates[ratePct=${r.ratePct}].${f}`,
            ),
          ),
          ...(["dutyRelief", "vatRelief", "simplifiedEntry"] as const).map((k) =>
            country.deMinimis[k] ? `country.deMinimis.${k}.amount` : `country.deMinimis.${k}`,
          ),
          ...country.checkoutBuyerIds.flatMap((b: { field: string }) =>
            ["label", "appliesTo", "required", "pattern"].map(
              (f) => `country.checkoutBuyerIds[field=${b.field}].${f}`,
            ),
          ),
        ];
        const bound = new Set(entries.flatMap(([, c]) => c.binds.map((b) => b.path)));
        const omitted = doc.omitted.map((o) => o.path);
        for (const path of required) {
          const ok = bound.has(path) || omitted.some((o) => path === o || path.startsWith(`${o}.`));
          expect(ok, `${doc.country}: ${path} is neither claimed nor omitted`).toBe(true);
        }
      });

      it("derives every enum, boolean, category and status cell from its data", () => {
        expect(displayProblems(doc, (p) => resolvePath(context, p))).toEqual([]);
      });

      it("fails the build for reviewers' display mutations", () => {
        const byCountry: Record<string, [string, string, string][]> = {
          AT: [
            ["AT.vat.r4_9.import", "Yes", "No"],
            ["AT.buyer.vat.appliesTo", "B2B", "B2C"],
            ["AT.buyer.vat.required", "Optional", "Required by law"],
            ["AT.vat.standard.category", "Standard", "Reduced"],
            ["AT.lv.dutyRelief.status", "Abolished from 1 July 2026", "Still in force"],
            ["AT.lv.flatDuty.status", "€3 per item", "€3 per consignment"],
            ["AT.vat.r13.category", "4.9% and 10%", "4.9% and 13%"],
          ],
          IL: [
            ["IL.vat.standard.import", "Yes", "No"],
            ["IL.buyer.id.appliesTo", "All buyers", "B2B"],
            ["IL.buyer.id.required", "Required", "Optional"],
            // The figures the audit found wrong or disputed: the old USD 75 duty relief, and the
            // USD 150 and USD 130 orders the Knesset rejected.
            ["IL.lv.dutyRelief.status", "up to USD 500", "up to USD 75"],
            ["IL.lv.allTaxes.status", "USD 75", "USD 150"],
            ["IL.lv.allTaxes.status", "USD 75", "USD 130"],
            ["IL.lv.split.status", "72 hours", "96 hours"],
          ],
        };
        const mutations = byCountry[doc.country];
        expect(mutations, `${doc.country}: no display mutations defined`).toBeDefined();
        if (!mutations) return;
        for (const [id, from, to] of mutations) {
          const claim = doc.claims[id];
          expect(claim?.display, id).toContain(from);
          if (!claim) continue;
          const mutated: CountryEvidence = {
            ...doc,
            claims: { ...doc.claims, [id]: { ...claim, display: claim.display.replace(from, to) } },
          };
          expect(
            displayProblems(mutated, (p) => resolvePath(context, p)).some((m) => m.startsWith(id)),
            `${id}: "${from}" -> "${to}" passes`,
          ).toBe(true);
        }
      });

      for (const [id, claim] of entries) {
        it(`${id} is proven`, () => {
          for (const b of claim.binds) {
            expect(resolvePath(context, b.path), `${id}: data at ${b.path}`).toStrictEqual(
              b.equals,
            );
            if (typeof b.equals === "number") {
              const n = b.path.endsWith(".amount") ? b.equals / 100 : b.equals;
              expect(numberAppearsIn(n, claim.display), `${id}: ${n} not in display`).toBe(true);
              if (claim.kind === "fact") {
                const inQuote = claim.mustQuote.flat().some((alt) => numberAppearsIn(n, alt));
                expect(inQuote, `${id}: ${n} not required in any quote`).toBe(true);
              }
            }
          }
          if (claim.kind === "policy") return;

          const quotes = claim.evidence.map((e) => normalizeText(e.quote));
          expect(
            unquotedNumbers(`${claim.label} ${claim.display}`, quotes.join(" \u0000 ")),
            `${id}: numbers or dates shown but stated in no quote`,
          ).toEqual([]);
          for (const group of claim.mustQuote) {
            const found = group.some((alt) => quotes.some((q) => q.includes(normalizeText(alt))));
            expect(found, `${id}: no quote contains any of ${JSON.stringify(group)}`).toBe(true);
          }

          for (const ref of claim.evidence) {
            const where = `${id} ${ref.sourceId} ${ref.pinpoint}`;
            const q = normalizeText(ref.quote);
            // One footnote may back a claim only if its quote proves part of that claim.
            const proves = claim.mustQuote.some((g) =>
              g.some((alt) => q.includes(normalizeText(alt))),
            );
            expect(proves, `${where}: quote proves nothing this claim states`).toBe(true);
            expect(
              refProblems(ref),
              `${where} (run bun tools/evidence/capture.ts ${doc.country})`,
            ).toEqual([]);
          }
        });
      }
    });
  }
});
