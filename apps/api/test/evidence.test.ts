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
  resolvePath,
} from "../src/customs/evidence.js";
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

describe("claim-level evidence (AGENTS.md citation standard)", () => {
  it("has at least one fully evidenced country", () => {
    expect(countries.map((c) => c.country)).toContain("AT");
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
          ...doc.cards,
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
