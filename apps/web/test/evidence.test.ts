/**
 * Build-breaking checks for the evidence standard in AGENTS.md. Never weaken or skip these to
 * make a build pass: fix the data or the evidence instead.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { pdfQuoteRects, pdfText } from "../../../tools/evidence/pdf-text.js";
import { claimMarkProblems, expectedFootnotes } from "../scripts/check-claim-marks.js";
import {
  archivedText,
  archivePath,
  type CalculationEvidence,
  CalculationEvidenceSchema,
  type CapturesManifest,
  CapturesManifestSchema,
  type Claim,
  type CountryEvidence,
  CountryEvidenceSchema,
  claimRefs,
  derivedDisplay,
  ENUM_COLUMNS,
  type EvidenceDoc,
  type EvidenceRef,
  type EvidenceSource,
  EvidenceSourceSchema,
  evidenceKey,
  type GoodsRateEvidence,
  GoodsRateEvidenceSchema,
  GuideBlockSchema,
  type GuideEvidence,
  GuideEvidenceSchema,
  guideClaimOrder,
  guideOpenQuestions,
  headingCfrCitations,
  htmlHeadings,
  htmlToVisibleText,
  normalizeText,
  pinpointSpans,
  quoteInPinpoint,
  requiredTariffPaths,
  resolvePath,
  STATUS_COLUMNS,
  servedEvidence,
  snapshotPath,
  sourceIndex,
  statusProblems,
  type TariffEvidence,
  TariffEvidenceSchema,
  viewerPath,
} from "../src/reference/evidence.js";
import {
  CALCULATION_EVIDENCE,
  COUNTRY_EVIDENCE,
  claimsForOutput,
  countryPageUrl,
  GUIDE_EVIDENCE,
  guideClaimLinks,
  linkOutputToClaims,
  TARIFF_EVIDENCE,
} from "../src/reference/evidence-pack.js";
import { GOODS_RATE_EVIDENCE } from "../src/reference/goods-rates.js";
import { isOfficialGovUrl } from "../src/reference/schemas.js";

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
const tariffs = {
  EU: readJson("rules/tariffs/eu.json"),
  GB: readJson("rules/tariffs/gb.json"),
  US: readJson("rules/tariffs/us.json"),
};
const ch99 = readJson("rules/overlays/us-ch99.json");
/** Calculation rule data (rules/calculation): the parameters that calculation evidence binds. */
interface CalculationFile {
  jurisdiction: string;
  rules: { id: string; type: string; claimPaths?: string[] }[];
}

const jsonFiles = (rel: string) =>
  readdirSync(resolve(ROOT, rel))
    .filter((f) => f.endsWith(".json"))
    .map((f) => readJson(`${rel}/${f}`));
const calculationFiles = jsonFiles("rules/calculation") as CalculationFile[];
const countries: CountryEvidence[] = jsonFiles("rules/evidence/claims").map((j) =>
  CountryEvidenceSchema.parse(j),
);
/** Goods-rate pages (rules/goods-rates): the same evidence standard, over the engine's rules. */
const goodsDocs: GoodsRateEvidence[] = jsonFiles("rules/goods-rates").map((j) =>
  GoodsRateEvidenceSchema.parse(j),
);
const tariffDocs: TariffEvidence[] = jsonFiles("rules/evidence/tariffs").map((j) =>
  TariffEvidenceSchema.parse(j),
);
const allDocs: CountryEvidence[] = [...countries, ...goodsDocs];
const isGoodsDoc = (doc: CountryEvidence): doc is GoodsRateEvidence => "rules" in doc;
const guides: GuideEvidence[] = jsonFiles("rules/evidence/guides").map((j) =>
  GuideEvidenceSchema.parse(j),
);
/** Calculation rules whose parameters no page states (rules/evidence/calculation). */
const calculationDocs: CalculationEvidence[] = jsonFiles("rules/evidence/calculation").map((j) =>
  CalculationEvidenceSchema.parse(j),
);
const allPages: EvidenceDoc[] = [...allDocs, ...tariffDocs, ...guides, ...calculationDocs];
const fdaEyewear = readJson("rules/overlays/fda-eyewear.json");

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
const PDF_TEXT = new Map<string, string>();
for (const [id, snap] of Object.entries(captures.snapshots)) {
  if (sources[id]?.format !== "pdf" || !existsSync(resolve(ROOT, snap.path))) continue;
  const bytes = gunzipSync(readRepoFile(snap.path));
  PDF_TEXT.set(createHash("sha256").update(bytes).digest("hex"), await pdfText(bytes));
}

function readSnapshot(
  sourceId: string,
  { manifest, srcs, readFile }: Archive = archive,
): { text: string; html?: string } | { problems: string[] } {
  const snap = manifest.snapshots[sourceId];
  if (!snap) return { problems: [`${sourceId}: no archived snapshot`] };
  const source = srcs[sourceId];
  const problems: string[] = [];
  const named = snapshotPath({ id: sourceId, format: source?.format ?? "html" }, snap.sha256);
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
  if (source?.format === "pdf") {
    const text = PDF_TEXT.get(sha);
    return text === undefined ? { problems: [`${sourceId}: PDF text not extracted`] } : { text };
  }
  if (source?.format === "json") {
    return { text: archivedText("json", bytes.toString("utf8")) };
  }
  const html = bytes.toString("utf8");
  return { text: htmlToVisibleText(html), html };
}

const snapshotCache = new Map<string, { text: string; html?: string }>();
function archived(sourceId: string): { text: string; html?: string } {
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
  else if (
    quoteInPinpoint(read.text, ref.pinpoint, ref.quote, read.html, source.jurisdiction) !== true
  ) {
    problems.push(
      `${where}: quote not inside the section its pinpoint names (or pinpoint form not supported)`,
    );
  }
  problems.push(...servingProblems(ref, a));
  if (source.screenshot) problems.push(...screenshotProblems(ref, a));
  return problems;
}

const servedCache = new WeakMap<Archive, ReturnType<typeof servedEvidence>>();
/** What the site serves for an archive, over every evidenced page (computed once per archive). */
function servedFor(a: Archive) {
  let served = servedCache.get(a);
  if (!served) {
    served = servedEvidence(allPages, a.srcs, a.manifest);
    servedCache.set(a, served);
  }
  return served;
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
  const served = servedFor(a)[ref.sourceId];
  const snap = a.manifest.snapshots[ref.sourceId];
  if (!served || !snap) return [...problems, `${where}: source not served`];
  const index = sourceIndex(served);
  const entry = index.refs[key];
  if (!entry || entry.quote !== ref.quote || entry.pinpoint !== ref.pinpoint) {
    problems.push(`${where}: quote not in the served source index`);
  }
  if (
    index.snapshot.href !== archivePath(snap.sha256, served.source.format) ||
    index.snapshot.sha256 !== snap.sha256
  ) {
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

/**
 * "4.9" also as "4,9" or "4.90"; whole-number match only (no 150 inside 1500). A whole number of
 * four or more digits may also be written with comma thousands separators ("3,300" for 3300).
 */
function numberAppearsIn(n: number, haystack: string): boolean {
  const grouped =
    Number.isInteger(n) && Math.abs(n) >= 1000
      ? [`(?<![\\d.,])${n.toLocaleString("en-US")}(?![\\d]|[.,]\\d)`]
      : [];
  return (
    [num(String(n)), ...grouped].some((re) => new RegExp(re).test(haystack)) ||
    (n === 0 && /\bFree\b|\bzero per cent\b/.test(haystack))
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
const HEBREW_MONTHS = [
  "ינואר",
  "פברואר",
  "מרץ|מרס",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
];

const ROMANIAN_MONTHS = [
  "ianuarie",
  "februarie",
  "martie",
  "aprilie",
  "mai",
  "iunie",
  "iulie",
  "august",
  "septembrie",
  "octombrie",
  "noiembrie",
  "decembrie",
];

const SWEDISH_MONTHS = [
  "januari",
  "februari",
  "mars",
  "april",
  "maj",
  "juni",
  "juli",
  "augusti",
  "september",
  "oktober",
  "november",
  "december",
];

/** Finnish months in the partitive, as statutes print dates ("1 päivänä syyskuuta 2024"). */
const FINNISH_MONTHS = [
  "tammikuuta",
  "helmikuuta",
  "maaliskuuta",
  "huhtikuuta",
  "toukokuuta",
  "kesäkuuta",
  "heinäkuuta",
  "elokuuta",
  "syyskuuta",
  "lokakuuta",
  "marraskuuta",
  "joulukuuta",
];

/** Month abbreviations as the Federal Register and eCFR source notes print them. */
const MONTH_ABBREVIATIONS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "June?",
  "July?",
  "Aug",
  "Sept?",
  "Oct",
  "Nov",
  "Dec",
];
const MONTH_ALT = MONTHS.join("|");
const GERMAN_ALT = GERMAN_MONTHS.join("|");
const germanMonth = (name: string) => GERMAN_MONTHS.findIndex((g) => g.split("|").includes(name));

/** Dates as a display may show them; each yields year (or null), month index and day (or null). */
const DATE_PATTERNS: {
  re: RegExp;
  parts: (g: string[]) => { y: string | null; m: number; d: string | null };
}[] = [
  {
    re: new RegExp(`\\b(\\d{1,2}) (${MONTH_ALT}),? (\\d{4})\\b`, "g"),
    parts: ([d, month, y]) => ({ y: y ?? null, m: MONTHS.indexOf(month ?? ""), d: d ?? null }),
  },
  {
    re: new RegExp(`\\b(${MONTH_ALT}) (\\d{1,2}),? (\\d{4})\\b`, "g"),
    parts: ([month, d, y]) => ({ y: y ?? null, m: MONTHS.indexOf(month ?? ""), d: d ?? null }),
  },
  {
    re: new RegExp(`(?<!\\d)(\\d{1,2})\\. (${GERMAN_ALT}) (\\d{4})\\b`, "g"),
    parts: ([d, month, y]) => ({ y: y ?? null, m: germanMonth(month ?? ""), d: d ?? null }),
  },
  {
    re: /\b(\d{4})-(\d{2})-(\d{2})\b/g,
    parts: ([y, mm, dd]) => ({ y: y ?? null, m: Number(mm) - 1, d: String(Number(dd)) }),
  },
  {
    re: /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g,
    parts: ([mm, dd, y]) => ({ y: y ?? null, m: Number(mm) - 1, d: String(Number(dd)) }),
  },
  {
    re: /(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g,
    parts: ([dd, mm, y]) => ({ y: y ?? null, m: Number(mm) - 1, d: String(Number(dd)) }),
  },
  {
    re: new RegExp(`\\b(${MONTH_ALT}) (\\d{1,2})\\b(?!,? \\d)`, "g"),
    parts: ([month, d]) => ({ y: null, m: MONTHS.indexOf(month ?? ""), d: d ?? null }),
  },
  {
    re: new RegExp(`\\b(\\d{1,2}) (${MONTH_ALT})\\b(?!,? \\d)`, "g"),
    parts: ([d, month]) => ({ y: null, m: MONTHS.indexOf(month ?? ""), d: d ?? null }),
  },
  {
    re: new RegExp(`\\b(${MONTH_ALT}) (\\d{4})\\b`, "g"),
    parts: ([month, y]) => ({ y: y ?? null, m: MONTHS.indexOf(month ?? ""), d: null }),
  },
];

/** Regexes that match one calendar date in any form a source prints it. */
function dateForms(y: string | null, m: number, d: string | null): string[] {
  const name = MONTHS[m] ?? "\u0000";
  const abbr = `${MONTH_ABBREVIATIONS[m] ?? "\u0000"}\\.?`;
  const german = `(?:${GERMAN_MONTHS[m] ?? "\u0000"})`;
  const hebrew = `ב?(?:${HEBREW_MONTHS[m] ?? "\u0000"})`;
  const romanian = `(?:${ROMANIAN_MONTHS[m] ?? "\u0000"})`;
  const swedish = `(?:${SWEDISH_MONTHS[m] ?? "\u0000"})`;
  const month = `(?:${name}|${abbr}|${german}|${hebrew}|${romanian}|${swedish})`;
  const mo = `0?${m + 1}`;
  const mm = String(m + 1).padStart(2, "0");
  if (d === null) {
    // A month and year: that month in that year, with or without a day.
    return [`${month} (?:\\d{1,2},? )?${y}\\b`, `(?<!\\d)\\d{1,2}\\.? ${month} ${y}\\b`];
  }
  const dd = d.padStart(2, "0");
  if (y === null) {
    return [`(?<!\\d)0?${d}\\.? ${month}\\b`, `\\b${month} 0?${d}(?!\\d)`];
  }
  return [
    `(?<!\\d)0?${d}\\.? ${month},? ${y}\\b`,
    `(?<!\\d)0?${d} päivänä ${FINNISH_MONTHS[m] ?? "\u0000"} ${y}\\b`,
    `\\b${month} 0?${d},? ${y}\\b`,
    `(?<![\\d.])${dd}\\.${mm}\\.${y}\\b`,
    `(?<![\\d.])0?${d}\\.${mo}\\.${y}\\b`,
    `(?<!\\d)${y}-${mm}-${dd}(?!\\d)`,
    `(?<!\\d)${dd}-${mm}-${y}\\b`,
    `(?<![\\d/])${mo}/0?${d}/${y}\\b`,
  ];
}

/** "per cent" in the languages of the cited statutes (the number must precede it). */
const PERCENT_WORDS = [
  "per cent",
  "percent",
  "Prozent",
  "por ciento",
  "per cento",
  "por cento",
  "pour cent",
  // Belgian statutes abbreviate "pour cent": "21 p.c.".
  "p\\.c\\.",
  "procent",
  "procentů",
  "prosenttia",
  "protsenti",
  "percentų",
  "százalék",
  "odstotk",
  "posto",
  "prosenttia",
  "prosentin",
  // Danish and Norwegian statutes abbreviate: "25 pct.", "25 pst."
  "pct\\.",
  "pst\\.",
  "prosent",
].join("|");

/**
 * "4.9" as a regex that also matches "4,9" and "4.90" (tariffs print "2.90 %"), "2" also "2.00";
 * never part of a longer number.
 */
const num = (token: string) => {
  const zeros = /[.,]/.test(token) ? "0*" : "(?:[.,]0+)?";
  return `(?<![\\d.,])${token.replace(/[.,]/g, "[.,]")}${zeros}(?![\\d]|[.,]\\d)`;
};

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
 * - amounts: "€22" needs "EUR 22", "€22", "22 EUR", "22 Euro", "22 euro", "22 eurų" (Lithuanian)
 *   or "22 eurot" (Estonian) ("Article 22" does not count);
 *   "USD 75" needs "USD 75", "$75", "75$" or "75 דולר"; any other ISO currency code (and NIS)
 *   needs that code next to the number ("NIS 75" is not proven by "75$")
 * - percentages: "4.9%" needs "4.9%", "4,9 %", "4.9 per cent" or "4,9 Prozent"
 * - dates, in any form ("1 July 2026", "July 1, 2026", "2026-07-01", "07/01/2026", "1. Juli 2026",
 *   and without a year, "July 1"): the same day in any form ("July 1, 2026", "Jul. 1, 2026",
 *   "01.07.2026", "1. Juli 2026", "1 iulie 2026", "01-07-2026", Hebrew month, ...); a month and
 *   year ("July 2026") needs that month and year (dateForms)
 * Any other number (an article, annex or CN code) must appear in the quotes as a whole number.
 */
function unquotedNumbers(shown: string, quotes: string): string[] {
  const missing: string[] = [];
  const check = (whole: string, forms: string[]) => {
    if (!forms.some((f) => new RegExp(f).test(quotes))) missing.push(whole);
    return " ";
  };
  let rest = shown;
  for (const { re, parts } of DATE_PATTERNS) {
    rest = rest.replace(re, (whole, ...groups: string[]) => {
      const { y, m, d } = parts(groups);
      return check(whole, dateForms(y, m, d));
    });
  }
  const amount = /(?:€|EUR) ?(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?) ?(?:€|EUR\b|[Ee]uros?\b)/g;
  rest = rest.replace(amount, (whole, a?: string, b?: string) => {
    const n = num(a ?? b ?? "");
    return check(whole, [`(?:€|EUR) ?${n}`, `${n} ?(?:€|EUR\\b|[Ee]uro[st]?\\b|eurų)`]);
  });
  const usd =
    /(?:USD|\$) ?(\d{1,3}(?:,\d{3}){2,}|\d+(?:[.,]\d+)?)|(\d{1,3}(?:,\d{3}){2,}|\d+(?:[.,]\d+)?) ?(?:USD\b|\$)/g;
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
    check(whole, [
      `${num(n)} ?%`,
      `${num(n)} (?:${PERCENT_WORDS})`,
      // The HTS prints a zero rate as "Free"; Irish statutes write it as "zero per cent".
      ...(Number(n.replace(",", ".")) === 0 ? ['"general" : "Free"', "\\bzero per cent\\b"] : []),
    ]),
  );
  // HTS numbers ("9903.05.74", "9004.90.00.90"): whole, never part of a longer number.
  rest = rest.replace(/\b\d{4}\.\d{2}(?:\.\d{2}){1,2}\b/g, (whole) =>
    check(whole, [`(?<![\\d.])${whole.replace(/\./g, "\\.")}(?![\\d]|\\.\\d)`]),
  );
  // "1,000,000" is one number, not "1,000" and "000".
  for (const token of rest.match(/\d{1,3}(?:,\d{3}){2,}|\d+(?:[.,]\d+)?/g) ?? []) {
    check(token, [num(token)]);
  }
  return missing;
}

/**
 * Displayed values that do not follow their data or quotes: enum, category and status cells,
 * and "per <unit>" phrases no quote states.
 */
function displayProblems(
  doc: Pick<CountryEvidence, "tables" | "claims">,
  resolve: (path: string) => unknown,
): string[] {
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

/**
 * The source's version in force is proven: its versionQuote is in the archive, its versionInUrl is
 * in the URL the archive was fetched from, and the source named by versionProvenBy was archived
 * the same day with the quote naming the version.
 */
function versionProblems(
  id: string,
  source = sources[id] as EvidenceSource,
  manifest: CapturesManifest = captures,
): string[] {
  const snap = manifest.snapshots[id];
  if (!snap) return [`${id}: no snapshot`];
  const problems: string[] = [];
  if (source.versionQuote && !visibleSnapshot(id).includes(normalizeText(source.versionQuote))) {
    problems.push(`${id}: versionQuote not in archived page`);
  }
  if (source.versionInUrl && !snap.finalUrl.includes(source.versionInUrl)) {
    problems.push(`${id}: versionInUrl "${source.versionInUrl}" not in the archived URL`);
  }
  const by = source.versionProvenBy;
  if (by) {
    const other = manifest.snapshots[by.sourceId];
    if (other?.fetchedAt !== snap.fetchedAt) {
      problems.push(`${id}: ${by.sourceId} was not archived the same day`);
    }
    if (!visibleSnapshot(by.sourceId).includes(normalizeText(by.quote))) {
      problems.push(`${id}: version quote not in ${by.sourceId}`);
    }
  }
  // A TARIC frame names its goods code only in its URL.
  if (source.frameUrl) {
    const code = new URL(source.captureUrl).searchParams.get("Taric");
    if (code && new URL(snap.finalUrl).searchParams.get("Taric") !== code) {
      problems.push(`${id}: archived frame is not for goods code ${code}`);
    }
  }
  return problems;
}

/**
 * Each absence: the archived text from `from` to the next `to` contains none of `values`, and the
 * claim quotes `from`, so the list searched is cited and captured.
 */
function absenceProblems(id: string, claim: Claim): string[] {
  const problems: string[] = [];
  for (const a of claim.absences) {
    const text = visibleSnapshot(a.sourceId);
    const start = text.indexOf(normalizeText(a.from));
    const end = start < 0 ? -1 : text.indexOf(normalizeText(a.to), start + 1);
    if (start < 0 || end < 0) {
      problems.push(`${id}: absence section ${a.pinpoint} not found`);
      continue;
    }
    const section = text.slice(start, end);
    for (const v of a.values) {
      if (section.includes(v)) problems.push(`${id}: "${v}" is listed in ${a.pinpoint}`);
    }
    const quoted = claim.evidence.some(
      (e) => e.sourceId === a.sourceId && normalizeText(e.quote).includes(normalizeText(a.from)),
    );
    if (!quoted) problems.push(`${id}: the start of ${a.pinpoint} is quoted in no evidence`);
  }
  return problems;
}

/** Every data value a claim binds is the value in the rule data, and numbers are shown and quoted. */
function expectBindsHold(id: string, claim: Claim, resolve: (path: string) => unknown) {
  for (const b of claim.binds) {
    expect(resolve(b.path), `${id}: data at ${b.path}`).toStrictEqual(b.equals);
    if (typeof b.equals === "number") {
      const n = b.path.endsWith(".amount") ? b.equals / 100 : b.equals;
      expect(numberAppearsIn(n, claim.display), `${id}: ${n} not in display`).toBe(true);
      if (claim.kind === "fact") {
        const inQuote = claim.mustQuote.flat().some((alt) => numberAppearsIn(n, alt));
        expect(inQuote, `${id}: ${n} not required in any quote`).toBe(true);
      }
    }
  }
}

/**
 * A fact claim is proven: every number it shows is in a quote, every mustQuote group is quoted,
 * and each quote proves part of it and passes refProblems() (verbatim in the archived source, in
 * the section its pinpoint names, served to the viewer). `page` names the capture command's argument.
 */
function expectProven(id: string, claim: Claim, page: string) {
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
  expect(absenceProblems(id, claim)).toEqual([]);

  for (const ref of claim.evidence) {
    const where = `${id} ${ref.sourceId} ${ref.pinpoint}`;
    const q = normalizeText(ref.quote);
    // One footnote may back a claim only if its quote proves part of that claim.
    const proves = claim.mustQuote.some((g) => g.some((alt) => q.includes(normalizeText(alt))));
    expect(proves, `${where}: quote proves nothing this claim states`).toBe(true);
    expect(refProblems(ref), `${where} (run bun tools/evidence/capture.ts ${page})`).toEqual([]);
  }
}

/** Everything a claim needs to be published, against its data `context`. */
function proveClaim(id: string, claim: Claim, context: unknown, captureHint: string) {
  expectBindsHold(id, claim, (p) => resolvePath(context, p));
  expectProven(id, claim, captureHint);
}

describe("claim-level evidence (AGENTS.md citation standard)", () => {
  it("has at least one fully evidenced country", () => {
    expect(countries.map((c) => c.country)).toEqual(expect.arrayContaining(["AT", "IL"]));
  });

  it("loads every evidenced country", () => {
    expect(Object.keys(COUNTRY_EVIDENCE).sort()).toEqual(countries.map((c) => c.country).sort());
  });

  it("loads every goods-rate file", () => {
    expect(Object.keys(GOODS_RATE_EVIDENCE).sort()).toEqual(goodsDocs.map((c) => c.country).sort());
  });

  it("loads every evidenced guide, and links only to claims that exist", () => {
    expect(guides.map((g) => g.slug)).toContain("us-fda-eyewear");
    expect(Object.keys(GUIDE_EVIDENCE).sort()).toEqual(guides.map((g) => g.slug).sort());
    expect(() => guideClaimLinks("us-fda-eyewear", ["no.such.claim"])).toThrow();
  });

  it("catches a displayed value that no quote states with its unit", () => {
    expect(unquotedNumbers("up to €22", "not exceeding EUR 22")).toEqual([]);
    expect(unquotedNumbers("up to €22", "deren Gesamtwert 22 Euro nicht übersteigt")).toEqual([]);
    expect(unquotedNumbers("up to €25", "not exceeding EUR 22")).toEqual(["€25"]);
    expect(unquotedNumbers("up to €22", "see Article 22 and 22%")).toEqual(["€22"]);
    expect(unquotedNumbers("4.9%", "ermäßigt sich auf 4,9%")).toEqual([]);
    expect(unquotedNumbers("20%", "Article 20 of the Regulation")).toEqual(["20%"]);
    expect(unquotedNumbers("10%", "se aplicará el tipo del 10 por ciento")).toEqual([]);
    expect(unquotedNumbers("10%", "artículo 10 de esta Ley")).toEqual(["10%"]);
    expect(unquotedNumbers("25.5%", "vero on 25,5 prosenttia veron perusteesta")).toEqual([]);
    expect(unquotedNumbers("9%", "Käibemaksumäär on 9 protsenti")).toEqual([]);
    expect(unquotedNumbers("9%", "§ 9 lõige 2")).toEqual(["9%"]);
    expect(unquotedNumbers("EUR 150", "tegelik väärtus ei ületa 150 eurot")).toEqual([]);
    expect(unquotedNumbers("EUR 150", "150 eurotunnel")).toEqual(["EUR 150"]);
    expect(unquotedNumbers("from 1 July 2026", "treten mit 1. Juli 2026 in Kraft")).toEqual([]);
    expect(unquotedNumbers("from 1 July 2026", "Inkrafttretensdatum 01.07.2026")).toEqual([]);
    expect(unquotedNumbers("from 1 July 2027", "treten mit 1. Juli 2026 in Kraft")).toEqual([
      "1 July 2027",
    ]);
    expect(unquotedNumbers("until 31 December 2029", "până la data de 31 decembrie 2029")).toEqual(
      [],
    );
    expect(unquotedNumbers("from 1 August 2025", "(la 01-08-2025, Alineatul (1)")).toEqual([]);
    expect(unquotedNumbers("from 1 August 2025", "(la 01-09-2025, Alineatul (1)")).toEqual([
      "1 August 2025",
    ]);
    expect(unquotedNumbers("21%", "iar nivelul acesteia este 19%.")).toEqual(["21%"]);
    expect(unquotedNumbers("0%", "zero per cent of the amount")).toEqual([]);
    expect(unquotedNumbers("0%", "13.5 per cent of the amount")).toEqual(["0%"]);
    expect(unquotedNumbers("10%", "zero per cent of the amount")).toEqual(["10%"]);
    expect(unquotedNumbers("up to €150", "valoare intrinsecă de maximum 150 euro")).toEqual([]);
    expect(unquotedNumbers("up to €150", "vertė neviršija 150 eurų")).toEqual([]);
    expect(unquotedNumbers("up to €45", "vertė neviršija 150 eurų")).toEqual(["€45"]);
    expect(unquotedNumbers("up to €150", "šio Įstatymo 150 straipsnio")).toEqual(["€150"]);
    expect(unquotedNumbers("21%", "Standartinis PVM tarifas – 21 procento PVM tarifas.")).toEqual(
      [],
    );
    expect(unquotedNumbers("9%", "Lengvatinis 5 procentų PVM tarifas taikomas:")).toEqual(["9%"]);
    expect(unquotedNumbers("CN 0808", "Positionen 0808 und 0809")).toEqual([]);
    expect(unquotedNumbers("€150", "EUR 1500")).toEqual(["€150"]);
    expect(unquotedNumbers("up to USD 75", "שערכם הכולל עד 75$ - פטור")).toEqual([]);
    expect(unquotedNumbers("up to USD 500", 'אינו עולה על 500 דולר ארה"ב')).toEqual([]);
    expect(unquotedNumbers("up to USD 150", "בהפרש של עד 150 שעות")).toEqual(["USD 150"]);
    expect(unquotedNumbers("up to USD 75", "אינו עולה על 750 דולר")).toEqual(["USD 75"]);
    expect(unquotedNumbers("above NIS 75", "שערכם הכולל עד 75$ - פטור")).toEqual(["NIS 75"]);
    expect(unquotedNumbers("above GBP 135", "not exceeding GBP 135")).toEqual([]);
    expect(unquotedNumbers("above 135 GBP", "not exceeding £135")).toEqual(["135 GBP"]);
    expect(unquotedNumbers("$1,000,000 or less", "$1,000,000 or less in gross receipts")).toEqual(
      [],
    );
    expect(unquotedNumbers("$1,000,000 or less", "$1,500,000 or less")).toEqual(["$1,000,000"]);
  });

  it("requires every displayed date, in any form, to be the same day in a quote", () => {
    const fior = "This interim final rule is effective on January 5, 2027.";
    expect(unquotedNumbers("from January 5, 2027", fior)).toEqual([]);
    expect(unquotedNumbers("from 5 January 2027", fior)).toEqual([]);
    expect(unquotedNumbers("from 2027-01-05", fior)).toEqual([]);
    expect(unquotedNumbers("from 01/05/2027", fior)).toEqual([]);
    // The reviewer's mutations: same day number and year, another month.
    expect(unquotedNumbers("from February 5, 2027", fior)).toEqual(["February 5, 2027"]);
    expect(
      unquotedNumbers("from July 20, 2027", "compliance date ... is January 20, 2027."),
    ).toEqual(["July 20, 2027"]);
    expect(unquotedNumbers("from December 2, 2026", "effective February 2, 2026.")).toEqual([
      "December 2, 2026",
    ]);
    // Source-note abbreviations and German forms.
    expect(unquotedNumbers("on 29 November 2016", "[ 81 FR 85870 , Nov. 29, 2016]")).toEqual([]);
    expect(unquotedNumbers("on 1 July 2026", "mit 1. Juli 2026")).toEqual([]);
    // Dates without a year, and a month and year.
    const renewal = "between October 1 and December 31 of each year";
    expect(unquotedNumbers("between October 1 and December 31", renewal)).toEqual([]);
    expect(unquotedNumbers("between October 1 and December 30", renewal)).toEqual(["December 30"]);
    expect(unquotedNumbers("in February 2026", "on February 2, 2026")).toEqual([]);
    expect(unquotedNumbers("in March 2026", "on February 2, 2026")).toEqual(["March 2026"]);
    // Swapped endpoints of a fiscal year.
    const fy = "FY 2027 (October 1, 2026, through September 30, 2027)";
    expect(unquotedNumbers("(October 1, 2026, through September 30, 2027)", fy)).toEqual([]);
    expect(unquotedNumbers("(September 30, 2026, through October 1, 2027)", fy)).toEqual([
      "September 30, 2026",
      "October 1, 2027",
    ]);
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

  it("locates national pinpoints only in the section they name", () => {
    const at = (id: string, pinpoint: string, quote: string, jurisdiction: string) =>
      quoteInPinpoint(visibleSnapshot(id), pinpoint, quote, undefined, jurisdiction);
    const deficiency = "estén diseñados para aliviar o tratar deficiencias";
    expect(at("es-liva", "art 91.Uno.1.6º c)", deficiency, "ES")).toBe(true);
    expect(at("es-liva", "art 91.Dos.1", deficiency, "ES")).toBe(false);
    expect(at("es-liva", "anexo, apartado octavo", "Las gafas, monturas", "ES")).toBe(true);
    expect(at("es-liva", "anexo, apartado séptimo", "Las gafas, monturas", "ES")).toBe(false);
    const lenses = "lentes para correção de vista";
    expect(at("pt-civa-listas", "Lista I, verba 2.6", lenses, "PT")).toBe(true);
    expect(at("pt-civa-listas", "Lista I, verba 2.7", lenses, "PT")).toBe(false);
    expect(at("pt-civa-18", "art 18.º(2)", "a taxa de 6%", "PT")).toBe(false);
    const standardOnSa = "regime de declaração e pagamento do IVA referido nos n.os 10 e 11";
    expect(at("pt-civa-18", "art 18.º(8)", standardOnSa, "PT")).toBe(true);
    expect(at("pt-civa-18", "art 18.º(7)", standardOnSa, "PT")).toBe(false);
    expect(at("pt-civa-28", "art 28.º(10)", "não superior a 150 €", "PT")).toBe(true);
    expect(at("pt-civa-28", "art 28.º(11)", "não superior a 150 €", "PT")).toBe(false);
    const listHead = "LISTA I BENS E SERVIÇOS SUJEITOS A TAXA REDUZIDA";
    expect(at("pt-civa-listas", "Lista I", listHead, "PT")).toBe(true);
    expect(at("pt-civa-listas", "Lista II", listHead, "PT")).toBe(false);
    // The joint order reproduced after the Lists is not part of List I.
    expect(at("pt-civa-listas", "Lista I", "Ábacos para cegos", "PT")).toBe(false);
    const order = "é aprovada a seguinte lista de bens";
    expect(at("pt-civa-listas", "despacho conjunto 26026/2006, n.º 1", order, "PT")).toBe(true);
    expect(at("pt-civa-listas", "despacho conjunto 26026/2006, n.º 2", order, "PT")).toBe(false);
    expect(at("pt-civa-listas", "despacho conjunto 26026/2007, n.º 1", order, "PT")).toBe(false);
    const generalOnSa = "será de aplicación el tipo impositivo general";
    expect(at("es-liva", "art 167 bis.Tres", generalOnSa, "ES")).toBe(true);
    expect(at("es-liva", "art 167 bis.Dos", generalOnSa, "ES")).toBe(false);
    expect(at("es-liva", "art 167.Tres", generalOnSa, "ES")).toBe(false);
    // Netherlands: Wettenbank articles, leden, lettered items and Table items.
    const nine = "9 percent voor de invoer van goederen";
    expect(at("nl-wob", "art 20(2)(a)", nine, "NL")).toBe(true);
    expect(at("nl-wob", "art 20(2)(b)", nine, "NL")).toBe(false);
    expect(at("nl-wob", "art 20(1)", nine, "NL")).toBe(false);
    expect(at("nl-wob", "art 9(2)(a)", nine, "NL")).toBe(false);
    expect(at("nl-wob", "art 20(1)", "De belasting bedraagt 21 percent.", "NL")).toBe(true);
    expect(at("nl-wob", "art 1, onderdeel d", "d. invoer van goederen.", "NL")).toBe(true);
    expect(at("nl-wob", "art 1, onderdeel c", "d. invoer van goederen.", "NL")).toBe(false);
    const blind = "exclusieve en persoonlijke gebruik door blinden en slechtzienden";
    expect(at("nl-wob", "tabel I, onderdeel a, post 31", blind, "NL")).toBe(true);
    expect(at("nl-wob", "tabel I, onderdeel a, post 35", blind, "NL")).toBe(false);
    expect(at("nl-wob", "tabel I, onderdeel b, post 31", blind, "NL")).toBe(false);
    const tableHead = "Tabel I. behorende bij de Wet op de omzetbelasting 1968";
    expect(at("nl-wob", "tabel I", tableHead, "NL")).toBe(true);
    expect(at("nl-wob", "tabel II", tableHead, "NL")).toBe(false);
    const fitted = "voorgeschreven en individueel worden aangemeten";
    expect(at("nl-ubob", "art 34, onderdeel f", fitted, "NL")).toBe(true);
    expect(at("nl-ubob", "art 34, onderdeel e", fitted, "NL")).toBe(false);
    expect(at("nl-ubob", "art 35", fitted, "NL")).toBe(false);
    expect(at("nl-wob", "artikel twintig", nine, "NL")).toBe(null);
    // A provision the page marks as not yet in force is never a candidate.
    const draft =
      "Artikel 8a Toon relaties in LiDO Maak een permanente link Sla het regelingonderdeel op " +
      "Dit onderdeel is (nog) niet in werking getreden; 1 De belasting bedraagt 7 percent. " +
      "Artikel 9 Toon relaties in LiDO Maak een permanente link Sla het regelingonderdeel op " +
      "1 De belasting bedraagt 21 percent.";
    expect(quoteInPinpoint(draft, "art 8a(1)", "7 percent", undefined, "NL")).toBe(false);
    expect(quoteInPinpoint(draft, "art 9(1)", "21 percent", undefined, "NL")).toBe(true);
    const excluded = "corrective spectacles and contact lenses";
    expect(at("ie-vatca", "sch 2 para 11(3)", excluded, "IE")).toBe(true);
    expect(at("ie-vatca", "sch 2 para 11(4)", excluded, "IE")).toBe(false);
    expect(at("ie-vatca", "s 46(1)", "23 per cent", "IE")).toBe(true);
    expect(at("ie-vatca", "s 46(2)", "23 per cent", "IE")).toBe(false);
    expect(at("ie-rev-sunglasses", 'entry "OPTICAL GOODS"', "Standard rate", "IE")).toBe(false);
    // Sections with a letter, and Schedule paragraphs whose heading has no full stop before it.
    const special = "the value-added tax rate specified in section 46(1)(a)";
    expect(at("ie-vatca", "s 91H(5)", special, "IE")).toBe(true);
    expect(at("ie-vatca", "s 91H(4)", special, "IE")).toBe(false);
    expect(at("ie-vatca", "s 91I(5)", special, "IE")).toBe(false);
    expect(at("ie-vatca", "sch 3 para 17(2)", "The supply of electricity", "IE")).toBe(true);
    expect(at("ie-vatca", "sch 3 para 17(3)", "The supply of electricity", "IE")).toBe(false);
    expect(at("ie-vatca", "sch 3 para 17(1)", "The supply of electricity", "IE")).toBe(false);
    const supplements = "The supply of food supplements";
    expect(at("ie-vatca", "sch 3 para 3A", supplements, "IE")).toBe(true);
    expect(at("ie-vatca", "sch 3 para 3", supplements, "IE")).toBe(false);
    expect(at("ie-vatca", "sch 2 para 3A", supplements, "IE")).toBe(false);
    // "Act 1955. (3)" inside paragraph 12 does not end it.
    const sowing = "of a kind used for sowing in order to produce food";
    expect(at("ie-vatca", "sch 2 para 12(4)", sowing, "IE")).toBe(true);
    expect(at("ie-vatca", "sch 2 para 12(3)", sowing, "IE")).toBe(false);
    const ioss =
      "The importation of goods where the value-added tax is declared under the special scheme";
    expect(at("ie-vatca", "sch 2 para 2(3)", ioss, "IE")).toBe(true);
    expect(at("ie-vatca", "sch 2 para 3(3)", ioss, "IE")).toBe(false);
    expect(at("ie-vatca", "sch 3 para 2(3)", ioss, "IE")).toBe(false);
    // Statutory instruments: a regulation, not the signature that names it.
    const lvcr = "not exceeding a total value of €22";
    expect(at("ie-si-2012-267", "reg 7", lvcr, "IE")).toBe(true);
    expect(at("ie-si-2012-267", "reg 8", lvcr, "IE")).toBe(false);
    const deletion = "are amended by the deletion of Regulation 7.";
    expect(at("ie-si-2021-328", "reg 3", deletion, "IE")).toBe(true);
    expect(at("ie-si-2021-328", "reg 2", deletion, "IE")).toBe(false);
    const note4 = "dentures, spectacles and contact lenses";
    expect(at("gb-vata-sch8", "sch 8 group 12 note (4)", note4, "GB")).toBe(true);
    expect(at("gb-vata-sch8", "sch 8 group 12 note (5)", note4, "GB")).toBe(false);
    expect(at("gb-hmrc-7017", "para 4.9", "are not relieved from VAT", "GB")).toBe(false);
    // An unknown form in a jurisdiction with national forms fails rather than passes.
    expect(at("gb-vata-s2", "section two", "20 per cent", "GB")).toBe(null);
    const rate = "Die Steuer beträgt für jeden steuerpflichtigen Umsatz 19 Prozent";
    expect(at("de-ustg", "§ 12(1)", rate, "DE")).toBe(true);
    expect(at("de-ustg", "§ 12(2)", rate, "DE")).toBe(false);
    expect(at("de-ustg", "§ 13", rate, "DE")).toBe(false);
    const annex =
      "die Lieferungen, die Einfuhr und der innergemeinschaftliche Erwerb der in Anlage 2";
    expect(at("de-ustg", "§ 12(2) Nr 1", annex, "DE")).toBe(true);
    expect(at("de-ustg", "§ 12(2) Nr 2", annex, "DE")).toBe(false);
    const imports = "die Einfuhr von Gegenständen im Inland";
    expect(at("de-ustg", "§ 1(1) Nr 4", imports, "DE")).toBe(true);
    expect(at("de-ustg", "§ 1(1) Nr 5", imports, "DE")).toBe(false);
    const aids = "Körperersatzstücke, orthopädische Apparate";
    expect(at("de-ustg", "Anlage 2 Nr 52", aids, "DE")).toBe(true);
    expect(at("de-ustg", "Anlage 2 Nr 51", aids, "DE")).toBe(false);
    expect(at("de-ustg", "Anlage 3 Nr 52", aids, "DE")).toBe(false);
    expect(at("de-ustg", "Paragraph zwölf", rate, "DE")).toBe(null);
    const seRate = "Skatt enligt denna lag tas ut med 25 procent av beskattningsunderlaget";
    expect(at("se-ml", "9 kap. 2 §", seRate, "SE")).toBe(true);
    expect(at("se-ml", "9 kap. 3 §", seRate, "SE")).toBe(false);
    expect(at("se-ml", "8 kap. 2 §", seRate, "SE")).toBe(false);
    expect(at("se-ml", "9 kap.", seRate, "SE")).toBe(true);
    expect(at("se-ml", "10 kap.", seRate, "SE")).toBe(false);
    expect(at("se-ml", "3 kap. 1 § 4 p.", "4. import av varor till landet.", "SE")).toBe(true);
    expect(at("se-ml", "3 kap. 1 § 3 p.", "4. import av varor till landet.", "SE")).toBe(false);
    const seGlasses = "leveranser av glasögon eller andra synhjälpmedel";
    expect(at("se-ml", "10 kap. 10 §", seGlasses, "SE")).toBe(true);
    expect(at("se-ml", "10 kap. 9 §", seGlasses, "SE")).toBe(false);
    // "enligt 20 kap. Undantaget" (10 kap. 46 §) is a cross-reference, not chapter 20's heading.
    const seImport = "Från skatteplikt undantas import av varor om motsvarande leverans";
    expect(at("se-ml", "10 kap. 53 §", seImport, "SE")).toBe(true);
    expect(at("se-ml", "20 kap.", seImport, "SE")).toBe(false);
    expect(at("se-ml", "kapitel 9", seRate, "SE")).toBe(null);
    // Finlex pinpoints resolve on the archived HTML (finlexPinpointHtmlSpans).
    const atFi = (pinpoint: string, quote: string) =>
      quoteInPinpoint(visibleSnapshot("fi-avl"), pinpoint, quote, archived("fi-avl").html, "FI");
    const fiRate = "Suoritettava vero on 25,5 prosenttia veron perusteesta";
    expect(atFi("84 §", fiRate)).toBe(true);
    expect(atFi("85 §", fiRate)).toBe(false);
    expect(atFi("8 luku", fiRate)).toBe(true);
    expect(atFi("9 luku", fiRate)).toBe(false);
    const fiImport = "2) Suomessa tapahtuvasta tavaran maahantuonnista;";
    expect(atFi("1 § 2 kohta", fiImport)).toBe(true);
    expect(atFi("1 § 1 kohta", fiImport)).toBe(false);
    expect(atFi("2 §", fiImport)).toBe(false);
    expect(atFi("pykälä 84", fiRate)).toBe(null);
    const eeList = "puudega isiku isiklikuks tarbeks mõeldud meditsiiniseade";
    expect(at("ee-kms", "§ 15(2) p 2", eeList, "EE")).toBe(true);
    expect(at("ee-kms", "§ 15(2) p 5", eeList, "EE")).toBe(false);
    expect(at("ee-kms", "§ 15(1)", eeList, "EE")).toBe(false);
    expect(at("ee-kms", "§ 16", eeList, "EE")).toBe(false);
    const eeSpecial = "kohaldatakse käibemaksumäära 24 protsenti";
    expect(at("ee-kms", "§ 43^2(5)", eeSpecial, "EE")).toBe(true);
    expect(at("ee-kms", "§ 43^2(4)", eeSpecial, "EE")).toBe(false);
    expect(at("ee-kms", "§ 43(5)", eeSpecial, "EE")).toBe(false);
    const eeLenses = "kontaktläätsed nägemise korrigeerimiseks";
    expect(at("ee-som-63", "§ 2(1) p 6", eeLenses, "EE")).toBe(true);
    expect(at("ee-som-63", "§ 2(1) p 7", eeLenses, "EE")).toBe(false);
    expect(at("ee-som-63", "§ 2(2)", eeLenses, "EE")).toBe(false);
    expect(at("ee-kms", "paragrahv 15", eeList, "EE")).toBe(null);
    // Latvia: "42. pants", "42. 1 pants" (art 42^1), parts "(2)", points "1)".
    const devices = "piemēro medicīnisko ierīču";
    expect(at("lv-pvn", "art 42(2)", devices, "LV")).toBe(true);
    expect(at("lv-pvn", "art 42(3)", devices, "LV")).toBe(false);
    expect(at("lv-pvn", "art 42^1", devices, "LV")).toBe(false);
    expect(at("lv-pvn", "art 142(2)", devices, "LV")).toBe(false);
    const lvImport = "šā likuma 42. pantā minēto preču importam";
    expect(at("lv-pvn", "art 42^1", lvImport, "LV")).toBe(true);
    expect(at("lv-pvn", "art 42", lvImport, "LV")).toBe(false);
    expect(at("lv-pvn", "art 140^5(4)", "piemēro nodokļa standartlikmi", "LV")).toBe(true);
    expect(
      at("lv-pvn", "art 140^4(4)", "preču sūtījumam piemēro nodokļa standartlikmi", "LV"),
    ).toBe(false);
    expect(at("lv-pvn", "panta 42", devices, "LV")).toBe(null);
    // Lithuania (goods rates), in the Lithuanian form: "19 str. 4 d. 2 p.", "115^19 str.".
    const disabledAids = "asmenų su negalia techninės pagalbos priemonėms";
    expect(at("lt-pvm-istatymas", "19 str. 4 d. 2 p.", disabledAids, "LT")).toBe(true);
    expect(at("lt-pvm-istatymas", "19 str. 4 d. 1 p.", disabledAids, "LT")).toBe(false);
    expect(at("lt-pvm-istatymas", "19 str. 3 d.", disabledAids, "LT")).toBe(false);
    const specialLt = "taikant specialią importo PVM procedūrą, taikomas standartinis PVM tarifas";
    expect(at("lt-pvm-istatymas", "115^19 str.", specialLt, "LT")).toBe(true);
    // "19 straipsnis" is not the superscript heading "115 19 straipsnis".
    expect(at("lt-pvm-istatymas", "19 str.", specialLt, "LT")).toBe(false);
    expect(at("lt-pvm-istatymas", "115^18 str.", specialLt, "LT")).toBe(false);
    // Switzerland: "Art. 55 134 Steuersätze"; "Absatz 2 Buchstaben" is not paragraph 2.
    const ch = (id: string, pinpoint: string, quote: string) =>
      quoteInPinpoint(visibleSnapshot(id), pinpoint, quote, archived(id).html, "CH");
    expect(ch("ch-mwstg", "Art. 55 Abs. 1", "beträgt 8,1 Prozent")).toBe(true);
    expect(ch("ch-mwstg", "Art. 55 Abs. 2", "beträgt 8,1 Prozent")).toBe(false);
    expect(ch("ch-mwstg", "Art. 25 Abs. 1", "Die Steuer auf der Einfuhr von Gegenständen")).toBe(
      false,
    );
    expect(ch("ch-mwstg", "Art. 55 Abs. 2", "Buchstaben a und a bis beträgt die Steuer 2,6")).toBe(
      true,
    );
    expect(ch("ch-mwstg", "Art. 56 Abs. 2", "Buchstaben a und a bis beträgt die Steuer 2,6")).toBe(
      false,
    );
    expect(ch("ch-mwstg", "Art. 25 Abs. 2 Bst. a", "8. Medikamente,")).toBe(true);
    expect(ch("ch-mwstg", "Art. 25 Abs. 2 Bst. b", "8. Medikamente,")).toBe(false);
    expect(ch("ch-mwstg", "Art. 25 Abs. 3", "8. Medikamente,")).toBe(false);
    // A cross-reference "(Art. 25 Abs. 2 …)" in MWSTV art 49 does not open article 25.
    expect(ch("ch-mwstv", "Art. 49", "Als Medikamente gelten")).toBe(true);
    expect(ch("ch-mwstv", "Art. 25", "Als Medikamente gelten")).toBe(false);
    expect(ch("ch-mwstv", "Artikel 49", "Als Medikamente gelten")).toBe(null);
    const dkRate = "Afgiften udgør 25 pct. af afgiftsgrundlaget.";
    expect(at("dk-momsloven", "§ 33", dkRate, "DK")).toBe(true);
    expect(at("dk-momsloven", "§ 34", dkRate, "DK")).toBe(false);
    const dkImport =
      "Der betales afgift af varer, der indføres her til landet fra steder uden for EU.";
    expect(at("dk-momsloven", "§ 12, stk. 1", dkImport, "DK")).toBe(true);
    expect(at("dk-momsloven", "§ 12, stk. 2", dkImport, "DK")).toBe(false);
    const dkHealth = "anden egentlig sundhedspleje";
    expect(at("dk-momsloven", "§ 13, stk. 1, nr. 1", dkHealth, "DK")).toBe(true);
    expect(at("dk-momsloven", "§ 13, stk. 1, nr. 2", dkHealth, "DK")).toBe(false);
    expect(at("dk-momsloven", "§ 13, stk. 2", dkHealth, "DK")).toBe(false);
    const dkSame = "når tilsvarende leverancer her i landet af sådanne varer";
    expect(at("dk-momsloven", "§ 36, stk. 1, nr. 4", dkSame, "DK")).toBe(true);
    expect(at("dk-momsloven", "§ 36, stk. 1, nr. 5", dkSame, "DK")).toBe(false);
    expect(at("dk-momsloven", "paragraf 33", dkRate, "DK")).toBe(null);
    const noImport =
      "Det skal beregnes merverdiavgift ved innførsel av varer til merverdiavgiftsområdet.";
    expect(at("no-mval", "§ 3-29(1)", noImport, "NO")).toBe(true);
    expect(at("no-mval", "§ 3-29(2)", noImport, "NO")).toBe(false);
    expect(at("no-mval", "§ 3-30", noImport, "NO")).toBe(false);
    const noGeneral = "Det skal beregnes merverdiavgift med alminnelig sats";
    expect(at("no-mval", "§ 5-1(1)", noGeneral, "NO")).toBe(true);
    expect(at("no-mval", "§ 5-1(2)", noGeneral, "NO")).toBe(false);
    const noRate = "Merverdiavgift beregnes med 25 pst.";
    expect(at("no-stv-mva-2026", "§ 2", noRate, "NO")).toBe(true);
    expect(at("no-stv-mva-2026", "§ 3", noRate, "NO")).toBe(false);
    expect(at("no-stv-mva-2026", "section two", noRate, "NO")).toBe(null);
    const importRate = "uvoz blaga na ozemlje Slovenije, je stopnja";
    expect(at("si-zddv1", "art 40(3)", importRate, "SI")).toBe(true);
    expect(at("si-zddv1", "art 40(2)", importRate, "SI")).toBe(false);
    expect(at("si-zddv1", "art 41(3)", importRate, "SI")).toBe(false);
    const eyeAids = "očala za korekcijo vida (tarifne oznake: 9004 10 10";
    expect(at("si-pravilnik-zddv1", "art 50(1) point 13", eyeAids, "SI")).toBe(true);
    expect(at("si-pravilnik-zddv1", "art 50(1) point 12", eyeAids, "SI")).toBe(false);
    expect(at("si-pravilnik-zddv1", "art 50(3)", eyeAids, "SI")).toBe(false);
    expect(at("si-pravilnik-zddv1", "art 51(1) point 13", eyeAids, "SI")).toBe(false);
    expect(at("si-pravilnik-zddv1", "člen 50", eyeAids, "SI")).toBe(null);
    const aidsHr = "isključivo za osobnu uporabu invalida";
    expect(at("hr-nn-2022-39", "art 7, art 38(2)(e)", aidsHr, "HR")).toBe(true);
    expect(at("hr-nn-2022-39", "art 7, art 38(2)(d)", aidsHr, "HR")).toBe(false);
    expect(at("hr-nn-2022-39", "art 7, art 38(3)", aidsHr, "HR")).toBe(false);
    // The amending article must enact the article the pinpoint names.
    expect(at("hr-nn-2022-39", "art 7, art 39(2)(e)", aidsHr, "HR")).toBe(false);
    const specialHr = "po stopi iz članka 38. stavka 1.";
    expect(at("hr-nn-2020-138", "art 125.hn", specialHr, "HR")).toBe(true);
    expect(at("hr-nn-2020-138", "art 125.hm", specialHr, "HR")).toBe(false);
    expect(at("hr-nn-2024-152", "art 5, art 37(4)", "Na uvoz dobara", "HR")).toBe(true);
    expect(at("hr-nn-2024-152", "art 6, art 37(4)", "Na uvoz dobara", "HR")).toBe(false);
    expect(at("hr-nn-2024-152", "članak 5", "Na uvoz dobara", "HR")).toBe(null);
    const huRate = "Az adó mértéke az adó alapjának 27 százaléka.";
    expect(at("hu-afa", "82. § (1)", huRate, "HU")).toBe(true);
    expect(at("hu-afa", "82. § (2)", huRate, "HU")).toBe(false);
    expect(at("hu-afa", "83. §", huRate, "HU")).toBe(false);
    expect(at("hu-afa", "2. § c)", "termék importja után", "HU")).toBe(true);
    expect(at("hu-afa", "2. § b)", "termék importja után", "HU")).toBe(false);
    const telescopic = "18. Távcsőszemüvegek 21 03 21";
    expect(at("hu-afa", "3. számú melléklet I/A. rész 18.", telescopic, "HU")).toBe(true);
    expect(at("hu-afa", "3. számú melléklet I/A. rész 17.", telescopic, "HU")).toBe(false);
    expect(at("hu-afa", "3. számú melléklet I. rész 18.", telescopic, "HU")).toBe(false);
    expect(at("hu-afa", "3/A. számú melléklet", telescopic, "HU")).toBe(false);
    expect(at("hu-afa", "section 82", huRate, "HU")).toBe(null);
    const reduced = "U zboží uvedeného v příloze č. 3 , tepla a chladu";
    expect(at("cz-dph-2026", "§ 47 odst. 3", reduced, "CZ")).toBe(true);
    expect(at("cz-dph-2026", "§ 47 odst. 4", reduced, "CZ")).toBe(false);
    expect(at("cz-dph-2026", "§ 48 odst. 3", reduced, "CZ")).toBe(false);
    expect(
      at("cz-dph-2026", "§ 47 odst. 1 písm. b)", "snížená sazba daně ve výši 12 %", "CZ"),
    ).toBe(true);
    expect(
      at("cz-dph-2026", "§ 47 odst. 1 písm. a)", "snížená sazba daně ve výši 12 %", "CZ"),
    ).toBe(false);
    const czImport = "dovoz zboží s místem plnění v tuzemsku";
    expect(at("cz-dph-2026", "§ 2 odst. 1 písm. d)", czImport, "CZ")).toBe(true);
    expect(at("cz-dph-2026", "§ 2 odst. 1 písm. c)", czImport, "CZ")).toBe(false);
    const spectacles = "Brýle korekční, ochranné nebo jiné a podobné výrobky";
    expect(at("cz-dph-2026", "příloha č. 3, kód 9004", spectacles, "CZ")).toBe(true);
    expect(at("cz-dph-2026", "příloha č. 3, kód 9003", spectacles, "CZ")).toBe(false);
    expect(at("cz-dph-2026", "příloha č. 3, kód 9001 30", "Kontaktní čočky", "CZ")).toBe(true);
    expect(at("cz-dph-2026", "příloha č. 3, kód 9001 40", "Kontaktní čočky", "CZ")).toBe(false);
    const mdr = "(EU) č. 2017/745 ze dne 5. dubna 2017";
    expect(at("cz-dph-2026", "poznámka pod čarou 79", mdr, "CZ")).toBe(true);
    expect(at("cz-dph-2026", "poznámka pod čarou 80", mdr, "CZ")).toBe(false);
    expect(at("cz-dph-2026", "příloha 3 položka 9004", spectacles, "CZ")).toBe(null);
    const pl8 = "wynosi 8 %";
    expect(at("pl-vat-tj-2026", "art 146ef ust 1 pkt 2", pl8, "PL")).toBe(true);
    expect(at("pl-vat-tj-2026", "art 146ef ust 1 pkt 1", pl8, "PL")).toBe(false);
    expect(at("pl-vat-tj-2026", "art 41 ust 2", pl8, "PL")).toBe(false);
    const plImport = "import towarów na terytorium kraju";
    expect(at("pl-vat-tj-2026", "art 5 ust 1 pkt 3", plImport, "PL")).toBe(true);
    expect(at("pl-vat-tj-2026", "art 5 ust 1 pkt 4", plImport, "PL")).toBe(false);
    expect(at("pl-vat-tj-2026", "art 138i ust 4", "art. 138i ust. 4", "PL")).toBe(false);
    const plDevices = "Wyroby medyczne, wyposażenie wyrobów medycznych";
    expect(at("pl-vat-tj-2026", "załącznik nr 3 poz 13", plDevices, "PL")).toBe(true);
    expect(at("pl-vat-tj-2026", "załącznik nr 3 poz 14", plDevices, "PL")).toBe(false);
    expect(at("pl-vat-tj-2026", "załącznik nr 10 poz 13", plDevices, "PL")).toBe(false);
    expect(at("pl-vat-tj-2026", "zał. 3 poz. 13", plDevices, "PL")).toBe(null);
    const sk5 = "Znížená sadzba dane 5 % zo základu dane";
    expect(at("sk-dph-2026", "§ 27 ods. 3", sk5, "SK")).toBe(true);
    expect(at("sk-dph-2026", "§ 27 ods. 2", sk5, "SK")).toBe(false);
    const skImport = "dovoz tovaru do tuzemska";
    expect(at("sk-dph-2026", "§ 2 ods. 1 písm. d)", skImport, "SK")).toBe(true);
    expect(at("sk-dph-2026", "§ 2 ods. 1 písm. c)", skImport, "SK")).toBe(false);
    expect(at("sk-dph-2026", "§ 68cb ods. 1", "nepresahuje 150 eur", "SK")).toBe(true);
    expect(at("sk-dph-2026", "§ 68c ods. 1", "nepresahuje 150 eur", "SK")).toBe(false);
    const skLenses = "Okuliarové šošovky zo skla";
    expect(at("sk-dph-2026-pdf", "príloha č. 7 bod 3", skLenses, "SK")).toBe(true);
    expect(at("sk-dph-2026-pdf", "príloha č. 7 bod 2", skLenses, "SK")).toBe(false);
    expect(at("sk-dph-2026-pdf", "príloha 7 bod 3", skLenses, "SK")).toBe(null);
    const excluded6 =
      "à l'exception des montures et verres de lunettes et des lentilles de contact";
    expect(at("be-ar20", "tableau A, rubrique XXIII, 6", excluded6, "BE")).toBe(true);
    expect(at("be-ar20", "tableau A, rubrique XXIII, 5", excluded6, "BE")).toBe(false);
    expect(at("be-ar20", "tableau A, rubrique XXII", excluded6, "BE")).toBe(false);
    expect(at("be-ar20", "tableau B", excluded6, "BE")).toBe(false);
    expect(at("be-ar20", "art 1", "est fixé à 21 p.c.", "BE")).toBe(true);
    expect(at("be-ar20", "art 1", excluded6, "BE")).toBe(false);
    // Only the current version of a Code article, not the 1971 text listed after it.
    const art3 = "Sont également soumises à la taxe, lorsqu'elles ont lieu en Belgique";
    expect(at("be-code-tva-art3", "art 3", art3, "BE")).toBe(true);
    expect(at("be-code-tva-art3", "art 3", "Sont également soumises à la taxe, les", "BE")).toBe(
      false,
    );
    expect(at("be-ar20", "rubrique XXIII", excluded6, "BE")).toBe(null);
    const glasses = "Les lunettes (verres et montures) ou les lentilles de contact";
    expect(at("fr-bofip-liq-30-10-50", "§ 70", glasses, "FR")).toBe(true);
    expect(at("fr-bofip-liq-30-10-50", "§ 60", glasses, "FR")).toBe(false);
    expect(at("fr-bofip-liq-30-10-50", "§ 80", glasses, "FR")).toBe(false);
    expect(at("fr-bofip-liq-30-10-50", "para 70", glasses, "FR")).toBe(null);
    const medical = "Montures de lunetterie médicale";
    expect(at("lu-rgd-1991-taux", "art 2, 3°", medical, "LU")).toBe(true);
    expect(at("lu-rgd-1991-taux", "art 2, 4°", medical, "LU")).toBe(false);
    expect(at("lu-rgd-1991-taux", "art 3, 3°", medical, "LU")).toBe(false);
    expect(at("lu-rgd-1991-taux", "art 2", medical, "LU")).toBe(true);
    expect(at("lu-rgd-1991-taux", "art 1", medical, "LU")).toBe(false);
    const ausili = "protesi e ausili inerenti a menomazioni di tipo funzionale permanenti";
    expect(at("it-dpr633-tab-a", "Tabella A, parte II, n. 41-quater", ausili, "IT")).toBe(true);
    expect(at("it-dpr633-tab-a", "Tabella A, parte II, n. 41-ter", ausili, "IT")).toBe(false);
    expect(at("it-dpr633-tab-a", "Tabella A, parte III", ausili, "IT")).toBe(false);
    const ordinaria = "sono assoggettati all'aliquota IVA ordinaria";
    expect(at("it-dpr633-art70-1", "art 70.1, comma 7", ordinaria, "IT")).toBe(true);
    expect(at("it-dpr633-art70-1", "art 70.1, comma 1", ordinaria, "IT")).toBe(false);
    const circolare = "la circolare del Ministero delle Finanze n. 50 del 18 luglio 1990";
    expect(at("it-ade-risposta-264-2022", "p 4", circolare, "IT")).toBe(true);
    expect(at("it-ade-risposta-264-2022", "p 5", circolare, "IT")).toBe(false);
    const eighteen = "shall be at the rate of eighteen per cent of the taxable value";
    expect(at("mt-vat-act", "art 19(4)", eighteen, "MT")).toBe(true);
    expect(at("mt-vat-act", "art 19(5)", eighteen, "MT")).toBe(false);
    expect(at("mt-vat-act", "art 18(4)", eighteen, "MT")).toBe(false);
    const codes = "9004.90.10; 9004.90.90";
    expect(at("mt-vat-act", "sch 8 item 4(h)", codes, "MT")).toBe(true);
    expect(at("mt-vat-act", "sch 8 item 4(g)", codes, "MT")).toBe(false);
    expect(at("mt-vat-act", "sch 8 item 5", codes, "MT")).toBe(false);
    expect(at("mt-vat-act", "sch 8 opening words", codes, "MT")).toBe(false);
    const mtVat = "Value added tax: 5 %";
    const measures = "measures for 9004 90 90 00, National Taxes";
    expect(at("mt-tariff-9004909000", measures, mtVat, "MT")).toBe(true);
    expect(at("mt-tariff-9001300000", measures, mtVat, "MT")).toBe(false);
    const gr24 = "ορίζεται σε είκοσι τέσσερα τοις εκατό (24%)";
    expect(at("gr-kfpa", "art 26(1) (p 40)", gr24, "GR")).toBe(true);
    expect(at("gr-kfpa", "art 26(3) (p 40)", gr24, "GR")).toBe(false);
    expect(at("gr-kfpa", "art 25(1) (p 40)", gr24, "GR")).toBe(false);
    // The page named must be the page the quote is on.
    expect(at("gr-kfpa", "art 26(1) (p 41)", gr24, "GR")).toBe(false);
    const grImport = "η εισαγωγή αγαθών στο εσωτερικό της χώρας";
    expect(at("gr-kfpa", "art 2(1)(β) (p 7)", grImport, "GR")).toBe(true);
    expect(at("gr-kfpa", "art 2(1)(γ) (p 7)", grImport, "GR")).toBe(false);
    const grEx9021 = "εξαρτήματα των παραπάνω αγαθών (Δ.Κ. ΕΧ 9021)";
    expect(at("gr-kfpa", "annex III part A point 44 (p 131)", grEx9021, "GR")).toBe(true);
    expect(at("gr-kfpa", "annex III part A point 45 (p 131)", grEx9021, "GR")).toBe(false);
    expect(at("gr-kfpa", "annex III part A (p 131)", grEx9021, "GR")).toBe(false);
    expect(
      at("gr-kfpa", "annex III part C (p 133)", "υπάγονται στον κανονικό συντελεστή", "GR"),
    ).toBe(true);
    expect(
      at("gr-kfpa", "annex III part B (p 133)", "υπάγονται στον κανονικό συντελεστή", "GR"),
    ).toBe(false);
    expect(at("gr-kfpa", "Παράρτημα τρίτο", grEx9021, "GR")).toBe(null);
    // A GOV.UK heading resolves before the national forms, and only to the section it names.
    const page = "Description of procedure: Relief under s 19. Goods covered: Not exceeding £135.";
    const pageHtml =
      "<p><strong>Description of procedure:</strong></p><p>Relief under s 19.</p>" +
      "<p><strong>Goods covered:</strong></p><p>Not exceeding £135.</p>";
    const gov = (pinpoint: string, quote: string) =>
      quoteInPinpoint(page, pinpoint, quote, pageHtml, "GB");
    expect(gov("section ‘Goods covered:’", "Not exceeding £135.")).toBe(true);
    expect(gov("section ‘Description of procedure:’", "Not exceeding £135.")).toBe(false);
  });

  it("locates a UK tariff measure, national (negative) ids included, only in its own objects", () => {
    const text = visibleSnapshot("gb-tariff-9004101000");
    const vat =
      '{"id":"-1012545352-duty_expression","type":"duty_expression","attributes":{"base":"20.00 %"';
    expect(quoteInPinpoint(text, "commodity 9004101000, measure -1012545352", vat)).toBe(true);
    expect(quoteInPinpoint(text, "commodity 9004101000, measure 1012545352", vat)).toBe(false);
    expect(quoteInPinpoint(text, "commodity 9004101000, measure -101254535", vat)).toBe(false);
    expect(quoteInPinpoint(text, "commodity 9004101000", vat)).toBe(true);
  });

  it("resolves Canadian pinpoints (Justice Laws sections, schedules, CBSA paragraphs, canada.ca tables) and rejects wrong ones", () => {
    const at = (id: string, pinpoint: string, quote: string) =>
      quoteInPinpoint(visibleSnapshot(id), pinpoint, quote, archived(id).html, "CA");
    // Courier Imports Remission Order: s 4 (CAD 20, not from the US or Mexico) and s 4.1.
    const usMx = "if the goods have a value for duty of $150 or less";
    expect(at("ca-ciro", "s 4.1", usMx)).toBe(true);
    expect(at("ca-ciro", "s 4", usMx)).toBe(false);
    expect(at("ca-ciro", "s 4", "have a value for duty of $20 or less")).toBe(true);
    expect(at("ca-ciro", "s 4.1", "have a value for duty of $20 or less")).toBe(false);
    // An amendment citation ("SI/2020-34, s. 1 Condition") is not the heading of section 1.
    expect(at("ca-ciro", "s 1", "Condition")).toBe(false);
    // Subsections of a section.
    const resident = "the person is resident in the participating province";
    expect(at("ca-eta-s212-1", "s 212.1(2)", resident)).toBe(true);
    expect(at("ca-eta-s212-1", "s 212.1(3)", resident)).toBe(false);
    expect(at("ca-eta-s212-1", "s 212.1(1)", resident)).toBe(false);
    expect(at("ca-nhvat-regs", "s 33.6(1)", "the prescribed rate for Nova Scotia is 9%")).toBe(
      true,
    );
    expect(at("ca-nhvat-regs", "s 33.5(1)", "the prescribed rate for Nova Scotia is 9%")).toBe(
      false,
    );
    // Schedules, their Parts and their sections.
    const forty = "of not more than $40";
    expect(at("ca-eta-sch-vii", "Sch VII s 7.01", forty)).toBe(true);
    expect(at("ca-eta-sch-vii", "Sch VII s 7", forty)).toBe(false);
    expect(at("ca-eta-sch-vii", "Sch VI s 7.01", forty)).toBe(false);
    const eyeglasses = "A supply of eyeglasses or contact lenses";
    expect(at("ca-eta-sch-vi", "Sch VI Pt II s 9", eyeglasses)).toBe(true);
    expect(at("ca-eta-sch-vi", "Sch VI Pt III s 9", eyeglasses)).toBe(false);
    expect(at("ca-eta-sch-vi", "Sch VI Pt II s 10", eyeglasses)).toBe(false);
    expect(at("ca-eta-sch-viii", "Sch VIII item 1", "Ontario 8%")).toBe(true);
    expect(at("ca-eta-sch-viii", "Sch VIII item 2", "Ontario 8%")).toBe(false);
    // Numbered paragraphs of a CBSA memorandum.
    const origin = "Goods do not need to originate from a CUSMA Party";
    expect(at("ca-cbsa-d8-2-16", "para 11", origin)).toBe(true);
    expect(at("ca-cbsa-d8-2-16", "para 12", origin)).toBe(false);
    // A table is located by its caption; the same row in the table of past rates is not in it.
    const current = "Ontario 13% N/A";
    expect(at("ca-cra-gst-hst-rates", "table ‘GST/HST and PST rates’", current)).toBe(true);
    expect(at("ca-cra-gst-hst-rates", "table ‘GST/HST and PST rates’", "Nova Scotia 14% 15%")).toBe(
      false,
    );
    expect(at("ca-cra-gst-hst-rates", "table ‘No such table’", current)).toBe(null);
    // Unknown forms fail rather than pass.
    expect(at("ca-eta-s212", "section 212", "rate of 5%")).toBe(null);
    expect(at("ca-eta-s212", "Pt II s 212", "rate of 5%")).toBe(null);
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

  it("locates Romanian quotes in the article, paragraph and letter their pinpoint names", () => {
    const cf = visibleSnapshot("ro-codul-fiscal");
    const standard = "nivelul acesteia este 21%.";
    // Without the legislatie.just.ro HTML structure, Romanian pinpoints fail closed.
    expect(quoteInPinpoint(cf, "art 291 alin (1)", standard)).toBe(null);
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (1)", standard)).toBe(true);
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (2)", standard)).toBe(false);
    expect(inPinpoint("ro-codul-fiscal", "art 292 alin (1)", standard)).toBe(false);
    const books = "g) livrarea de manuale școlare, cărți, ziare și reviste";
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (2) lit g)", books)).toBe(true);
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (2) lit i)", books)).toBe(false);
    const special = "este aplicabilă cota standard de TVA prevăzută la art. 291 alin. (1)";
    expect(inPinpoint("ro-codul-fiscal", "art 315^3 alin (4)", special)).toBe(true);
    expect(inPinpoint("ro-codul-fiscal", "art 315^3 alin (1)", special)).toBe(false);
    expect(inPinpoint("ro-codul-fiscal", "art 315^2 alin (4)", special)).toBe(false);
    // A cross-reference ("conform alin. (1) ,") inside paragraph (2) does not end it.
    const base =
      "nu au fost cuprinse în baza de impozitare stabilită conform alin. (1) , precum și cele";
    expect(inPinpoint("ro-codul-fiscal", "art 289 alin (2)", base)).toBe(true);
    // Editorial Notă (S_NTA) blocks reproducing another law (Law 161/2026 housing 9% VAT) must not match art 291.
    const housingNote2 =
      "Pentru a beneficia de cota redusă de 9%, pe lângă condițiile prevăzute la alin. (1)";
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (2)", housingNote2)).toBe(false);
    const housingNote1 =
      "În perioada cuprinsă între data intrării în vigoare a prezentei legi și data de 30 septembrie 2026 inclusiv";
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (1)", housingNote1)).toBe(false);
    const housingLetterA = "locuința are o suprafață utilă de maximum 120 mp";
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (2) lit a)", housingLetterA)).toBe(false);
    // Malformed or trailing-garbage Romanian pinpoints must fail closed (null), not fall back to the paragraph.
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (2) lit i", books)).toBe(null);
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (2) lit g) subpoint 99", books)).toBe(null);
    // Amendment-note pinpoints must match only the amendment note, and operative pinpoints must reject it.
    const amendNote1 =
      "(la 01-08-2025, Alineatul (1) , Articolul 291 , Capitolul VIII , Titlul VII";
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (1), amendment note", standard)).toBe(false);
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (1), amendment note", amendNote1)).toBe(
      true,
    );
    expect(inPinpoint("ro-codul-fiscal", "art 291 alin (1)", amendNote1)).toBe(false);
    // Duplicate text inside an earlier S_NTA note must never shift resolved offsets into S_NTA.
    const dupHtml =
      '<span class="S_NTA"><span class="S_ART"><span class="S_ART_TTL">Articolul 291</span>' +
      '<span class="S_ALN"><span class="S_ALN_TTL">(1)</span>Operative text' +
      '<span class="S_PAR">(la amendment text)</span></span></span></span>' +
      '<span class="S_ART"><span class="S_ART_TTL">Articolul 291</span>' +
      '<span class="S_ALN"><span class="S_ALN_TTL">(1)</span>Operative text' +
      '<span class="S_PAR">(la amendment text)</span></span></span>';
    const dupText = htmlToVisibleText(dupHtml);
    const firstNote = dupText.indexOf("(la amendment text)");
    const secondNote = dupText.indexOf("(la amendment text)", firstNote + 1);
    expect(secondNote).toBeGreaterThan(firstNote);
    expect(pinpointSpans(dupText, "art 291 alin (1), amendment note", dupHtml)).toEqual([
      [secondNote, secondNote + "(la amendment text)".length],
    ]);
    // Soft hyphens (&#173;) before an article must not drift HTML-to-visible-text offsets.
    const shyHtml =
      '<p>soft&#173;hyphen&nbsp;prefix</p><span class="S_ART"><span class="S_ART_TTL">Articolul 291</span>' +
      '<span class="S_ALN"><span class="S_ALN_TTL">(1)</span>Operative&#173;text</span></span>';
    const shyText = htmlToVisibleText(shyHtml);
    const shySpans = pinpointSpans(shyText, "art 291 alin (1)", shyHtml);
    expect(shySpans).toHaveLength(1);
    expect(shySpans?.map(([s, e]) => shyText.slice(s, e))).toEqual(["(1) Operativetext"]);
    // e-Sbírka follows each defined term with a hidden glossary link that repeats it.
    const glossaryHtml =
      '<div>dovoz <span class="czechvoc-odkaz-text">zboží</span><span class="czechvoc-odkaz-wrapper ' +
      'esbir-element-hidden"><a href="/czechvoc/POJMREJ/termin/275445">zboží</a></span> s místem</div>';
    expect(htmlToVisibleText(glossaryHtml)).toBe("dovoz zboží s místem");
    // Romanian Government Decision PDF pinpoints ("art I pct N (p P)") must stay inside item N on page P.
    const hg = visibleSnapshot("ro-hg-602-2025");
    const pct7Quote = "nu poate face dovada aplicării cotei reduse de TVA de 11%";
    expect(quoteInPinpoint(hg, "art I pct 7 (p 3)", pct7Quote)).toBe(true);
    expect(quoteInPinpoint(hg, "art I pct 6 (p 3)", pct7Quote)).toBe(false);
    expect(quoteInPinpoint(hg, "art I pct 8 (p 3)", pct7Quote)).toBe(false);
    expect(quoteInPinpoint(hg, "art I pct 7 (p 2)", pct7Quote)).toBe(null);
    expect(quoteInPinpoint(hg, "art I pct 10 (p 4)", "şi/sau secundară de irigaţii")).toBe(true);
    expect(quoteInPinpoint(hg, "art I pct 14 (p 5)", "cod ISBN")).toBe(true);
    expect(quoteInPinpoint(hg, "art I pct 14 (p 4)", "cod ISBN")).toBe(null);
    // An item number appearing only under Art. II must never match "art I pct N (p P)".
    const wrongArticlePdf =
      "[[PAGE 1]] Art. I - 1. La punctul 1 text [[PAGE 3]] Art. II - 7. La punctul 37 wrong article quote";
    expect(quoteInPinpoint(wrongArticlePdf, "art I pct 7 (p 3)", "wrong article quote")).toBe(null);
    // Extraction variants (e.g. "Art.II") still bound Art. I, and a missing Art. II fails closed.
    expect(
      quoteInPinpoint(
        hg.replace("Art. II -", "Art.II -"),
        "art I pct 15 (p 6)",
        "DECLARAŢIE-ANGAJAMENT",
      ),
    ).toBe(null);
    expect(
      quoteInPinpoint(
        hg.replace("Art. II -", "MISSING"),
        "art I pct 15 (p 6)",
        "DECLARAŢIE-ANGAJAMENT",
      ),
    ).toBe(null);
  });

  it("rejects Romania's former 19%, 9% and 5% rates in the data or on the page", () => {
    const doc = countries.find((c) => c.country === "RO");
    expect(doc).toBeDefined();
    if (!doc) return;
    const ro = overlay.countries.RO;
    const context = (country: unknown) => ({
      country: {
        ...(country as object),
        standardRate: { category: "standard", appliesToImportGoods: true },
      },
      tariffs,
    });
    const shownProblems = (id: string, from: string, to: string) => {
      const claim = doc.claims[id] as Claim;
      expect(claim.display, id).toContain(from);
      const quotes = claim.evidence.map((e) => normalizeText(e.quote)).join(" \u0000 ");
      return unquotedNumbers(`${claim.label} ${claim.display.replace(from, to)}`, quotes);
    };
    expect(shownProblems("RO.vat.standard.rate", "21%", "19%")).toEqual(["19%"]);
    expect(shownProblems("RO.vat.r11.rate", "11%", "9%")).toEqual(["9%"]);
    expect(shownProblems("RO.vat.r11.rate", "11%", "5%")).toEqual(["5%"]);
    expect(shownProblems("RO.vat.r11.scope", "31 December 2029", "31 December 2030")).toEqual([
      "31 December 2030",
    ]);
    // Reverting the data to the old rates breaks every claim bound to them.
    const brokenClaims = (country: unknown) =>
      Object.entries(doc.claims)
        .filter(([, c]) => c.binds.some((b) => resolvePath(context(country), b.path) !== b.equals))
        .map(([id]) => id);
    expect(brokenClaims(ro)).toEqual([]);
    expect(brokenClaims({ ...ro, standardRatePct: 19 })).toEqual(["RO.vat.standard.rate"]);
    const oldReduced = [9, 5].map((ratePct) => ({ ...ro.reducedRates[0], ratePct }));
    expect(brokenClaims({ ...ro, reducedRates: oldReduced })).toEqual([
      "RO.vat.r11.rate",
      "RO.vat.r11.category",
      "RO.vat.r11.scope",
      "RO.vat.r11.import",
    ]);
  });

  it("rejects Canada's former 15% Nova Scotia HST, the Quebec row and a $20 courier threshold for US and Mexican shipments", () => {
    const doc = countries.find((c) => c.country === "CA");
    expect(doc).toBeDefined();
    if (!doc) return;
    const ca = overlay.countries.CA;
    const shownProblems = (id: string, from: string, to: string) => {
      const claim = doc.claims[id] as Claim;
      expect(claim.display, id).toContain(from);
      const quotes = claim.evidence.map((e) => normalizeText(e.quote)).join(" \u0000 ");
      return unquotedNumbers(`${claim.label} ${claim.display.replace(from, to)}`, quotes);
    };
    expect(shownProblems("CA.hst.ns.rate", "14%", "15%")).toEqual(["15%"]);
    expect(shownProblems("CA.hst.ns.rate", "9%", "10%")).toEqual(["10%"]);
    expect(shownProblems("CA.lv.usmx.status", "$150 or less", "$200 or less")).toEqual(["$200"]);
    expect(shownProblems("CA.lv.usmx.status", "not more than $40", "not more than $60")).toEqual([
      "$60",
    ]);
    // Reverting the data to the old rows breaks the claims bound to them.
    const context = (country: unknown) => ({
      country: {
        ...(country as object),
        standardRate: { category: "standard", appliesToImportGoods: true },
      },
      tariffs,
    });
    const brokenClaims = (country: unknown) =>
      Object.entries(doc.claims)
        .filter(([, c]) =>
          c.binds.some(
            (b) =>
              JSON.stringify(resolvePath(context(country), b.path)) !== JSON.stringify(b.equals),
          ),
        )
        .map(([id]) => id);
    expect(brokenClaims(ca)).toEqual([]);
    // The old data grouped Nova Scotia with the 15% provinces and had no 14% row.
    const oldNs = ca.reducedRates.filter((r: { ratePct: number }) => r.ratePct !== 14);
    expect(brokenClaims({ ...ca, reducedRates: oldNs })).toEqual([
      "CA.hst.ns.rate",
      "CA.hst.ns.scope",
      "CA.hst.ns.import",
    ]);
    expect(
      brokenClaims({
        ...ca,
        deMinimis: { ...ca.deMinimis, dutyRelief: { ...ca.deMinimis.dutyRelief, amount: 15000 } },
      }),
    ).toEqual(["CA.lv.duty.status"]);
    // No row may serve the unproven Quebec 14.975%.
    expect(ca.reducedRates.map((r: { ratePct: number }) => r.ratePct)).not.toContain(14.975);
  });

  it("reads comma thousands separators in a bound amount, and only whole groups", () => {
    expect(numberAppearsIn(3300, "CAD $3,300")).toBe(true);
    expect(numberAppearsIn(3300, "CAD $3300")).toBe(true);
    expect(numberAppearsIn(3300, "CAD $33,00")).toBe(false);
    expect(numberAppearsIn(3300, "CAD $3,3001")).toBe(false);
    expect(numberAppearsIn(3300, "CAD $13,300")).toBe(false);
    expect(numberAppearsIn(330, "CAD $3,300")).toBe(false);
  });

  it("rejects Ireland's audited errors: 13.5% not on imports, and newspapers and e-books at 9%", () => {
    const doc = countries.find((c) => c.country === "IE");
    expect(doc).toBeDefined();
    if (!doc) return;
    const ie = overlay.countries.IE;
    const context = (country: unknown) => ({
      country: {
        ...(country as object),
        standardRate: { category: "standard", appliesToImportGoods: true },
      },
      tariffs,
    });
    const brokenClaims = (country: unknown) =>
      Object.entries(doc.claims)
        .filter(([, c]) => c.binds.some((b) => resolvePath(context(country), b.path) !== b.equals))
        .map(([id]) => id);
    expect(brokenClaims(ie)).toEqual([]);
    const withRate = (ratePct: number, change: object) => ({
      ...ie,
      reducedRates: ie.reducedRates.map((r: { ratePct: number }) =>
        r.ratePct === ratePct ? { ...r, ...change } : r,
      ),
    });
    expect(brokenClaims(withRate(13.5, { appliesToImportGoods: false }))).toEqual([
      "IE.vat.r13_5.import",
    ]);
    expect(brokenClaims(withRate(9, { scope: "Newspapers, e-books, sports facilities" }))).toEqual([
      "IE.vat.r9.scope",
    ]);
    expect(
      brokenClaims(withRate(13.5, { scope: "Energy, building services, hospitality" })),
    ).toEqual(["IE.vat.r13_5.scope"]);
    // Newspapers are shown in the zero-rate row only, and no row shows e-books as goods.
    const scope = (id: string) => (doc.claims[id] as Claim).display;
    expect(scope("IE.vat.r0.scope")).toContain("newspapers");
    expect(scope("IE.vat.r9.scope")).not.toMatch(/newspaper|e-book/i);
    expect(scope("IE.vat.r13_5.scope")).not.toMatch(/newspaper|e-book|electricity/i);
  });

  it("locates Swedish quotes in the chapter and section their pinpoint names", () => {
    const at = (id: string, pinpoint: string, quote: string) =>
      quoteInPinpoint(visibleSnapshot(id), pinpoint, quote, undefined, "SE");
    const food =
      "Skatt tas ut med 6 procent av beskattningsunderlaget för leverans, unionsinternt förvärv och import av sådana livsmedel";
    expect(at("se-ml-2023-200", "9 kap. 19 §", food)).toBe(true);
    // The neighbouring section, the same section number in another chapter, and the future
    // wording (9 kap. 3 §, 12% from 2028) do not contain it.
    expect(at("se-ml-2023-200", "9 kap. 18 §", food)).toBe(false);
    expect(at("se-ml-2023-200", "10 kap. 19 §", food)).toBe(false);
    expect(at("se-ml-2023-200", "9 kap. 3 §", food)).toBe(false);
    // A cross-reference ("enligt 10 kap. 28 §") does not open a section.
    expect(
      at(
        "se-ml-2023-200",
        "10 kap. 28 §",
        "som inte undantas från skatteplikt enligt 10 kap. 29 §",
      ),
    ).toBe(false);
    // Transitional provisions resolve to the amending act they name only.
    const april = "Denna lag träder i kraft den 1 april 2026.";
    expect(at("se-ml-2023-200", "övergångsbestämmelser till SFS 2026:118", april)).toBe(true);
    expect(at("se-ml-2023-200", "övergångsbestämmelser till SFS 2026:119", april)).toBe(false);
    expect(at("se-lag-1994-1551", "2 kap. 3 §", "6. försändelser av ringa värde")).toBe(true);
    expect(at("se-lag-1994-1551", "2 kap. 5 §", "6. försändelser av ringa värde")).toBe(false);
    // Unknown chapters and malformed pinpoints fail closed.
    expect(at("se-ml-2023-200", "99 kap. 1 §", food)).toBe(null);
    expect(at("se-ml-2023-200", "9 kap. 19", food)).toBe(null);
    expect(at("se-ml-2023-200", "ch 9 s 19", food)).toBe(null);
  });

  it("rejects Sweden's former 12% food rate in the data or on the page", () => {
    const doc = countries.find((c) => c.country === "SE");
    expect(doc).toBeDefined();
    if (!doc) return;
    const se = overlay.countries.SE;
    const shownProblems = (id: string, from: string, to: string) => {
      const claim = doc.claims[id] as Claim;
      expect(claim.display, id).toContain(from);
      const quotes = claim.evidence.map((e) => normalizeText(e.quote)).join(" \u0000 ");
      return unquotedNumbers(`${claim.label} ${claim.display.replace(from, to)}`, quotes);
    };
    expect(shownProblems("SE.vat.r6.scope", "1 April 2026", "1 April 2027")).toEqual([
      "1 April 2027",
    ]);
    expect(shownProblems("SE.vat.r6.scope", "1 January 2028", "1 January 2029")).toEqual([
      "1 January 2029",
    ]);
    expect(shownProblems("SE.vat.r6.rate", "6%", "12%")).toEqual(["12%"]);
    // The audit's finding: foodstuffs listed under 12% today. The 12% scope names them only from
    // 1 January 2028, and the old scope breaks the claims bound to it.
    const context = (country: unknown) => ({
      country: {
        ...(country as object),
        standardRate: { category: "standard", appliesToImportGoods: true },
      },
      tariffs,
    });
    const brokenClaims = (country: unknown) =>
      Object.entries(doc.claims)
        .filter(([, c]) => c.binds.some((b) => resolvePath(context(country), b.path) !== b.equals))
        .map(([id]) => id);
    expect(brokenClaims(se)).toEqual([]);
    const [r12, r6] = se.reducedRates;
    expect(
      brokenClaims({
        ...se,
        reducedRates: [
          { ...r12, scope: "Foodstuffs, restaurants, hotels" },
          { ...r6, scope: "Books, newspapers, passenger transport, cultural events" },
        ],
      }),
    ).toEqual(["SE.vat.r12.scope", "SE.vat.r6.scope"]);
  });

  it("locates Finnish quotes in the section, subsection and item their pinpoint names, in the wording in force", () => {
    const avl = "fi-avl";
    const reduced = "maahantuonnista suoritettava vero on 13,5 prosenttia veron perusteesta:";
    // Without the Finlex HTML, Finnish pinpoints fail closed.
    expect(quoteInPinpoint(visibleSnapshot(avl), "85 § 1 mom", reduced)).toBe(null);
    expect(inPinpoint(avl, "85 § 1 mom", reduced)).toBe(true);
    expect(inPinpoint(avl, "85 § 2 mom", reduced)).toBe(false);
    expect(inPinpoint(avl, "85 a §", reduced)).toBe(false);
    expect(inPinpoint(avl, "84 §", reduced)).toBe(false);
    // Finlex prints the former 14% wording in an amendment note; only a note pinpoint reaches it.
    const former = "maahantuonnista suoritettava vero on 14 prosenttia veron perusteesta:";
    expect(inPinpoint(avl, "85 § 1 mom", former)).toBe(false);
    expect(inPinpoint(avl, "85 §", former)).toBe(false);
    expect(inPinpoint(avl, "85 § 1 mom, amendment note", former)).toBe(true);
    expect(inPinpoint(avl, "85 § 1 mom, amendment note", reduced)).toBe(false);
    // Items: the quote must be in the item named.
    const nappies = "kuukautissuojat, inkontinenssisuojat ja lasten vaipat";
    expect(inPinpoint(avl, "85 § 1 mom 6 kohta", nappies)).toBe(true);
    expect(inPinpoint(avl, "85 § 1 mom 7 kohta", nappies)).toBe(false);
    expect(inPinpoint(avl, "85 § 1 mom 99 kohta", nappies)).toBe(false);
    // A former wording printed after "Aiempi sanamuoto kuuluu:" is not the item in force.
    const feed = "eläinten ruokana käytettävät teollisuuden jäteaineet sekä rehukala ( rehuaine )";
    expect(inPinpoint(avl, "85 § 1 mom 3 kohta", `${feed};`)).toBe(true);
    expect(inPinpoint(avl, "85 § 1 mom 3 kohta", `${feed}.`)).toBe(false);
    const oldPoisons = "85 a §:n 1 momentin 6 kohdassa tarkoitettuihin tavaroihin ja myrkkyihin.";
    expect(inPinpoint(avl, "85 § 2 mom 4 kohta", oldPoisons)).toBe(false);
    expect(inPinpoint(avl, "85 § 2 mom 4 kohta", "myrkkyihin.")).toBe(true);
    // The wordings of 85 a § before L 921/2024 follow the section; they are not 85 a §.
    const yle = "Yleisradio Oy:n valtion televisio- ja radiorahastosta saama määrä";
    expect(inPinpoint(avl, "85 a §", yle)).toBe(false);
    // A section printed in a wording not yet in force fails closed (72 §, L 989/2026, 2027).
    expect(inPinpoint(avl, "72 §", "Valtioneuvoston asetuksella")).toBe(null);
    // An item printed in a wording not yet in force when consolidated is left out.
    expect(inPinpoint(avl, "94 § 1 mom 27 kohta", "Puolustusyhteistyöstä")).toBe(false);
    // Entry-into-force provisions: only the named act's.
    const sept2024 = "Tämä laki tulee voimaan 1 päivänä syyskuuta 2024.";
    expect(inPinpoint(avl, "entry into force, 5.7.2024/462", sept2024)).toBe(true);
    expect(inPinpoint(avl, "entry into force, 22.12.2025/1358", sept2024)).toBe(false);
    expect(inPinpoint(avl, "entry into force, 5.7.2024/463", sept2024)).toBe(null);
    // Malformed or unknown pinpoints fail closed.
    expect(inPinpoint(avl, "85 § 1 mom 6 kohta, amendment note", nappies)).toBe(null);
    expect(inPinpoint(avl, "85 § 9 mom", nappies)).toBe(null);
    expect(inPinpoint(avl, "999 §", nappies)).toBe(null);
  });

  it("rejects Finland's former 14% reduced rate and its legacy scope in the data or on the page", () => {
    const doc = countries.find((c) => c.country === "FI");
    expect(doc).toBeDefined();
    if (!doc) return;
    const fi = overlay.countries.FI;
    const context = (country: unknown) => ({
      country: {
        ...(country as object),
        standardRate: { category: "standard", appliesToImportGoods: true },
      },
      tariffs,
    });
    const claim = doc.claims["FI.vat.r13_5.rate"] as Claim;
    expect(claim.display).toBe("13.5%");
    const quotes = claim.evidence.map((e) => normalizeText(e.quote)).join(" \u0000 ");
    expect(unquotedNumbers(`${claim.label} 14%`, quotes)).toEqual(["14%"]);
    const brokenClaims = (country: unknown) =>
      Object.entries(doc.claims)
        .filter(([, c]) => c.binds.some((b) => resolvePath(context(country), b.path) !== b.equals))
        .map(([id]) => id);
    const [r135, r10] = fi.reducedRates;
    expect(brokenClaims(fi)).toEqual([]);
    expect(brokenClaims({ ...fi, reducedRates: [{ ...r135, ratePct: 14 }, r10] })).toEqual([
      "FI.vat.r13_5.rate",
      "FI.vat.r13_5.category",
      "FI.vat.r13_5.scope",
      "FI.vat.r13_5.import",
    ]);
    const legacyScope = "Foodstuffs, animal feed, books, pharmaceuticals, sports/cultural services";
    expect(brokenClaims({ ...fi, reducedRates: [{ ...r135, scope: legacyScope }, r10] })).toEqual([
      "FI.vat.r13_5.scope",
    ]);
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
    const served = servedEvidence(allPages, sources, captures);
    const refs = allPages.flatMap((doc) => claimRefs(doc.claims, sources));
    expect(Object.keys(served).sort()).toEqual([...new Set(refs.map((r) => r.sourceId))].sort());
    for (const ref of refs) expect(servingProblems(ref, archive), ref.sourceId).toEqual([]);
    for (const [id, { source, snapshot }] of Object.entries(served)) {
      expect(archivePath(snapshot.sha256, source.format), id).toBe(
        `/evidence/archive/${snapshot.sha256}.${source.format}.gz`,
      );
      expect(readSnapshot(id), id).toHaveProperty("text");
    }
  });

  it("fails the gate when a snapshot byte or its recorded hash changes, and not when a PNG is deleted", () => {
    const at = countries.find((c) => c.country === "AT");
    expect(at).toBeDefined();
    const refs = claimRefs((at as CountryEvidence).claims, sources);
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
      allPages.flatMap((doc) => claimRefs(doc.claims, sources).map((ref) => evidenceKey(ref))),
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
      expect(snap.path, `${id}: snapshot path must name its hash and format`).toBe(
        snapshotPath({ id, format: sources[id]?.format ?? "html" }, snap.sha256),
      );
    }
  });

  it("locates Lithuanian quotes in the article, paragraph and point their pinpoint names", () => {
    const law = visibleSnapshot("lt-pvm-istatymas");
    const at = (pinpoint: string, quote: string) =>
      quoteInPinpoint(law, pinpoint, quote, undefined, "LT");
    const standard = "Standartinis PVM tarifas – 21 procento PVM tarifas.";
    expect(at("2 str. 32 d.", standard)).toBe(true);
    expect(at("2 str. 33 d.", standard)).toBe(false);
    expect(at("3 str. 32 d.", standard)).toBe(false);
    // Paragraph 3 (12%, services only) and paragraph 4 (5%) of article 19 are distinct.
    const five = "Lengvatinis 5 procentų PVM tarifas taikomas:";
    expect(at("19 str. 4 d.", five)).toBe(true);
    expect(at("19 str. 3 d.", five)).toBe(false);
    const books = "spausdintoms ir elektroninėms knygoms";
    expect(at("19 str. 4 d. 4 p.", books)).toBe(true);
    expect(at("19 str. 4 d. 3 p.", books)).toBe(false);
    expect(at("19 str. 3 d. 4 p.", books)).toBe(false);
    // A superscript article ("34 1 straipsnis.") is not article 34, nor article 1.
    const ioss = "atskiras PVM mokėtojo kodas, skirtas šiai specialiai schemai taikyti";
    expect(at("34^1 str.", ioss)).toBe(true);
    expect(at("34 str.", ioss)).toBe(false);
    expect(at("1 str.", ioss)).toBe(false);
    // "115 19 straipsnis." is article 115^19, not article 19; "19 straipsnio" is a reference.
    const special = "prekėms, kurios importuojamos taikant specialią importo PVM procedūrą";
    expect(at("115^19 str.", special)).toBe(true);
    expect(at("19 str.", special)).toBe(false);
    // A paragraph that follows an amendment reference ("i. k. 2016-26861 20 . ") still resolves.
    expect(at("40 str. 4 d. 3 p.", "gauna neatlygintinai")).toBe(true);
    expect(at("40 str. 4 d. 2 p.", "gauna neatlygintinai")).toBe(false);
    expect(at("ch V", "Importo PVM neapmokestinamos importuojamos prekės, jeigu")).toBe(true);
    expect(at("ch IV", "Importo PVM neapmokestinamos importuojamos prekės, jeigu")).toBe(false);
    // Malformed pinpoints fail closed.
    expect(at("19 str 4 d.", five)).toBe(null);
    expect(at("19 str. 4 d. 4 p", books)).toBe(null);
    expect(at("art 19(4)", five)).toBe(null);
  });

  it("rejects Lithuania's former 9% reduced rate in the data or on the page", () => {
    const doc = countries.find((c) => c.country === "LT");
    expect(doc).toBeDefined();
    if (!doc) return;
    const lt = overlay.countries.LT;
    expect(lt.reducedRates.map((r: { ratePct: number }) => r.ratePct)).toEqual([5]);
    const context = (country: unknown) => ({
      country: {
        ...(country as object),
        standardRate: { category: "standard", appliesToImportGoods: true },
      },
      tariffs,
    });
    const shownProblems = (id: string, from: string, to: string) => {
      const claim = doc.claims[id] as Claim;
      expect(claim.display, id).toContain(from);
      const quotes = claim.evidence.map((e) => normalizeText(e.quote)).join(" \u0000 ");
      return unquotedNumbers(`${claim.label} ${claim.display.replace(from, to)}`, quotes);
    };
    expect(shownProblems("LT.vat.r5.rate", "5%", "9%")).toEqual(["9%"]);
    expect(shownProblems("LT.vat.r5.rate", "5%", "12%")).toEqual(["12%"]);
    expect(shownProblems("LT.vat.standard.rate", "21%", "9%")).toEqual(["9%"]);
    expect(shownProblems("LT.lv.vatRelief.status", "€45", "€22")).toEqual(["€22"]);
    expect(shownProblems("LT.vat.standard.scope", "€150", "€22")).toEqual(["€22"]);
    const brokenClaims = (country: unknown) =>
      Object.entries(doc.claims)
        .filter(([, c]) => c.binds.some((b) => resolvePath(context(country), b.path) !== b.equals))
        .map(([id]) => id);
    expect(brokenClaims(lt)).toEqual([]);
    // Restoring the old 9% row with the old 5% scope breaks every claim bound to the 5% row.
    const old = [
      { ...lt.reducedRates[0], ratePct: 9, scope: "Books, accommodation, passenger transport" },
      { ...lt.reducedRates[0], scope: "Prescription pharmaceuticals and reimbursed medical aids" },
    ];
    expect(brokenClaims({ ...lt, reducedRates: old })).toEqual(["LT.vat.r5.scope"]);
    expect(brokenClaims({ ...lt, reducedRates: [old[0]] })).toEqual([
      "LT.vat.r5.rate",
      "LT.vat.r5.category",
      "LT.vat.r5.scope",
      "LT.vat.r5.import",
    ]);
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

  it("serves the same source index whatever order the country pages are read in", () => {
    const shared = (docs: CountryEvidence[]) =>
      Object.fromEntries(
        Object.entries(servedEvidence(docs, sources, captures)).map(([id, e]) => [
          id,
          JSON.stringify(sourceIndex(e)),
        ]),
      );
    const forward = shared(countries);
    const reversed = shared([...countries].reverse());
    expect(Object.keys(reversed)).toEqual(Object.keys(forward));
    for (const id of Object.keys(forward)) expect(reversed[id], id).toBe(forward[id]);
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
      expect(versionProblems(id), id).toEqual([]);
    }
  });

  it("proves each version by a quote, by the archived URL, or by a same-day archive naming it", () => {
    const id = "us-hts-export-ch90";
    const s = sources[id] as EvidenceSource;
    const proven = s.versionProvenBy as { sourceId: string; quote: string };
    expect(versionProblems(id)).toEqual([]);
    const other = { ...proven, quote: '"title" : "Revision 22 (2026)", "creator" : "nobody"' };
    expect(versionProblems(id, { ...s, versionProvenBy: other }).join()).toMatch(/not in/);
    const stale = {
      ...captures,
      snapshots: {
        ...captures.snapshots,
        [proven.sourceId]: {
          ...(captures.snapshots[proven.sourceId] as CapturesManifest["snapshots"][string]),
          fetchedAt: "2026-11-01",
        },
      },
    };
    expect(versionProblems(id, s, stale).join()).toMatch(/same day/);
    const taric = sources["eu-taric-9004101000"] as EvidenceSource;
    expect(versionProblems(taric.id)).toEqual([]);
    expect(
      versionProblems(taric.id, { ...taric, versionInUrl: "SimDate=20261204" }).join(),
    ).toMatch(/not in the archived URL/);
  });

  for (const doc of allDocs) {
    // The quote engine applies the standard rate to every imported line (quote.ts) unless a
    // goods-rate rule decides otherwise, so these are the values the API acts on.
    const country = overlay.countries[doc.country];
    const context = {
      country: {
        ...country,
        standardRate: { category: "standard", appliesToImportGoods: true },
      },
      tariffs,
      ...(isGoodsDoc(doc) && { rules: doc.rules }),
    };
    const entries = Object.entries(doc.claims) as [string, Claim][];

    describe(isGoodsDoc(doc) ? `${doc.country} goods rates` : doc.country, () => {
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
        const required = isGoodsDoc(doc)
          ? doc.rules.flatMap((r) =>
              ["goods", "ratePct", "kind", ...(r.condition ? ["condition"] : [])].map(
                (f) => `rules[id=${r.id}].${f}`,
              ),
            )
          : [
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
          IE: [
            // The audit's finding: 13.5% was published as not applying to imports.
            ["IE.vat.r13_5.import", "Yes", "No"],
            ["IE.vat.r9.import", "Yes", "No"],
            ["IE.vat.r0.import", "Yes", "No"],
            ["IE.vat.r0.category", "Zero", "Reduced"],
            ["IE.vat.r13_5.category", "Reduced", "Standard"],
            ["IE.vat.standard.category", "Standard", "Reduced"],
            ["IE.buyer.vat.appliesTo", "B2B", "B2C"],
            ["IE.buyer.vat.required", "Optional", "Required by law"],
            ["IE.lv.dutyRelief.status", "Abolished from 1 July 2026", "Still in force"],
            ["IE.lv.vatRelief.status", "None.", "Up to €22."],
            ["IE.lv.flatDuty.status", "€3 per item", "€3 per consignment"],
          ],
          LT: [
            ["LT.vat.r5.import", "Yes", "No"],
            ["LT.vat.r5.category", "Reduced", "Standard"],
            ["LT.vat.standard.category", "Standard", "Reduced"],
            ["LT.vat.standard.import", "Yes", "No"],
            ["LT.buyer.vat.appliesTo", "B2B", "B2C"],
            ["LT.buyer.vat.required", "Optional", "Required by law"],
            ["LT.lv.dutyRelief.status", "Abolished from 1 July 2026", "Still in force"],
            ["LT.lv.vatRelief.status", "None.", "Up to €45."],
            ["LT.lv.flatDuty.status", "€3 per item", "€3 per consignment"],
          ],
          FI: [
            ["FI.vat.r13_5.import", "Yes", "No"],
            ["FI.vat.r13_5.category", "Reduced", "Standard"],
            ["FI.vat.r10.import", "Yes", "No"],
            ["FI.vat.standard.category", "Standard", "Reduced"],
            ["FI.vat.standard.import", "Yes", "No"],
            ["FI.buyer.vat.appliesTo", "B2B", "B2C"],
            ["FI.buyer.vat.required", "Optional", "Required by law"],
            ["FI.lv.dutyRelief.status", "Abolished from 1 July 2026", "Still in force"],
            ["FI.lv.vatRelief.status", "None.", "Up to €22."],
            ["FI.lv.flatDuty.status", "€3 per item", "€3 per consignment"],
          ],
          RO: [
            ["RO.vat.r11.import", "Yes", "No"],
            ["RO.vat.r11.category", "Reduced", "Standard"],
            ["RO.vat.standard.category", "Standard", "Reduced"],
            ["RO.vat.standard.import", "Yes", "No"],
            ["RO.buyer.vat.appliesTo", "B2B", "B2C"],
            ["RO.buyer.vat.required", "Optional", "Required by law"],
            ["RO.lv.dutyRelief.status", "Abolished from 1 July 2026", "Still in force"],
            ["RO.lv.vatRelief.status", "None.", "Up to €22."],
            ["RO.lv.flatDuty.status", "€3 per item", "€3 per consignment"],
          ],
          CA: [
            ["CA.gst.import", "Yes", "No"],
            ["CA.hst.on.import", "Yes", "No"],
            ["CA.hst.ns.import", "Yes", "No"],
            ["CA.zero.import", "Yes", "No"],
            ["CA.buyer.bn.appliesTo", "B2B", "B2C"],
            ["CA.buyer.bn.required", "Optional", "Required by law"],
            // The audit's findings: CAD 20 is not the courier threshold for the US and Mexico.
            [
              "CA.lv.usmx.status",
              "value for duty of $150 or less",
              "value for duty of $20 or less",
            ],
            [
              "CA.lv.duty.status",
              "value for duty of $20 or less",
              "value for duty of $150 or less",
            ],
            ["CA.lv.gst.status", "not more than $20", "not more than $40"],
            ["CA.lv.clvs.status", "not exceeding CAD $3,300", "not exceeding CAD $2,500"],
          ],
          SE: [
            ["SE.vat.r6.import", "Yes", "No"],
            ["SE.vat.r12.import", "Yes", "No"],
            ["SE.vat.r6.category", "Reduced", "Standard"],
            ["SE.vat.standard.category", "Standard", "Reduced"],
            ["SE.vat.standard.import", "Yes", "No"],
            ["SE.buyer.vat.appliesTo", "B2B", "B2C"],
            ["SE.buyer.vat.required", "Optional", "Required by law"],
            ["SE.lv.dutyRelief.status", "Abolished from 1 July 2026", "Still in force"],
            ["SE.lv.vatRelief.status", "None.", "Up to €22."],
            ["SE.lv.flatDuty.status", "€3 per item", "€3 per consignment"],
          ],
          "AT:goods": [
            [
              "AT.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "DK:goods": [
            [
              "DK.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "NO:goods": [
            [
              "NO.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "GR:goods": [
            [
              "GR.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "DE:goods": [
            [
              "DE.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "EE:goods": [
            [
              "EE.eyewear.spectacles.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "ES:goods": [
            [
              "ES.eyewear.spectacles.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "CA:goods": [
            [
              "CA.eyewear.rx.quote",
              "Applies this rate to every import of these goods",
              "Charges the standard rate",
            ],
            [
              "CA.eyewear.spectacles.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "FI:goods": [
            [
              "FI.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "GB:goods": [
            [
              "GB.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "IE:goods": [
            [
              "IE.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "NL:goods": [
            [
              "NL.eyewear.spectacles.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
            [
              "NL.eyewear.frames.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "PT:goods": [
            [
              "PT.eyewear.rx-lenses.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "SE:goods": [
            [
              "SE.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "LV:goods": [
            [
              "LV.eyewear.spectacles.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "LT:goods": [
            [
              "LT.eyewear.contact-lenses.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "CH:goods": [
            [
              "CH.eyewear.sunglasses.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "SI:goods": [
            [
              "SI.eyewear.spectacles.quote",
              "Applies this rate to every import of these goods",
              "Charges the standard rate and warns that this rate may apply",
            ],
            [
              "SI.eyewear.frames.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "HR:goods": [
            [
              "HR.eyewear.spectacles.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "HU:goods": [
            [
              "HU.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "BG:goods": [
            [
              "BG.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "CZ:goods": [
            [
              "CZ.eyewear.spectacles.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "PL:goods": [
            [
              "PL.eyewear.medical-devices.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "SK:goods": [
            [
              "SK.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "BE:goods": [
            [
              "BE.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "FR:goods": [
            [
              "FR.eyewear.spectacles.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
          ],
          "LU:goods": [
            [
              "LU.eyewear.spectacles.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "IT:goods": [
            [
              "IT.eyewear.spectacles.quote",
              "Charges the standard rate and warns that this rate may apply",
              "Applies this rate to every import of these goods",
            ],
          ],
          "MT:goods": [
            [
              "MT.eyewear.frames.quote",
              "Charges the standard rate",
              "Applies this rate to every import of these goods",
            ],
            [
              "MT.eyewear.spectacles.quote",
              "Applies this rate to every import of these goods",
              "Charges the standard rate",
            ],
          ],
        };
        const key = isGoodsDoc(doc) ? `${doc.country}:goods` : doc.country;
        const mutations = byCountry[key];
        expect(mutations, `${key}: no display mutations defined`).toBeDefined();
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
        it(`${id} is proven`, () => proveClaim(id, claim, context, doc.country));
      }
    });
  }

  describe("calculation rule parameters (rules/evidence/calculation and tariff evidence)", () => {
    it("binds every claim path a calculation rule lists, in its jurisdiction's evidence", () => {
      const missing: string[] = [];
      for (const file of calculationFiles) {
        const docs = [
          ...calculationDocs.filter((d) => d.jurisdiction === file.jurisdiction),
          ...tariffDocs.filter((d) => d.jurisdiction === file.jurisdiction),
        ];
        for (const rule of file.rules) {
          if (rule.type !== "customs_value_transport" && rule.type !== "import_vat_related_costs")
            continue;
          for (const path of rule.claimPaths ?? []) {
            const bound = docs.some((d) =>
              Object.values(d.claims).some((c) => c.binds.some((b) => b.path === path)),
            );
            if (!bound) missing.push(`${rule.id} ${path}`);
          }
        }
      }
      expect(missing).toEqual([]);
    });

    for (const doc of calculationDocs) {
      const context = {
        calculation: calculationFiles.find((f) => f.jurisdiction === doc.jurisdiction),
      };
      describe(`calculation ${doc.jurisdiction}`, () => {
        for (const [id, claim] of Object.entries(doc.claims)) {
          it(`${id} is proven`, () =>
            proveClaim(id, claim, context, `${doc.jurisdiction} (calculation)`));
        }
        it("fails the gate when the rule data drifts from a claim", () => {
          const drifted = {
            calculation: {
              ...context.calculation,
              rules: context.calculation?.rules.map((r) => ({ ...r, includes: "goods_only" })),
            },
          };
          const fact = Object.entries(doc.claims).find(([, c]) => c.kind === "fact");
          expect(fact).toBeDefined();
          if (!fact) return;
          expect(() => proveClaim(fact[0], fact[1], drifted, "")).toThrow();
        });
      });
    }
  });

  it("loads every calculation evidence document", () => {
    expect(Object.keys(CALCULATION_EVIDENCE).sort()).toEqual(
      calculationDocs.map((d) => d.jurisdiction).sort(),
    );
  });

  it("resolves Swiss Fedlex pinpoints to the article, paragraph and letter they name", () => {
    const at = (pinpoint: string, quote: string) =>
      quoteInPinpoint(
        visibleSnapshot("ch-mwstg"),
        pinpoint,
        quote,
        archived("ch-mwstg").html,
        "CH",
      );
    const b = "die Kosten für das Befördern oder Versenden";
    expect(at("Art. 54 Abs. 3 Bst. b", b)).toBe(true);
    expect(at("Art. 54 Abs. 3", b)).toBe(true);
    expect(at("Art. 54", b)).toBe(true);
    expect(at("Art. 54 Abs. 3 Bst. a", b)).toBe(false);
    expect(at("Art. 54 Abs. 2", b)).toBe(false);
    expect(at("Art. 53", b)).toBe(false);
    expect(
      at("Art. 54 Abs. 3 Bst. a", "die ausserhalb des Inlands sowie aufgrund der Einfuhr"),
    ).toBe(true);
    expect(at("§ 54", b)).toBe(null);
  });

  it("loads every tariff evidence document", () => {
    expect(Object.keys(TARIFF_EVIDENCE).sort()).toEqual(
      tariffDocs.map((d) => d.jurisdiction).sort(),
    );
  });

  for (const doc of tariffDocs) {
    // A country's customs rules outside the tariff (its low-value duty relief) are claimed in its
    // tariff evidence too, bound in the country rule of the same code.
    const context = {
      tariff: tariffs[doc.jurisdiction],
      // Calculation rules of the jurisdiction (rules/calculation) whose parameters are customs law.
      calculation: calculationFiles.find((f) => f.jurisdiction === doc.jurisdiction),
      ...(doc.jurisdiction === "US" && { ch99 }),
      ...(overlay.countries[doc.jurisdiction] && { country: overlay.countries[doc.jurisdiction] }),
    };
    const entries = Object.entries(doc.claims) as [string, Claim][];
    describe(`tariff ${doc.jurisdiction}`, () => {
      it("binds every served value of the covered entries to a claim, or omits it with a reason", () => {
        const required = requiredTariffPaths(
          doc.covers,
          context.tariff,
          doc.jurisdiction === "US" ? ch99 : undefined,
        );
        const bound = new Set(entries.flatMap(([, c]) => c.binds.map((b) => b.path)));
        const omitted = doc.omitted.map((o) => o.path);
        for (const path of required) {
          const ok = bound.has(path) || omitted.some((o) => path === o || path.startsWith(`${o}.`));
          expect(ok, `${doc.jurisdiction}: ${path} is neither claimed nor omitted`).toBe(true);
        }
      });

      it("fails the gate for reviewers' mutations of rates, codes, lists and archives", () => {
        const fails = (id: string, claim: Claim, ctx: unknown = context) => {
          try {
            proveClaim(id, claim, ctx, "");
            return false;
          } catch {
            return true;
          }
        };
        const mfn = entries.find(([id]) => id.endsWith(".900410.mfn")) as [string, Claim];
        expect(fails(...mfn)).toBe(false);
        // The rate shown is changed.
        const [id, claim] = mfn;
        const rate = String(claim.binds[0]?.equals);
        expect(fails(id, { ...claim, display: claim.display.replace(`${rate}%`, "4.5%") })).toBe(
          true,
        );
        // The data drifts from the claim.
        const drifted = structuredClone(context);
        drifted.tariff.entries["900410"].mfnRatePct = 4.5;
        expect(fails(id, claim, drifted)).toBe(true);
        // A quote no longer verbatim.
        const [ref] = claim.evidence;
        const edited = { ...ref, quote: (ref?.quote ?? "").replace(rate, "4.5") } as EvidenceRef;
        expect(fails(id, { ...claim, evidence: [edited] })).toBe(true);
        // A national code not in the archive.
        const codes = entries.find(([i]) => i.includes(".900410.code")) as [string, Claim];
        const bad = codes[1].binds.map((b) => ({
          ...b,
          equals: `${String(b.equals).slice(0, 9)}7`,
        }));
        expect(fails(codes[0], { ...codes[1], binds: bad })).toBe(true);
        if (doc.jurisdiction === "US") {
          // A listed value in an absence section.
          const scope = doc.claims["US.n52.scope"] as Claim;
          const listed = {
            ...scope,
            absences: scope.absences.map((x) => ({ ...x, values: [...x.values, "9018.11.60"] })),
          };
          expect(absenceProblems("US.n52.scope", listed).join()).toMatch(/9018\.11\.60" is listed/);
          // All-in proven only by its own heading.
          const ch = doc.claims["US.us-301-n52-ch"] as Claim;
          const add = {
            ...ch,
            binds: ch.binds.map((b) =>
              b.path.endsWith(".stackMode") ? { ...b, equals: "add" } : b,
            ),
          };
          expect(fails("US.us-301-n52-ch", add)).toBe(true);
        }
        if (doc.jurisdiction === "EU") {
          // A TARIC frame archived for another goods code.
          const s = sources["eu-taric-9004101000"] as EvidenceSource;
          const snap = captures.snapshots[s.id] as CapturesManifest["snapshots"][string];
          const other = {
            ...captures,
            snapshots: {
              ...captures.snapshots,
              [s.id]: {
                ...snap,
                finalUrl: snap.finalUrl.replace("Taric=9004101000", "Taric=9004109100"),
              },
            },
          };
          expect(versionProblems(s.id, s, other).join()).toMatch(/not for goods code/);
        }
      });

      for (const [id, claim] of entries) {
        it(`${id} is proven`, () => proveClaim(id, claim, context, `--tariff ${doc.jurisdiction}`));
      }
    });
  }
  it("resolves US pinpoints: CFR paragraphs, Federal Register pages and web-page sections", () => {
    // eCFR renders designations in their own elements ("( c )"); references read "(d)(2)".
    const cfr =
      "§ 801.410 Use of lenses. ( a ) Findings. ( c ) ( 1 ) Must be fitted, see paragraph (d)(2). " +
      "( 2 ) Option of glass. ( 3 ) Each glass lens tested. ( d ) ( 1 ) Referee test. " +
      "( i ) Letter i or roman i. ( ii ) Roman ii. ( e ) Records for 3 years. " +
      "[ 41 FR 6896 , Feb. 13, 1976]";
    expect(quoteInPinpoint(cfr, "s 801.410(c)(1)", "Must be fitted, see paragraph (d)(2).")).toBe(
      true,
    );
    expect(quoteInPinpoint(cfr, "s 801.410(c)(2)", "Must be fitted")).toBe(false);
    expect(quoteInPinpoint(cfr, "s 801.410(c)", "Each glass lens tested.")).toBe(true);
    expect(quoteInPinpoint(cfr, "s 801.410(d)", "Each glass lens tested.")).toBe(false);
    expect(quoteInPinpoint(cfr, "s 801.410(e)", "Records for 3 years.")).toBe(true);
    expect(quoteInPinpoint(cfr, "s 801.410(e)", "41 FR 6896")).toBe(false);
    expect(quoteInPinpoint(cfr, "s 801.410(d)(1)(i)", "Roman ii.")).toBe(false);
    expect(quoteInPinpoint(cfr, "s 801.411(c)(1)", "Must be fitted")).toBe(false);

    const fr =
      "[Federal Register Volume 91 ] [Pages 48134-48142] Intro text. [[Page 48135]] " +
      "Fee table here. [[Page 48136]] Next page.";
    expect(quoteInPinpoint(fr, "48134", "Intro text.")).toBe(true);
    expect(quoteInPinpoint(fr, "48135", "Fee table here.")).toBe(true);
    expect(quoteInPinpoint(fr, "48135", "Next page.")).toBe(false);
    expect(quoteInPinpoint("no page markers", "48135", "no page")).toBe(null);

    const web = "Menu Registration Register here. United States Agent Name an agent. Labeling";
    const webHtml =
      "<h2>Registration</h2><p>Register here.</p><h2>United States Agent</h2><p>Name an agent.</p><h2>Labeling</h2>";
    expect(quoteInPinpoint(web, "section ‘United States Agent’", "Name an agent.", webHtml)).toBe(
      true,
    );
    expect(quoteInPinpoint(web, "section ‘Registration’", "Name an agent.", webHtml)).toBe(false);
    expect(quoteInPinpoint(web, "section ‘Registration’", "Register here.")).toBe(null);
    // A table of contents repeats the headings first; the section is the one in the body.
    const withToc = `Contents Registration United States Agent ${web}`;
    expect(
      quoteInPinpoint(withToc, "section ‘United States Agent’", "Name an agent.", webHtml),
    ).toBe(true);
    expect(quoteInPinpoint(withToc, "section ‘Registration’", "Name an agent.", webHtml)).toBe(
      false,
    );
    expect(
      htmlHeadings(
        '<h2 class="x">United <em>States</em> Agent</h2><p>t <strong>bold</strong></p>' +
          "<p><strong>Labeling</strong></p><h3>Importing</h3>" +
          '<p><a class="ck-anchor" id="x"></a><strong>Anchored?</strong></p>',
      ),
    ).toEqual(["United States Agent", "Labeling", "Importing", "Anchored?"]);
  });

  for (const doc of guides) {
    const context = { fdaEyewear };
    const order = guideClaimOrder(doc);
    const tables = doc.sections.flatMap((sec) =>
      sec.blocks.flatMap((b) => ("table" in b ? [{ ...b.table, notes: [] }] : [])),
    );

    describe(`guide ${doc.slug}`, () => {
      it("renders only defined claims and defines no unused ones", () => {
        for (const id of order) expect(doc.claims[id], `undefined claim ${id}`).toBeDefined();
        const used = new Set(order);
        for (const id of Object.keys(doc.claims)) {
          expect(used.has(id), `claim ${id} is never displayed`).toBe(true);
        }
        for (const t of tables) {
          for (const row of t.rows) expect(row.length, `${t.id} row width`).toBe(t.columns.length);
        }
      });

      it("names in each heading only CFR sections that a claim under it pinpoints", () => {
        for (const sec of doc.sections) {
          const ids = sec.blocks.flatMap((b) =>
            "claim" in b ? [b.claim] : "table" in b ? b.table.rows.flat() : [],
          );
          const pinpoints = ids.flatMap(
            (id) => doc.claims[id]?.evidence.map((e) => `${e.sourceId} ${e.pinpoint}`) ?? [],
          );
          const titles = [
            sec.title,
            ...tables.filter((t) => ids.includes(t.rows[0]?.[0] ?? "")).map((t) => t.title),
          ];
          for (const cited of titles.flatMap(headingCfrCitations)) {
            const re = cited.includes(".")
              ? new RegExp(` s ${cited.replace(".", "\\.")}(?![\\d])`)
              : new RegExp(` s ${cited}\\.\\d`);
            expect(
              pinpoints.some((p) => re.test(` ${p.split(" ").slice(1).join(" ")}`)),
              `${sec.id}: heading cites 21 CFR ${cited} but no claim under it pinpoints it`,
            ).toBe(true);
          }
        }
      });

      it("states no law in its open questions, and links each to displayed facts", () => {
        for (const q of guideOpenQuestions(doc)) {
          for (const id of q.about) {
            expect(order.includes(id), `${q.section}: open question links undisplayed ${id}`).toBe(
              true,
            );
            expect(doc.claims[id]?.kind, `${q.section}: ${id}`).toBe("fact");
          }
        }
        // Reviewers' injections: a fact, a reason clause, a value, and a note with no claims.
        const block = (text: string, about = ["reg.foreign"]) =>
          GuideBlockSchema.safeParse({ open: { text, about } }).success;
        expect(block("Foreign resellers never need to register with FDA.")).toBe(false);
        expect(
          block(
            "The cited sources do not say whether resellers register, because foreign resellers never need to.",
          ),
        ).toBe(false);
        expect(block("The cited sources do not say whether the fee is $13,785.")).toBe(false);
        expect(block("The cited sources do not say whether a reseller registers.", [])).toBe(false);
        expect(block("The cited sources do not say whether a reseller registers.")).toBe(true);
      });

      it("derives every enum cell from its data", () => {
        expect(
          displayProblems({ tables, claims: doc.claims }, (p) => resolvePath(context, p)),
        ).toEqual([]);
      });

      it("fails the build for reviewers' display mutations", () => {
        if (doc.slug !== "us-fda-eyewear") return;
        const resolve = (p: string) => resolvePath(context, p);
        const enumMutations: [string, string, string][] = [
          ["cls.frame.class", "Class I", "Class II"],
          ["cls.sun.510k", "Exempt, subject to § 886.9", "Required"],
        ];
        for (const [id, from, to] of enumMutations) {
          const claim = doc.claims[id];
          expect(claim?.display, id).toBe(from);
          if (!claim) continue;
          const mutated = { tables, claims: { ...doc.claims, [id]: { ...claim, display: to } } };
          expect(
            displayProblems(mutated, resolve).some((m) => m.startsWith(id)),
            `${id}: "${from}" -> "${to}" passes`,
          ).toBe(true);
        }
        const numberMutations: [string, string, string][] = [
          ["imp.test", "50 inches", "60 inches"],
          ["imp.records.sale", "3 years", "2 years"],
          ["reg.fee", "$13,785", "$13,875"],
          ["reg.timing", "30 days", "90 days"],
          // Dates: the same day number and year in another month, and swapped endpoints.
          ["chg.fior", "January 5, 2027", "February 5, 2027"],
          ["ent.mail", "January 20, 2027", "July 20, 2027"],
          ["chg.qmsr", "February 2, 2026", "December 2, 2026"],
          [
            "reg.fee",
            "October 1, 2026, through September 30, 2027",
            "September 30, 2026, through October 1, 2027",
          ],
          ["reg.timing", "October 1 and December 31", "October 1 and December 30"],
        ];
        for (const [id, from, to] of numberMutations) {
          const claim = doc.claims[id];
          expect(claim?.display, id).toContain(from);
          if (!claim) continue;
          const quotes = claim.evidence.map((e) => normalizeText(e.quote)).join(" \u0000 ");
          expect(unquotedNumbers(claim.display.replace(from, to), quotes), id).not.toEqual([]);
        }
      });

      for (const id of order) {
        const claim = doc.claims[id];
        if (!claim) continue;
        it(`${id} is proven`, () => {
          expectBindsHold(id, claim, (p) => resolvePath(context, p));
          expectProven(id, claim, doc.slug);
        });
      }
    });
  }

  it("requires screenshots for PDF sources and enforces PDF page boundaries", async () => {
    const order = sources["il-vat-order-2024"];
    expect(order?.format).toBe("pdf");
    expect(() => EvidenceSourceSchema.parse({ ...order, screenshot: false })).toThrow(/screenshot/);
    const ilDoc = countries.find((c) => c.country === "IL");
    const ref = ilDoc?.claims["IL.vat.standard.rate"]?.evidence[0];
    expect(ref?.sourceId).toBe("il-vat-order-2024");
    if (ref) {
      expect(inPinpoint(ref.sourceId, ref.pinpoint, ref.quote)).toBe(true);
      expect(inPinpoint(ref.sourceId, "ss 1–2 (p 99)", ref.quote)).toBeNull();
      // Moving the operative order off page 2 onto page 1 must fail `ss 1–2 (p 2)`.
      const movedOffPage2 = `[[PAGE 1]] ${ref.quote} [[PAGE 2]] 1 . תוכן אחר 2 . סוף`;
      expect(quoteInPinpoint(movedOffPage2, ref.pinpoint, ref.quote)).toBe(false);
      expect(
        quoteInPinpoint(`[[PAGE 1]] ${ref.quote} [[PAGE 2]] הקדמה`, ref.pinpoint, ref.quote),
      ).toBeNull();
      // Sub-item emphasis bounds: emphasizing `" 18% "` must align with actual PDF glyph widths
      // with zero overlap between adjacent rects, and never color the adjacent Hebrew word `יבוא`.
      const snap = captures.snapshots[ref.sourceId];
      expect(snap).toBeDefined();
      if (snap) {
        const pdfBytes = gunzipSync(readFileSync(resolve(ROOT, snap.path)));
        const firstEm = ref.emphasis[0] ?? "";
        const located = await pdfQuoteRects(pdfBytes, 2, ref.quote, [firstEm], 2, ref.pinpoint);
        expect(located).not.toBeNull();
        const emRects = (located?.rects ?? []).filter((r) => r.emphasis);
        const emLine = (located?.rects ?? [])
          .filter((r) => Math.abs(r.top - (emRects[0]?.top ?? 0)) < 5)
          .sort((a, b) => a.left - b.left);
        // Every consecutive rect on the line must be non-overlapping (right_i <= left_{i+1}).
        for (let i = 0; i < emLine.length - 1; i++) {
          const cur = emLine[i];
          const next = emLine[i + 1];
          if (cur && next) {
            expect(cur.left + cur.width).toBeLessThanOrEqual(next.left + 0.01);
          }
        }
        const emLeft = Math.min(...emRects.map((r) => r.left));
        const emRight = Math.max(...emRects.map((r) => r.left + r.width));
        // Measured PDF bounds at scale 2 for `."18%"` (`506.60..556.22`, width `49.62`),
        // immediately followed to the right by non-emphasized `יבוא` starting at `556.22`.
        expect(emLeft).toBeCloseTo(506.6, 1);
        expect(emRight).toBeCloseTo(556.22, 1);
        const nonEmRight = emLine.find((r) => !r.emphasis);
        expect(nonEmRight?.left).toBeCloseTo(556.22, 1);
        expect(nonEmRight?.width).toBeCloseTo(50.38, 1);
      }
      // Proportional-font + TJ kerning placement checks: in Helvetica at x=20, 20pt (`W`=944, `i`=222),
      // emphasizing `iiii` starts at x=38.88 (plain Tj) and x=40.88 (with -100 TJ = +2px after `W`),
      // with width 17.76 in both cases.
      const buildHelvPdf = (stream: string) => {
        const objs = [
          "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
          "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
          "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R /F2 6 0 R >> >> /Contents 5 0 R >> endobj\n",
          "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
          `5 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`,
          "6 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier >> endobj\n",
        ];
        let pdfOut = "%PDF-1.4\n";
        const offsets: number[] = [0];
        for (const o of objs) {
          offsets.push(pdfOut.length);
          pdfOut += o;
        }
        const xref = pdfOut.length;
        pdfOut += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
        for (let i = 1; i < offsets.length; i++) {
          pdfOut += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
        }
        pdfOut += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
        return new TextEncoder().encode(pdfOut);
      };
      const plainGlyphs = await pdfQuoteRects(
        buildHelvPdf("BT /F1 20 Tf 20 100 Td (Wiiii) Tj ET"),
        1,
        "Wiiii",
        ["iiii"],
        1,
      );
      const emPlain = plainGlyphs?.rects.find((r) => r.emphasis);
      expect(emPlain?.left).toBeCloseTo(38.88, 1);
      expect(emPlain?.width).toBeCloseTo(17.76, 1);
      const tjGlyphs = await pdfQuoteRects(
        buildHelvPdf("BT /F1 20 Tf 20 100 Td [(W) -100 (iiii)] TJ ET"),
        1,
        "Wiiii",
        ["iiii"],
        1,
      );
      const emTj = tjGlyphs?.rects.find((r) => r.emphasis);
      expect(emTj?.left).toBeCloseTo(40.88, 1);
      expect(emTj?.width).toBeCloseTo(17.76, 1);
      // Repeated text in the same font with different spacing: selecting the second occurrence must
      // use the second occurrence's TJ geometry (left=40.88, width=17.76), not the first's.
      const repeatedGlyphs = await pdfQuoteRects(
        buildHelvPdf(
          "BT /F1 20 Tf 20 140 Td (Wiiii) Tj 0 -40 Td [(W) -100 (iiii)] TJ 0 -25 Td (second) Tj ET",
        ),
        1,
        "Wiiii second",
        ["iiii"],
        1,
      );
      const emRepeated = repeatedGlyphs?.rects.find((r) => r.emphasis);
      expect(emRepeated?.left).toBeCloseTo(40.88, 1);
      expect(emRepeated?.width).toBeCloseTo(17.76, 1);
      // Graphics-state q/Q font restore: temporary Courier inside q...Q must restore Helvetica
      // after Q so the subsequent TJ run is tagged with Helvetica and keeps exact TJ bounds.
      const qRestoreGlyphs = await pdfQuoteRects(
        buildHelvPdf(
          "BT /F1 20 Tf 20 160 Td (Wiiii) Tj ET q BT /F2 20 Tf 20 130 Td (courier) Tj ET Q BT 20 100 Td [(W) -100 (iiii)] TJ 0 -25 Td (after) Tj ET",
        ),
        1,
        "Wiiii after",
        ["iiii"],
        1,
      );
      const emQRestore = qRestoreGlyphs?.rects.find((r) => r.emphasis);
      expect(emQRestore?.left).toBeCloseTo(40.88, 1);
      expect(emQRestore?.width).toBeCloseTo(17.76, 1);
      // Pinpoint-scoped PDF highlight: when `Wiiii` appears in section 1 and section 2 on the same
      // page, citing `ss 2–3 (p 1)` must highlight section 2 (y=80 -> top=100), not section 1.
      const pinpointScoped = await pdfQuoteRects(
        buildHelvPdf(
          "BT /F1 20 Tf 20 160 Td (1 . other Wiiii) Tj 0 -40 Td (2 . other) Tj 0 -40 Td (Wiiii) Tj ET",
        ),
        1,
        "Wiiii",
        ["iiii"],
        1,
        "ss 2–3 (p 1)",
      );
      const emScoped = pinpointScoped?.rects.find((r) => r.emphasis);
      expect(emScoped?.top).toBeCloseTo(100, 1);
      expect(emScoped?.left).toBeCloseTo(38.88, 1);
      expect(emScoped?.width).toBeCloseTo(17.76, 1);
    }
    const vatBaseRef = ilDoc?.claims["IL.vat.base"]?.evidence[0];
    expect(vatBaseRef?.sourceId).toBe("il-vat-law-1975");
    if (vatBaseRef) {
      expect(inPinpoint(vatBaseRef.sourceId, vatBaseRef.pinpoint, vatBaseRef.quote)).toBe(true);
      const movedOffPage5 = `[[PAGE 5]] 11 . ( א ) תוכן אחר 11 א . [[PAGE 6]] ${vatBaseRef.quote}`;
      expect(quoteInPinpoint(movedOffPage5, vatBaseRef.pinpoint, vatBaseRef.quote)).toBe(false);
    }
  });

  it("check-claim-marks rejects uncited values, drifted claim text, swapped footnotes or ref ids, data-href/data-id, and broken links", () => {
    const ilDoc = COUNTRY_EVIDENCE.IL;
    expect(ilDoc).toBeDefined();
    if (!ilDoc) return;
    const longD = (iso: string) =>
      new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      });
    const renderPage = (iso2: string) => {
      const doc = COUNTRY_EVIDENCE[iso2];
      if (!doc) throw new Error(`missing ${iso2}`);
      const { footnotes: expList, claimNotes: expNotes } = expectedFootnotes(iso2);
      const supFor = (id: string) => {
        const cl = doc.claims[id];
        if (cl?.kind === "policy") {
          return `<sup data-marks-for="${id}" data-marks-kind="policy"><a href="#policy">[P]</a></sup>`;
        }
        const links = (expNotes.get(id) ?? [])
          .map((n) => `<a href="#ref-${n}">[${n}]</a>`)
          .join("");
        return `<sup data-marks-for="${id}" data-marks-kind="fact">${links}</sup>`;
      };
      const tableIds = new Set(doc.tables.flatMap((t) => t.rows.flat()));
      const noteIds = new Set(doc.tables.flatMap((t) => t.notes));
      const cards = doc.cards
        .map((c) => {
          const cl = doc.claims[c.claim];
          const idAttr =
            tableIds.has(c.claim) || noteIds.has(c.claim) ? "" : ` id="claim-${c.claim}"`;
          return `<div${idAttr}><p data-claim="${c.claim}">${cl?.display ?? ""}${supFor(c.claim)}</p></div>`;
        })
        .join("");
      const tables = doc.tables
        .map((t) => {
          const rows = t.rows
            .map(
              (r) =>
                `<tr>${r
                  .map((id) => {
                    const cl = doc.claims[id];
                    return `<td id="claim-${id}" data-claim="${id}">${cl?.display ?? ""}${supFor(id)}</td>`;
                  })
                  .join("")}</tr>`,
            )
            .join("");
          const notes = t.notes
            .map((id) => {
              const cl = doc.claims[id];
              const idAttr = tableIds.has(id) ? "" : ` id="claim-${id}"`;
              return `<p${idAttr} data-claim="${id}">${cl?.display ?? ""}${supFor(id)}</p>`;
            })
            .join("");
          return `<table><tbody>${rows}</tbody></table>${notes}`;
        })
        .join("");
      const refItems = expList
        .map(({ num, ref, claimLabels }) => {
          const src = sources[ref.sourceId];
          const snap = captures.snapshots[ref.sourceId];
          if (!src || !snap) throw new Error(`missing source/snap ${ref.sourceId}`);
          const primaryHref =
            src.format === "pdf"
              ? (captures.images[evidenceKey(ref)]?.path.replace(/^apps\/web\/public/, "") ?? "")
              : viewerPath(ref);
          const primaryLabel =
            src.format === "pdf"
              ? "View the highlighted excerpt from the archived PDF"
              : "View the quote highlighted in the archived copy";
          const corrigendaHtml = src.correctedBy
            .map((corr) => {
              const cs = sources[corr.sourceId];
              const csnap = captures.snapshots[corr.sourceId];
              if (!cs || !csnap) throw new Error(`missing corr ${corr.sourceId}`);
              return `<div><p>Corrected by ${cs.oscola}, ${corr.pinpoint} &lt;<a href="${cs.url}">${cs.url}</a>&gt; accessed ${longD(csnap.fetchedAt)}:</p><blockquote>&ldquo;${corr.quote}&rdquo; (emphasis added)</blockquote><a href="${viewerPath(corr)}">View the correction highlighted in the archived copy (SHA-256 ${csnap.sha256.slice(0, 16)}…)</a></div>`;
            })
            .join("");
          const transHtml = ref.translation
            ? `<p>&ldquo;${ref.translation}&rdquo; (author's translation)</p>`
            : "";
          const supportsHtml = claimLabels
            .map((l) => `<li><span>${l}</span> Suggest a correction</li>`)
            .join("");
          return `<li id="ref-${num}"><p>[${num}] ${src.oscola}, ${ref.pinpoint} &lt;<a href="${src.url}">${src.url}</a>&gt; accessed ${longD(snap.fetchedAt)}.</p><p>Version: ${src.versionInForce}.</p>${corrigendaHtml}<blockquote>&ldquo;${ref.quote}&rdquo; (emphasis added)</blockquote>${transHtml}<p><a href="${primaryHref}">${primaryLabel}</a><span>fetched ${longD(snap.fetchedAt)}, SHA-256 <a href="${archivePath(snap.sha256, src.format)}">${snap.sha256.slice(0, 16)}…</a></span></p><div><p>Supports:</p><ul>${supportsHtml}</ul></div></li>`;
        })
        .join("");
      const policyItems = Object.values(doc.claims)
        .filter((c) => c.kind === "policy")
        .map((c) => `<li><span>${c.label} — ${c.policyNote ?? ""}</span> Suggest a correction</li>`)
        .join("");
      const omittedHtml =
        doc.omitted.length > 0
          ? `<div><p>Not shown on this page</p><ul>${doc.omitted.map((o) => `<li>${o.label}</li>`).join("")}</ul></div>`
          : "";
      const titleName = iso2 === "AT" ? "Austria" : "Israel";
      return `<main><header><h1>${titleName}</h1></header>${cards}${tables}<section id="references"><ol>${refItems}</ol><div id="policy"><p>[P] Muchas Bananas policy, not law</p><ul>${policyItems}</ul></div>${omittedHtml}</section></main>`;
    };
    const valid = renderPage("IL");
    const validAt = renderPage("AT");
    expect(claimMarkProblems(valid, "IL")).toEqual([]);
    expect(claimMarkProblems(validAt, "AT")).toEqual([]);

    // Mutation 1: cited value drifted from claim.display (18% -> 12%).
    const withDriftedClaim = valid.replace(
      'data-claim="IL.vat.standard.rate">18%',
      'data-claim="IL.vat.standard.rate">12%',
    );
    expect(claimMarkProblems(withDriftedClaim, "IL").join("\n")).toMatch(
      /does not match claim\.display/,
    );

    // Mutation 2: uncited duty rate added (including `12 %` and HTML entity `12&nbsp;%`).
    const withUncitedTd = valid.replace("</tbody>", "<tr><td>12%</td></tr></tbody>");
    expect(claimMarkProblems(withUncitedTd, "IL").join("\n")).toMatch(/without data-claim|uncited/);
    const withNbspRate = valid.replace(
      '<section id="references">',
      '<p>Duty rate: 12&nbsp;%</p><section id="references">',
    );
    expect(claimMarkProblems(withNbspRate, "IL").join("\n")).toMatch(/uncited value "12 %"/);

    // Mutation 3: swapped VAT-rate footnote to an unrelated reference on the same page.
    const withSwappedRef = valid.replace(
      'data-marks-for="IL.vat.standard.rate" data-marks-kind="fact"><a href="#ref-1">[1]</a><a href="#ref-2">[2]</a>',
      'data-marks-for="IL.vat.standard.rate" data-marks-kind="fact"><a href="#ref-3">[3]</a>',
    );
    expect(claimMarkProblems(withSwappedRef, "IL").join("\n")).toMatch(
      /footnote targets \[ref-3\] do not match expected/,
    );

    // Mutation 4: swapped id="ref-1" and id="ref-2" in #references so links resolve to wrong evidence.
    const withSwappedIds = valid
      .replace('id="ref-1"', 'id="ref-TMP"')
      .replace('id="ref-2"', 'id="ref-1"')
      .replace('id="ref-TMP"', 'id="ref-2"');
    expect(claimMarkProblems(withSwappedIds, "IL").join("\n")).toMatch(
      /does not contain expected pinpoint/,
    );

    // Mutation 5: inline href replaced with data-href so link is not clickable.
    const withDataHref = valid.replace('href="#ref-1"', 'data-href="#ref-1"');
    expect(claimMarkProblems(withDataHref, "IL").join("\n")).toMatch(
      /do not match expected|without a footnote/,
    );

    // Mutation 6: broken footnote target (#ref-999) as a standalone superscript.
    const withStandaloneRef = valid.replace(
      '<section id="references">',
      '<sup><a href="#ref-999">[999]</a></sup><section id="references">',
    );
    expect(claimMarkProblems(withStandaloneRef, "IL").join("\n")).toMatch(
      /#ref-999 has no matching reference/,
    );

    // Mutation 7: note anchor changed from `id=` to `data-id=`.
    const withDataIdAnchor = valid.replace(
      'id="claim-IL.lv.engineLimitation"',
      'data-id="claim-IL.lv.engineLimitation"',
    );
    expect(claimMarkProblems(withDataIdAnchor, "IL").join("\n")).toMatch(
      /expected 1 #claim-IL\.lv\.engineLimitation anchor, found 0/,
    );

    // Mutation 8: footnote <a> replaced with non-anchor <span href="#ref-1">.
    const withNonAnchorRef = valid.replace(
      '<a href="#ref-1">[1]</a>',
      '<span href="#ref-1">[1]</span>',
    );
    expect(claimMarkProblems(withNonAnchorRef, "IL").join("\n")).toMatch(/non-<a> element <span>/);

    // Mutation 9: uncited legal prose with no numbers added outside data-claim (body, header, #references).
    const withUncitedProse = valid.replace(
      '<section id="references">',
      '<p>Electronic cigarettes are exempt from VAT.</p><section id="references">',
    );
    expect(claimMarkProblems(withUncitedProse, "IL").join("\n")).toMatch(
      /uncited prose outside data-claim/,
    );
    const withUncitedDiv = valid.replace(
      '<section id="references">',
      '<div>Electronic cigarettes are exempt from VAT.</div><section id="references">',
    );
    expect(claimMarkProblems(withUncitedDiv, "IL").join("\n")).toMatch(
      /uncited text outside data-claim/,
    );
    const withUncitedInHeader = valid.replace(
      "</header>",
      "<p>Electronic cigarettes are exempt from VAT.</p></header>",
    );
    expect(claimMarkProblems(withUncitedInHeader, "IL").join("\n")).toMatch(
      /uncited prose in country header/,
    );
    const withUncitedInRefs = valid.replace(
      '<section id="references">',
      '<section id="references"><p>Electronic cigarettes are exempt from VAT.</p>',
    );
    expect(claimMarkProblems(withUncitedInRefs, "IL").join("\n")).toMatch(
      /uncited prose in #references/,
    );
    const withUncitedInRefLi = valid.replace(
      '<li id="ref-1">',
      '<li id="ref-1"><p>Electronic cigarettes are exempt from VAT.</p>',
    );
    expect(claimMarkProblems(withUncitedInRefLi, "IL").join("\n")).toMatch(
      /uncited prose in #ref-1/,
    );

    // Mutation 10: duplicate href attribute where the browser uses the broken first href.
    const withDuplicateHref = valid.replace(
      '<a href="#ref-1">',
      '<a href="#broken" href="#ref-1">',
    );
    expect(claimMarkProblems(withDuplicateHref, "IL").join("\n")).toMatch(
      /invalid href "#broken"|do not match expected/,
    );

    // Mutation 11: uncited text directly inside #ref-1, in a div there, appended to blockquote, or in <pre>.
    const withTextInRef = valid.replace(
      '<li id="ref-1">',
      '<li id="ref-1">Electronic cigarettes are exempt from VAT. ',
    );
    expect(claimMarkProblems(withTextInRef, "IL").join("\n")).toMatch(/uncited text in #ref-1/);
    const withDivInRef = valid.replace(
      '<li id="ref-1">',
      '<li id="ref-1"><div>Electronic cigarettes are exempt from VAT.</div>',
    );
    expect(claimMarkProblems(withDivInRef, "IL").join("\n")).toMatch(/uncited div in #ref-1/);
    const withAppendedQuote = valid.replace(
      "</blockquote>",
      " Electronic cigarettes are exempt from VAT.</blockquote>",
    );
    expect(claimMarkProblems(withAppendedQuote, "IL").join("\n")).toMatch(
      /blockquote does not match expected verbatim quote/,
    );
    const withUncitedPre = valid.replace(
      '<section id="references">',
      '<pre>Electronic cigarettes are exempt from VAT.</pre><section id="references">',
    );
    expect(claimMarkProblems(withUncitedPre, "IL").join("\n")).toMatch(/uncited prose in <pre>/);

    // Mutation 12: uncited prose in citation paragraph, word-boundary typo, swapped citation href,
    // deleted citation/link paragraphs, bare text in Supports/#policy lists, and spoofed AT corrigendum.
    const { footnotes: expectedList } = expectedFootnotes("IL");
    const ref1 = expectedList[0];
    const src1 = ref1 ? sources[ref1.ref.sourceId] : undefined;
    const snap1 = ref1 ? captures.snapshots[ref1.ref.sourceId] : undefined;
    if (ref1 && src1 && snap1) {
      const accDate = longD(snap1.fetchedAt);
      const withExtraInCite = valid.replace(
        `accessed ${accDate}.</p>`,
        `Electronic cigarettes are exempt from VAT. accessed ${accDate}.</p>`,
      );
      expect(claimMarkProblems(withExtraInCite, "IL").join("\n")).toMatch(
        /uncited prose in #ref-1/,
      );
      const withSplitWord = valid.replace(`accessed ${accDate}.</p>`, `acces sed ${accDate}.</p>`);
      expect(claimMarkProblems(withSplitWord, "IL").join("\n")).toMatch(/uncited prose in #ref-1/);
      const withBadCiteHref = valid.replace(
        `href="${src1.url}"`,
        'href="https://example.invalid/spoof"',
      );
      expect(claimMarkProblems(withBadCiteHref, "IL").join("\n")).toMatch(
        /uncited prose in #ref-1/,
      );
      const withMissingCite = valid.replace(
        /<li id="ref-1"><p>\[1\][\s\S]*?<\/p>/,
        '<li id="ref-1">',
      );
      expect(claimMarkProblems(withMissingCite, "IL").join("\n")).toMatch(
        /missing complete citation paragraph/,
      );
      const withBarePinpoint = valid.replace(
        /<li id="ref-1"><p>\[1\][\s\S]*?<\/p>/,
        `<li id="ref-1">${ref1.ref.pinpoint}`,
      );
      expect(claimMarkProblems(withBarePinpoint, "IL").join("\n")).toMatch(
        /uncited text in #ref-1|missing complete citation paragraph/,
      );
      const withMissingLinkLine = valid.replace(
        /<p><a href="[^"]+">View the highlighted excerpt from the archived PDF<\/a>[\s\S]*?<\/p>/,
        "",
      );
      expect(claimMarkProblems(withMissingLinkLine, "IL").join("\n")).toMatch(
        /missing viewer\/archive link paragraph/,
      );
      const withExtraInSupports = valid.replace(
        "</span> Suggest a correction</li>",
        "</span> Electronic cigarettes are exempt from VAT.</li>",
      );
      expect(claimMarkProblems(withExtraInSupports, "IL").join("\n")).toMatch(
        /uncited item in #ref-1 Supports/,
      );
      const withBareTextInSupportsUl = valid.replace(
        "<p>Supports:</p><ul>",
        "<p>Supports:</p><ul>Electronic cigarettes are exempt from VAT.",
      );
      expect(claimMarkProblems(withBareTextInSupportsUl, "IL").join("\n")).toMatch(
        /uncited text in #ref-1 Supports list/,
      );
      const withBareTextInPolicyUl = valid.replace(
        '<div id="policy"><p>[P] Muchas Bananas policy, not law</p><ul>',
        '<div id="policy"><p>[P] Muchas Bananas policy, not law</p><ul>Electronic cigarettes are exempt from VAT.',
      );
      expect(claimMarkProblems(withBareTextInPolicyUl, "IL").join("\n")).toMatch(
        /uncited text in #policy list/,
      );
    }
    const withBadCorr = validAt.replace(
      "Corrected by ",
      "Corrected by Electronic cigarettes are exempt from VAT. ",
    );
    expect(claimMarkProblems(withBadCorr, "AT").join("\n")).toMatch(
      /uncited div in #ref-\d+|missing expected corrigendum/,
    );
    const corrUrl = sources["eu-reg-del-2026-1022-corr"]?.url;
    if (corrUrl) {
      const withSpoofedCorrHref = validAt.replace(
        `href="${corrUrl}"`,
        'href="https://example.invalid/corr"',
      );
      expect(claimMarkProblems(withSpoofedCorrHref, "AT").join("\n")).toMatch(
        /uncited div in #ref-\d+|missing expected corrigendum/,
      );
    }

    // Mutation 13: moving #references outside <main>, removing <main>, duplicate non-<li> id="ref-1"
    // or id="policy", uncited prose after </main>, and word-boundary splits (space, <br>, block)
    // vs accepted inline phrasing splits (<mark>, <ins>).
    const withRefsOutsideMain = valid.replace(
      /(<section id="references">[\s\S]*<\/section>)<\/main>/,
      "</main>$1",
    );
    expect(claimMarkProblems(withRefsOutsideMain, "IL").join("\n")).toMatch(
      /missing #references section inside main content/,
    );
    const withoutMain = valid.replace("<main>", "").replace("</main>", "");
    expect(claimMarkProblems(withoutMain, "IL").join("\n")).toMatch(
      /expected exactly 1 <main> element, found 0/,
    );
    const withShadowRefId = `<div id="ref-1"></div>${valid}`;
    expect(claimMarkProblems(withShadowRefId, "IL").join("\n")).toMatch(
      /expected 1 element with id="ref-1", found 2/,
    );
    const withShadowPolicyId = `<div id="policy"></div>${valid}`;
    expect(claimMarkProblems(withShadowPolicyId, "IL").join("\n")).toMatch(
      /expected at most 1 element with id="policy", found 2/,
    );
    const withProseAfterMain = `${valid}<p>Import VAT is 12%.</p>`;
    expect(claimMarkProblems(withProseAfterMain, "IL").join("\n")).toMatch(
      /unexpected element <p> outside <main>/,
    );
    const withInputAfterMain = `${valid}<input type="button" value="Import VAT is 12%.">`;
    expect(claimMarkProblems(withInputAfterMain, "IL").join("\n")).toMatch(
      /unexpected element <input> outside <main>/,
    );
    const withExtraFooter = `${valid}<footer><p>Docs</p></footer><footer><p>Docs</p></footer>`;
    expect(claimMarkProblems(withExtraFooter, "IL").join("\n")).toMatch(
      /unexpected extra or misplaced site <footer>/,
    );
    const withSplitWordInQuote = valid.replace("בינואר 2025", "בינו אר 2025");
    const splitProblems = claimMarkProblems(withSplitWordInQuote, "IL").join("\n");
    expect(splitProblems).toMatch(/does not contain expected quote/);
    expect(splitProblems).toMatch(/blockquote does not match expected verbatim quote/);
    const withBrInQuote = valid.replace("בינואר 2025", "בינו<br>אר 2025");
    expect(claimMarkProblems(withBrInQuote, "IL").join("\n")).toMatch(
      /blockquote does not match expected verbatim quote/,
    );
    const withBlockInQuote = valid.replace("בינואר 2025", "בינו<div>אר</div> 2025");
    expect(claimMarkProblems(withBlockInQuote, "IL").join("\n")).toMatch(
      /blockquote does not match expected verbatim quote/,
    );
    // Inline phrasing markup (<mark>, <ins>) inside a word must still pass.
    expect(
      claimMarkProblems(valid.replace("בינואר 2025", "בינו<mark>אר</mark> 2025"), "IL"),
    ).toEqual([]);
    expect(claimMarkProblems(valid.replace("בינואר 2025", "בינו<ins>אר</ins> 2025"), "IL")).toEqual(
      [],
    );
    const withSplitWordInCorr = validAt.replace(
      /(Corrected by[\s\S]*?<blockquote>[\s\S]*?)April/,
      "$1Apr il",
    );
    expect(claimMarkProblems(withSplitWordInCorr, "AT").join("\n")).toMatch(
      /uncited div in #ref-\d+|missing expected corrigendum/,
    );

    // Mutation 14: unlisted/form elements inside country header <p>, body heading, <pre>, body
    // outside data-claim (<meter>), data-claim, and #references; plus uncited text or wrong
    // reference label inside footnote marks.
    const withInputInHeaderP = valid.replace(
      "</header>",
      '<p>Israel<input type="button" value="Import VAT is 12%."></p></header>',
    );
    expect(claimMarkProblems(withInputInHeaderP, "IL").join("\n")).toMatch(
      /unexpected element <input> in country header/,
    );
    const withInputInHeading = valid.replace(
      '<section id="references">',
      '<h2>Query via API<input type="button" value="Import VAT is 12%."></h2><section id="references">',
    );
    expect(claimMarkProblems(withInputInHeading, "IL").join("\n")).toMatch(
      /unexpected element <input> in country body/,
    );
    const withInputInPre = valid.replace(
      '<section id="references">',
      '<pre><code>curl https://api.muchasbananas.com/v1/customs/countries/IL</code><input type="button" value="Import VAT is 12%."></pre><section id="references">',
    );
    expect(claimMarkProblems(withInputInPre, "IL").join("\n")).toMatch(
      /unexpected element <input> in <pre>/,
    );
    const withMeterInBody = valid.replace(
      '<section id="references">',
      '<meter value="0.5"></meter><section id="references">',
    );
    expect(claimMarkProblems(withMeterInBody, "IL").join("\n")).toMatch(
      /unexpected element <meter> outside data-claim/,
    );
    const withInputInClaim = valid.replace(
      'data-claim="IL.vat.standard.rate">18%',
      'data-claim="IL.vat.standard.rate">18%<input type="button" value="12%">',
    );
    expect(claimMarkProblems(withInputInClaim, "IL").join("\n")).toMatch(
      /unexpected element <input> in claim IL\.vat\.standard\.rate/,
    );
    const withInputInRefs = valid.replace(
      '<li id="ref-1">',
      '<li id="ref-1"><input type="button" value="12%">',
    );
    expect(claimMarkProblems(withInputInRefs, "IL").join("\n")).toMatch(
      /unexpected element <input> in #references/,
    );
    const withProseInSup = valid.replace(
      'data-marks-for="IL.vat.standard.rate" data-marks-kind="fact"><a href="#ref-1">[1]</a>',
      'data-marks-for="IL.vat.standard.rate" data-marks-kind="fact">Import VAT is 12%. <a href="#ref-1">[1]</a>',
    );
    expect(claimMarkProblems(withProseInSup, "IL").join("\n")).toMatch(
      /unexpected text "Import VAT is 12%\." inside footnote mark/,
    );
    const withWrongSupLabel = valid.replace(
      '<a href="#ref-1">[1]</a>',
      '<a href="#ref-1">[99]</a>',
    );
    expect(claimMarkProblems(withWrongSupLabel, "IL").join("\n")).toMatch(
      /footnote link #ref-1 has label "\[99\]", expected "\[1\]"/,
    );
    const withMeterClaimHost = valid.replace(
      '<p data-claim="IL.vat.standard.rate">',
      '<meter data-claim="IL.vat.standard.rate">',
    );
    expect(claimMarkProblems(withMeterClaimHost, "IL").join("\n")).toMatch(
      /unexpected element <meter> hosting data-claim/,
    );
    const withInlineStyle = valid.replace(
      '<section id="references">',
      "<style>a[href='#ref-1']{font-size:0}</style><section id=\"references\">",
    );
    expect(claimMarkProblems(withInlineStyle, "IL").join("\n")).toMatch(
      /unexpected <style> element on evidenced page/,
    );
    const withSwappedCards = valid.replace(
      /(<div[^>]*><p data-claim="IL\.vat\.standard\.rate">[\s\S]*?<\/p><\/div>)(<div[^>]*><p data-claim="IL\.vat\.base">[\s\S]*?<\/p><\/div>)/,
      "$2$1",
    );
    expect(withSwappedCards).not.toBe(valid);
    expect(claimMarkProblems(withSwappedCards, "IL").join("\n")).toMatch(
      /footnote #ref-3 first appears out of order \(expected #ref-1\)/,
    );
    const withExtraNonAnchorInSup = valid.replace(
      'data-marks-for="IL.vat.standard.rate" data-marks-kind="fact"><a href="#ref-1">[1]</a>',
      'data-marks-for="IL.vat.standard.rate" data-marks-kind="fact"><span>extra</span><a href="#ref-1">[1]</a>',
    );
    expect(claimMarkProblems(withExtraNonAnchorInSup, "IL").join("\n")).toMatch(
      /unexpected element <span> inside footnote mark/,
    );
    const withNestedInAnchor = valid.replace(
      '<a href="#ref-1">[1]</a>',
      '<a href="#ref-1">[1]<span></span></a>',
    );
    expect(claimMarkProblems(withNestedInAnchor, "IL").join("\n")).toMatch(
      /unexpected element <span> inside footnote link/,
    );
    const withDuplicateSup = valid.replace(
      '<sup data-marks-for="IL.vat.standard.rate" data-marks-kind="fact"><a href="#ref-1">[1]</a><a href="#ref-2">[2]</a></sup>',
      '<sup data-marks-for="IL.vat.standard.rate" data-marks-kind="fact"><a href="#ref-1">[1]</a><a href="#ref-2">[2]</a></sup><sup data-marks-for="IL.vat.standard.rate" data-marks-kind="fact"><a href="#ref-1">[1]</a><a href="#ref-2">[2]</a></sup>',
    );
    expect(claimMarkProblems(withDuplicateSup, "IL").join("\n")).toMatch(
      /expected 1 footnote mark, found 2/,
    );
    const withRepeatedLinkInSup = valid.replace(
      '<a href="#ref-1">[1]</a><a href="#ref-2">[2]</a>',
      '<a href="#ref-1">[1]</a><a href="#ref-1">[1]</a><a href="#ref-2">[2]</a>',
    );
    expect(claimMarkProblems(withRepeatedLinkInSup, "IL").join("\n")).toMatch(
      /footnote targets \[ref-1, ref-1, ref-2\] do not match expected/,
    );

    // Mutation 15: <style>/<script> inside <head><template>, hidden/style attributes hiding
    // citations, and stray #ref-N links outside validated claim marks.
    const withTemplateStyleInHead = `<!doctype html><html><head><template><style>a{display:none}</style></template></head><body>${valid}</body></html>`;
    expect(claimMarkProblems(withTemplateStyleInHead, "IL").join("\n")).toMatch(
      /unexpected <style> element on evidenced page/,
    );
    const withHiddenRef = valid.replace('<li id="ref-1">', '<li id="ref-1" hidden>');
    expect(claimMarkProblems(withHiddenRef, "IL").join("\n")).toMatch(
      /forbidden attribute "hidden" on <li>/,
    );
    const withDisplayNoneMark = valid.replace(
      '<a href="#ref-1">[1]</a>',
      '<a href="#ref-1" style="display:none">[1]</a>',
    );
    expect(claimMarkProblems(withDisplayNoneMark, "IL").join("\n")).toMatch(
      /forbidden attribute "style" on <a>/,
    );
    const withHeaderRefLink = valid.replace(
      "<h1>Israel</h1>",
      '<h1>Israel</h1><a href="#ref-3">Israel</a>',
    );
    expect(claimMarkProblems(withHeaderRefLink, "IL").join("\n")).toMatch(
      /#ref-3 link outside a validated claim mark/,
    );

    // Mutation 16: CSS hiding/unreadable classes (full 12x5 matrix across <html>/<body>/<main>/
    // #ref-1/mark links, plus text-[1px] and same-color bg/text), onclick navigation interception,
    // <base href> redirecting #ref-N links, and browser-equivalent stray URLs.
    const hidingClasses = [
      "hidden",
      "hidden!",
      "[&]:hidden",
      "opacity-[0]",
      "sr-only",
      "invisible",
      "collapse",
      "opacity-0",
      "text-transparent",
      "scale-0",
      "w-0",
      "text-[0px]",
    ];
    for (const cls of hidingClasses) {
      const targets: [string, string][] = [
        ["html", `<!doctype html><html class="${cls}"><head></head><body>${valid}</body></html>`],
        ["body", `<!doctype html><html><head></head><body class="${cls}">${valid}</body></html>`],
        ["main", valid.replace("<main>", `<main class="${cls}">`)],
        ["ref", valid.replace('<li id="ref-1">', `<li id="ref-1" class="${cls}">`)],
        [
          "mark",
          valid.replace('<a href="#ref-1">[1]</a>', `<a href="#ref-1" class="${cls}">[1]</a>`),
        ],
      ];
      for (const [where, mutated] of targets) {
        expect(claimMarkProblems(mutated, "IL").join("\n"), `${where} ${cls}`).toMatch(
          /disallowed class/,
        );
      }
    }
    const withTinyRef = valid.replace('<li id="ref-1">', '<li id="ref-1" class="text-[1px]">');
    expect(claimMarkProblems(withTinyRef, "IL").join("\n")).toMatch(
      /disallowed class "text-\[1px\]"/,
    );
    const withSameColorRef = valid.replace(
      '<li id="ref-1">',
      '<li id="ref-1" class="bg-amber-900 text-amber-900">',
    );
    expect(claimMarkProblems(withSameColorRef, "IL").join("\n")).toMatch(/disallowed class/);
    const withOnclickMark = valid.replace(
      '<a href="#ref-1">[1]</a>',
      '<a href="#ref-1" onclick="return false">[1]</a>',
    );
    expect(claimMarkProblems(withOnclickMark, "IL").join("\n")).toMatch(
      /forbidden attribute "onclick" on <a>/,
    );
    const withBaseHref = `<!doctype html><html><head><base href="/customs/countries/at/"></head><body>${valid}</body></html>`;
    expect(claimMarkProblems(withBaseHref, "IL").join("\n")).toMatch(
      /unexpected <base> element on evidenced page/,
    );
    const withArbitraryCss = `<!doctype html><html><head><link rel="stylesheet" href="/review-placeholder.css"></head><body>${valid}</body></html>`;
    expect(claimMarkProblems(withArbitraryCss, "IL").join("\n")).toMatch(
      /unexpected stylesheet link "\/review-placeholder\.css"/,
    );
    const withTwoCss = `<!doctype html><html><head><link rel="stylesheet" href="/_astro/a.css"><link rel="stylesheet" href="/_astro/b.css"></head><body>${valid}</body></html>`;
    expect(claimMarkProblems(withTwoCss, "IL").join("\n")).toMatch(
      /expected at most 1 stylesheet link, found 2/,
    );
    for (const strayHref of [" #ref-3", "#%72ef-3", "./#ref-3", "#%70olicy"]) {
      const mutated = valid.replace(
        "<h1>Israel</h1>",
        `<h1>Israel</h1><a href="${strayHref}">Israel</a>`,
      );
      expect(claimMarkProblems(mutated, "IL").join("\n"), strayHref).toMatch(
        /#(?:ref-3|policy) link outside a validated claim mark/,
      );
    }
  }, 30_000);
});
