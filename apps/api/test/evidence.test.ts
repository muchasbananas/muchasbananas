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
  EvidenceSourceSchema,
  evidenceKey,
  htmlToVisibleText,
  normalizeText,
  quoteInPinpoint,
  resolvePath,
} from "../src/customs/evidence.js";
import { COUNTRY_EVIDENCE } from "../src/customs/evidence-pack.js";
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

/** "4.9" also as "4,9"; "0808" only as itself; never a part of a longer number. */
function numberTokenIn(token: string, haystack: string): boolean {
  const body = token.replace(/[.,]/g, "[.,]");
  return new RegExp(`(?<![\\d.,])${body}(?![\\d]|[.,]\\d)`).test(haystack);
}

/**
 * Every number a reader sees in a claim (its label and its displayed text) must appear in the
 * claim's quotes. Dates count as one value: "1 July 2026" must be quoted as "1 July 2026",
 * "01.07.2026" or "1. Juli 2026".
 */
export function unquotedNumbers(shown: string, quotes: string): string[] {
  const missing: string[] = [];
  const dateRe = new RegExp(`\\b(\\d{1,2}) (${MONTHS.join("|")}) (\\d{4})\\b`, "g");
  const rest = shown.replace(dateRe, (whole, d: string, month: string, y: string) => {
    const m = MONTHS.indexOf(month);
    const dd = d.padStart(2, "0");
    const mm = String(m + 1).padStart(2, "0");
    const forms = [
      `(?<!\\d)${d} ${month} ${y}`,
      `(?<!\\d)0?${d}\\.0?${m + 1}\\.${y}`,
      `(?<!\\d)${d}\\. (?:${GERMAN_MONTHS[m]}) ${y}`,
      `(?<!\\d)${dd}\\.${mm}\\.${y}`,
    ];
    if (!forms.some((f) => new RegExp(f).test(quotes))) missing.push(whole);
    return " ";
  });
  for (const token of rest.match(/\d+(?:[.,]\d+)?/g) ?? []) {
    if (!numberTokenIn(token, quotes)) missing.push(token);
  }
  return missing;
}

describe("claim-level evidence (AGENTS.md citation standard)", () => {
  it("has at least one fully evidenced country", () => {
    expect(countries.map((c) => c.country)).toContain("AT");
  });

  it("serves every evidenced country from the API", () => {
    expect(Object.keys(COUNTRY_EVIDENCE).sort()).toEqual(countries.map((c) => c.country).sort());
  });

  it("catches a displayed number or date that no quote states", () => {
    expect(unquotedNumbers("up to €22", "not exceeding EUR 22")).toEqual([]);
    expect(unquotedNumbers("up to €25", "not exceeding EUR 22")).toEqual(["25"]);
    expect(unquotedNumbers("4.9%", "ermäßigt sich auf 4,9%")).toEqual([]);
    expect(unquotedNumbers("from 1 July 2026", "treten mit 1. Juli 2026 in Kraft")).toEqual([]);
    expect(unquotedNumbers("from 1 July 2026", "Inkrafttretensdatum 01.07.2026")).toEqual([]);
    expect(unquotedNumbers("from 1 July 2027", "treten mit 1. Juli 2026 in Kraft")).toEqual([
      "1 July 2027",
    ]);
    expect(unquotedNumbers("CN 0808", "Positionen 0808 und 0809")).toEqual([]);
    expect(unquotedNumbers("€150", "EUR 1500")).toEqual(["150"]);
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
    const maintained = "the customs duty relief for goods below EUR 150 was maintained";
    expect(quoteInPinpoint(reg382, "recital 2", maintained)).toBe(true);
    expect(quoteInPinpoint(reg382, "art 1", maintained)).toBe(false);
  });

  it("captures each image from the current archived snapshot of its source", () => {
    const keys = new Set(
      countries.flatMap((doc) =>
        Object.values(doc.claims).flatMap((c) => c.evidence.map((ref) => evidenceKey(ref))),
      ),
    );
    for (const [key, image] of Object.entries(captures.images)) {
      const snap = captures.snapshots[image.sourceId];
      expect(snap, `${key}: no snapshot for ${image.sourceId}`).toBeDefined();
      expect(image.snapshotSha256, `${key}: image is from an older snapshot`).toBe(snap?.sha256);
      expect(image.capturedAt, `${key}: image date differs from snapshot date`).toBe(
        snap?.fetchedAt,
      );
      expect(keys.has(key), `${key}: stale capture no claim uses`).toBe(true);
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
    const context = { country: overlay.countries[doc.country], tariffs };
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
            ["label", "appliesTo", "required"].map(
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
