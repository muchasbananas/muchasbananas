/**
 * Build-breaking checks for the evidence standard in AGENTS.md. Never weaken or skip these to
 * make a build pass: fix the data or the evidence instead.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  CapturesManifestSchema,
  type Claim,
  type CountryEvidence,
  CountryEvidenceSchema,
  countryRefs,
  derivedDisplay,
  ENUM_COLUMNS,
  EvidenceSourceSchema,
  evidenceKey,
  htmlToVisibleText,
  normalizeText,
  quoteInPinpoint,
  resolvePath,
  STATUS_COLUMNS,
  statusProblems,
} from "../src/customs/evidence.js";
import { COUNTRY_EVIDENCE, claimsForOutput, countryPageUrl } from "../src/customs/evidence-pack.js";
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

const snapshotText = new Map<string, string>();
function visibleSnapshot(sourceId: string): string {
  const cached = snapshotText.get(sourceId);
  if (cached !== undefined) return cached;
  const snap = captures.snapshots[sourceId];
  if (!snap) throw new Error(`No snapshot for ${sourceId}`);
  const bytes = gunzipSync(readFileSync(resolve(ROOT, snap.path)));
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== snap.sha256) throw new Error(`Snapshot ${sourceId} sha256 mismatch`);
  const text = htmlToVisibleText(bytes.toString("utf8"));
  snapshotText.set(sourceId, text);
  return text;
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

/**
 * Every value a reader sees in a claim (its label and its displayed text) must appear in the
 * claim's quotes with its unit:
 * - amounts: "€22" needs "EUR 22", "€22", "22 EUR", "22 Euro" or "22 euro" ("Article 22" does not count)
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
    expect(countries.map((c) => c.country)).toContain("AT");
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

  it("cites each corrigendum: verbatim, in its pinpoint, captured, and reflected in the citation", () => {
    const corrected = Object.values(sources).filter((s) => s.correctedBy.length > 0);
    expect(corrected.map((s) => s.id)).toContain("eu-reg-del-2026-1022");
    for (const source of corrected) {
      for (const ref of source.correctedBy) {
        const where = `${source.id} corrected by ${ref.sourceId} ${ref.pinpoint}`;
        expect(sources[ref.sourceId], `${where}: unknown source`).toBeDefined();
        const text = visibleSnapshot(ref.sourceId);
        expect(text.includes(normalizeText(ref.quote)), `${where}: quote not verbatim`).toBe(true);
        expect(quoteInPinpoint(text, ref.pinpoint, ref.quote), `${where}: pinpoint`).toBe(true);
        for (const e of ref.emphasis) {
          expect(ref.quote.includes(e), `${where}: emphasis "${e}" not in quote`).toBe(true);
          expect(source.oscola.includes(e), `${where}: citation lacks the corrected "${e}"`).toBe(
            true,
          );
        }
        const image = captures.images[evidenceKey(ref)];
        expect(image, `${where}: no capture`).toBeDefined();
        expect(existsSync(resolve(ROOT, image?.path ?? "")), `${where}: capture file`).toBe(true);
      }
    }
  });

  it("captures each image from the current archived snapshot of its source", () => {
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
      expect(tax.every((c) => c.kind === "fact")).toBe(true);
      for (const c of tax) {
        expect(c.url).toBe(`${countryPageUrl(doc.country)}#claim-${encodeURIComponent(c.id)}`);
      }
    }
  });

  it("cites only official government or legal sources", () => {
    for (const s of Object.values(sources)) {
      expect(isOfficialGovUrl(s.url), `${s.id} url ${s.url}`).toBe(true);
      expect(isOfficialGovUrl(s.captureUrl), `${s.id} captureUrl ${s.captureUrl}`).toBe(true);
    }
  });

  it("archives every source byte-for-byte, proves its version in force, and is not dated in the future", () => {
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
        if (doc.country !== "AT") return;
        const mutations: [string, string, string][] = [
          ["AT.vat.r4_9.import", "Yes", "No"],
          ["AT.buyer.vat.appliesTo", "B2B", "B2C"],
          ["AT.buyer.vat.required", "Optional", "Required by law"],
          ["AT.vat.standard.category", "Standard", "Reduced"],
          ["AT.lv.dutyRelief.status", "Abolished from 1 July 2026", "Still in force"],
          ["AT.lv.flatDuty.status", "€3 per item", "€3 per consignment"],
          ["AT.vat.r13.category", "4.9% and 10%", "4.9% and 13%"],
        ];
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
            const source = sources[ref.sourceId];
            expect(source, `${where}: unknown source`).toBeDefined();
            const q = normalizeText(ref.quote);
            // One footnote may back a claim only if its quote proves part of that claim.
            const proves = claim.mustQuote.some((g) =>
              g.some((alt) => q.includes(normalizeText(alt))),
            );
            expect(proves, `${where}: quote proves nothing this claim states`).toBe(true);
            for (const e of ref.emphasis) {
              expect(q.includes(normalizeText(e)), `${where}: emphasis "${e}" not in quote`).toBe(
                true,
              );
            }
            if (source?.language !== "en") {
              expect(
                ref.translation,
                `${where}: non-English quote needs a translation`,
              ).toBeTruthy();
            }
            expect(
              visibleSnapshot(ref.sourceId).includes(q),
              `${where}: quote not verbatim in archived source`,
            ).toBe(true);
            expect(
              quoteInPinpoint(visibleSnapshot(ref.sourceId), ref.pinpoint, ref.quote),
              `${where}: quote not inside the section its pinpoint names (null: pinpoint form not supported)`,
            ).toBe(true);

            const key = evidenceKey(ref);
            const image = captures.images[key];
            expect(
              image,
              `${where}: no capture (run bun tools/evidence/capture.ts ${doc.country})`,
            ).toBeDefined();
            expect(image?.capturedAt && image.capturedAt <= today, `${where}: capture date`).toBe(
              true,
            );
            expect(
              existsSync(resolve(ROOT, image?.path ?? "")),
              `${where}: capture file missing`,
            ).toBe(true);
          }
        });
      }
    });
  }
});
