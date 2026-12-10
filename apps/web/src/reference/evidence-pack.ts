/**
 * Claim-level evidence served by the API. For a country listed here, `/countries/:iso2` returns
 * this evidence and no legacy registry citations: the overlay carries no `citationIds` for it
 * (enforced in test/grounding.test.ts), so the API and the country page cite the same proof.
 */

import chCalculationClaims from "../../../../rules/evidence/calculation/CH.json" with {
  type: "json",
};
import capturesJson from "../../../../rules/evidence/captures.json" with { type: "json" };
import atClaims from "../../../../rules/evidence/claims/AT.json" with { type: "json" };
import caClaims from "../../../../rules/evidence/claims/CA.json" with { type: "json" };
import fiClaims from "../../../../rules/evidence/claims/FI.json" with { type: "json" };
import ieClaims from "../../../../rules/evidence/claims/IE.json" with { type: "json" };
import ilClaims from "../../../../rules/evidence/claims/IL.json" with { type: "json" };
import ltClaims from "../../../../rules/evidence/claims/LT.json" with { type: "json" };
import roClaims from "../../../../rules/evidence/claims/RO.json" with { type: "json" };
import seClaims from "../../../../rules/evidence/claims/SE.json" with { type: "json" };
import usFdaEyewearGuide from "../../../../rules/evidence/guides/us-fda-eyewear.json" with {
  type: "json",
};
import sourcesJson from "../../../../rules/evidence/sources.json" with { type: "json" };
import euTariffClaims from "../../../../rules/evidence/tariffs/EU.json" with { type: "json" };
import gbTariffClaims from "../../../../rules/evidence/tariffs/GB.json" with { type: "json" };
import usTariffClaims from "../../../../rules/evidence/tariffs/US.json" with { type: "json" };
import overlayJson from "../../../../rules/overlays/vat-and-deminimis.json" with { type: "json" };
import {
  archivePath,
  type CalculationEvidence,
  CalculationEvidenceSchema,
  CapturesManifestSchema,
  type CountryEvidence,
  CountryEvidenceSchema,
  type EvidenceRef,
  type EvidenceSource,
  EvidenceSourceSchema,
  evidenceKey,
  type GuideEvidence,
  GuideEvidenceSchema,
  resolvePath,
  type TariffEvidence,
  TariffEvidenceSchema,
  viewerPath,
} from "./evidence.js";
import type { ClaimLink } from "./schemas.js";

const SITE = "https://muchasbananas.com";

/** Every file in rules/evidence/claims must be listed here (checked in test/evidence.test.ts). */
export const COUNTRY_EVIDENCE: Record<string, CountryEvidence> = Object.fromEntries(
  [atClaims, caClaims, fiClaims, ieClaims, ilClaims, ltClaims, roClaims, seClaims].map((json) => {
    const doc = CountryEvidenceSchema.parse(json);
    return [doc.country, doc];
  }),
);

/** Every file in rules/evidence/tariffs must be listed here (checked in test/evidence.test.ts). */
export const TARIFF_EVIDENCE: Record<string, TariffEvidence> = Object.fromEntries(
  [euTariffClaims, gbTariffClaims, usTariffClaims].map((json) => {
    const doc = TariffEvidenceSchema.parse(json);
    return [doc.jurisdiction, doc];
  }),
);

/** Every file in rules/evidence/calculation must be listed here (checked in test/evidence.test.ts). */
export const CALCULATION_EVIDENCE: Record<string, CalculationEvidence> = Object.fromEntries(
  [chCalculationClaims].map((json) => {
    const doc = CalculationEvidenceSchema.parse(json);
    return [doc.jurisdiction, doc];
  }),
);

/** The calculation-rules page of one jurisdiction; its claims are anchored `#claim-<id>`. */
export function calculationPageUrl(jurisdiction: string): string {
  return `${SITE}/customs/calculation/${jurisdiction.toLowerCase()}`;
}

/**
 * The calculation claims that bind `paths` (paths in `{ calculation }`), linked on the
 * jurisdiction's calculation-rules page. `complete` as in tariffClaimLinks.
 */
export function calculationClaimLinks(
  jurisdiction: string,
  paths: readonly string[],
): { claims: ClaimLink[]; complete: boolean } {
  const doc = CALCULATION_EVIDENCE[jurisdiction];
  if (!doc) return { claims: [], complete: false };
  const claims: ClaimLink[] = [];
  let complete = true;
  for (const path of paths) {
    const bound = Object.entries(doc.claims).filter(([, c]) =>
      c.binds.some((b) => b.path === path),
    );
    if (bound.length === 0) complete = false;
    for (const [id, claim] of bound) {
      if (claim.kind !== "fact") complete = false;
      if (claims.some((c) => c.id === id)) continue;
      claims.push({
        id,
        kind: claim.kind,
        url: `${calculationPageUrl(jurisdiction)}#claim-${encodeURIComponent(id)}`,
      });
    }
  }
  return { claims, complete: complete && claims.length > 0 };
}

const sources = Object.fromEntries(
  Object.entries(sourcesJson.sources).map(([id, s]) => [id, EvidenceSourceSchema.parse(s)]),
);
const captures = CapturesManifestSchema.parse(capturesJson);

/**
 * Links for one quote: `viewerUrl` shows it highlighted in the archived copy of its source,
 * `snapshotUrl` is that copy (gzip of the bytes `snapshotSha256` names), and `captureUrl` (a PNG
 * screenshot) is present only where one is kept.
 */
function quoteLinks(
  ref: EvidenceRef,
  snapshotSha256: string,
  format: EvidenceSource["format"] = "html",
) {
  const image = captures.images[evidenceKey(ref)];
  return {
    ...(format !== "pdf" && { viewerUrl: `${SITE}${viewerPath(ref)}` }),
    snapshotUrl: `${SITE}${archivePath(snapshotSha256, format)}`,
    ...(image && { captureUrl: `${SITE}${image.path.replace(/^apps\/web\/public/, "")}` }),
  };
}

/** The tariff page of one HS6 entry; its claims are anchored `#claim-<id>`. */
export function tariffPageUrl(jurisdiction: string, hs6: string): string {
  return `${SITE}/customs/tariffs/${jurisdiction.toLowerCase()}/${hs6}`;
}

/**
 * The tariff claims that bind `paths` (paths in `{ tariff, ch99 }`, see TariffEvidenceSchema),
 * linked on the tariff page of `hs6`. `complete` is true when every path is bound and every claim
 * found is a fact: an output resting on them needs no "unverified" label.
 */
export function tariffClaimLinks(
  jurisdiction: string,
  hs6: string,
  paths: readonly string[],
): { claims: ClaimLink[]; complete: boolean } {
  const doc = TARIFF_EVIDENCE[jurisdiction];
  if (!doc?.covers.includes(hs6)) return { claims: [], complete: false };
  const claims: ClaimLink[] = [];
  let complete = true;
  for (const path of paths) {
    const bound = Object.entries(doc.claims).filter(([, c]) =>
      c.binds.some((b) => b.path === path),
    );
    if (bound.length === 0) complete = false;
    for (const [id, claim] of bound) {
      if (claim.kind !== "fact") complete = false;
      if (claims.some((c) => c.id === id)) continue;
      claims.push({
        id,
        kind: claim.kind,
        url: `${tariffPageUrl(jurisdiction, hs6)}#claim-${encodeURIComponent(id)}`,
      });
    }
  }
  return { claims, complete: complete && claims.length > 0 };
}

export function countryPageUrl(iso2: string): string {
  return `${SITE}/customs/countries/${iso2.toLowerCase()}`;
}

/**
 * The claims of an evidenced country page that bind `paths` (paths in `{ country }`), linked on
 * that page. `complete` is true when every path is bound and every claim found is a fact.
 */
export function countryClaimLinks(
  iso2: string,
  paths: readonly string[],
): { claims: ClaimLink[]; complete: boolean } {
  const doc = COUNTRY_EVIDENCE[iso2.toUpperCase()];
  if (!doc) return { claims: [], complete: false };
  const claims: ClaimLink[] = [];
  let complete = true;
  for (const path of paths) {
    const bound = Object.entries(doc.claims).filter(([, c]) =>
      c.binds.some((b) => b.path === path),
    );
    if (bound.length === 0) complete = false;
    for (const [id, claim] of bound) {
      if (claim.kind !== "fact") complete = false;
      if (claims.some((c) => c.id === id)) continue;
      claims.push({
        id,
        kind: claim.kind,
        url: `${countryPageUrl(doc.country)}#claim-${encodeURIComponent(id)}`,
      });
    }
  }
  return { claims, complete: complete && claims.length > 0 };
}

/** Every file in rules/evidence/guides must be listed here (checked in test/evidence.test.ts). */
export const GUIDE_EVIDENCE: Record<string, GuideEvidence> = Object.fromEntries(
  [usFdaEyewearGuide].map((json) => {
    const doc = GuideEvidenceSchema.parse(json);
    return [doc.slug, doc];
  }),
);

export function guidePageUrl(slug: string): string {
  return `${SITE}/customs/compliance/${slug}`;
}

/**
 * Links to claims of an evidenced guide. Throws on an unknown guide or claim, so an engine output
 * can never point at proof that does not exist.
 */
export function guideClaimLinks(slug: string, ids: readonly string[]): ClaimLink[] {
  const doc = GUIDE_EVIDENCE[slug];
  if (!doc) throw new Error(`No evidenced guide ${slug}`);
  return ids.map((id) => {
    const claim = doc.claims[id];
    if (!claim) throw new Error(`Guide ${slug} has no claim ${id}`);
    return { id, kind: claim.kind, url: `${guidePageUrl(slug)}#claim-${encodeURIComponent(id)}` };
  });
}

/** The country's claims with their full citations, or null if it has no claim-level evidence. */
export function countryEvidenceResponse(iso2: string) {
  const doc = COUNTRY_EVIDENCE[iso2.toUpperCase()];
  if (!doc) return null;
  return {
    page: countryPageUrl(doc.country),
    claims: Object.entries(doc.claims).map(([id, claim]) => ({
      id,
      kind: claim.kind,
      label: claim.label,
      display: claim.display,
      dataPaths: claim.binds.map((b) => b.path),
      ...(claim.kind === "policy"
        ? { policyNote: claim.policyNote }
        : {
            evidence: claim.evidence.map((ref) => {
              const source = sources[ref.sourceId];
              const snapshot = captures.snapshots[ref.sourceId];
              if (!source || !snapshot) {
                throw new Error(`Incomplete evidence for ${id} (${ref.sourceId} ${ref.pinpoint})`);
              }
              return {
                oscola: `${source.oscola}, ${ref.pinpoint} <${source.url}> accessed ${snapshot.fetchedAt}`,
                url: source.url,
                pinpoint: ref.pinpoint,
                versionInForce: source.versionInForce,
                language: source.language,
                quote: ref.quote,
                emphasis: ref.emphasis,
                translation: ref.translation ?? null,
                accessedAt: snapshot.fetchedAt,
                snapshotSha256: snapshot.sha256,
                ...quoteLinks(ref, snapshot.sha256, source.format),
                corrigenda: source.correctedBy.map((corr) => {
                  const cs = sources[corr.sourceId];
                  const csnap = captures.snapshots[corr.sourceId];
                  if (!cs || !csnap) {
                    throw new Error(`Incomplete corrigendum ${corr.sourceId} for ${ref.sourceId}`);
                  }
                  return {
                    oscola: `${cs.oscola}, ${corr.pinpoint} <${cs.url}> accessed ${csnap.fetchedAt}`,
                    quote: corr.quote,
                    snapshotSha256: csnap.sha256,
                    ...quoteLinks(corr, csnap.sha256, cs.format),
                  };
                }),
              };
            }),
          }),
    })),
    omitted: doc.omitted.map(({ path, label }) => ({ path, label })),
  };
}

/**
 * How the destination tax summary names a quote with no import (same country, or within a tariff
 * jurisdiction that is an internal market). Such a summary does not rest on the import VAT base.
 */
export const DOMESTIC_SUMMARY = "domestic/intra-EU";

/**
 * Which data each engine output relies on, by trace step or blocker code. The claims that bind
 * those paths are the proof for that output; anything not listed links to the country page.
 */
const OUTPUT_DATA_PATHS: Array<[RegExp, (m: RegExpMatchArray) => string[]]> = [
  [/^destination_tax_summary$/, () => ["country.standardRatePct", "country.valuationBase"]],
  [/^origin_vat_strip$/, () => ["country.standardRatePct"]],
  [
    /^vat_(tax_amount_)?de_minimis$/,
    () => [
      "country.deMinimis.vatRelief.amount",
      "country.deMinimis.vatRelief.appliesToBuyerTypes",
      "country.deMinimis.vatRelief.requiresPersonalUse",
      "country.deMinimis.vatRelief.excludedHsPrefixes",
    ],
  ],
  [
    /^duty_(tax_amount_)?de_minimis$/,
    () => [
      "country.deMinimis.dutyRelief.amount",
      "country.deMinimis.dutyRelief.effectiveTo",
      "country.deMinimis.dutyRelief.appliesToBuyerTypes",
      "country.deMinimis.dutyRelief.requiresPersonalUse",
      "country.deMinimis.dutyRelief.excludedHsPrefixes",
    ],
  ],
  [
    /^MISSING_BUYER_ID_(.+)$/,
    (m) => [`country.checkoutBuyerIds[field=${m[1]?.toLowerCase()}].required`],
  ],
  [
    /^INVALID_BUYER_ID_(.+)$/,
    (m) => [`country.checkoutBuyerIds[field=${m[1]?.toLowerCase()}].pattern`],
  ],
];

/**
 * Whether an evidenced country's page states the value at `path` as cited law ("fact") or as
 * Muchas Bananas policy ("policy"). Undefined for a country without claim-level evidence.
 */
export function claimKindForPath(iso2: string, path: string): "fact" | "policy" | undefined {
  const doc = COUNTRY_EVIDENCE[iso2.toUpperCase()];
  return Object.values(doc?.claims ?? {}).find((c) => c.binds.some((b) => b.path === path))?.kind;
}

export type { ClaimLink };

/** The data paths one engine output relies on, or null if the output is not mapped. */
function outputPaths(stepOrCode: string, description?: string): string[] | null {
  if (stepOrCode === "destination_tax_summary" && description?.includes("no import VAT")) {
    // VAT on the sale (IOSS / GB low-value) or reverse charge does not use the import VAT base.
    return ["country.standardRatePct"];
  }
  for (const [pattern, pathsOf] of OUTPUT_DATA_PATHS) {
    const m = stepOrCode.match(pattern);
    if (m) return pathsOf(m);
  }
  return null;
}

const bindsPath = (doc: CountryEvidence, id: string, path: string) =>
  doc.claims[id]?.binds.some((b) => path === b.path || path.startsWith(`${b.path}.`)) ?? false;

/** The claims behind one engine output of an evidenced country, in the order of OUTPUT_DATA_PATHS. */
export function claimsForOutput(
  iso2: string,
  stepOrCode: string,
  description?: string,
): ClaimLink[] {
  const doc = COUNTRY_EVIDENCE[iso2.toUpperCase()];
  if (!doc) return [];
  const seen = new Set<string>();
  const links: ClaimLink[] = [];
  const isDomesticSummary =
    stepOrCode === "destination_tax_summary" && Boolean(description?.includes(DOMESTIC_SUMMARY));
  for (const path of outputPaths(stepOrCode, description) ?? []) {
    for (const [id, claim] of Object.entries(doc.claims)) {
      if (seen.has(id)) continue;
      if (isDomesticSummary && path === "country.valuationBase" && claim.kind === "fact") continue;
      if (claim.binds.some((b) => b.path === path || b.path.startsWith(`${path}.`))) {
        seen.add(id);
        links.push({
          id,
          kind: claim.kind,
          url: `${countryPageUrl(doc.country)}#claim-${encodeURIComponent(id)}`,
        });
      }
    }
  }
  return links;
}

/**
 * Data an output relies on that no claim binds: a value present in the rule data (not undefined)
 * with no claim on it or on an enclosing value. An output with any is not proven.
 */
export function unclaimedOutputPaths(
  iso2: string,
  stepOrCode: string,
  description?: string,
): string[] {
  const doc = COUNTRY_EVIDENCE[iso2.toUpperCase()];
  if (!doc) return [];
  const context = {
    country: (overlayJson.countries as Record<string, unknown>)[doc.country],
  };
  return (outputPaths(stepOrCode, description) ?? []).filter(
    (path) =>
      resolvePath(context, path) !== undefined &&
      !Object.keys(doc.claims).some((id) => bindsPath(doc, id, path)),
  );
}

const evidencedPages = new Map(
  Object.keys(COUNTRY_EVIDENCE).map((iso2) => [countryPageUrl(iso2), iso2]),
);

type Linkable = {
  step?: string;
  code?: string;
  description?: string;
  sourceUrl?: string;
  citation?: string;
  verification?: "unverified";
};

/**
 * Points each trace step or blocker that cites an evidenced country page at the
 * claims it relies on. `sourceUrl` becomes the first claim; `claims` lists them all. An output
 * resting only on fact claims, with no value it relies on left unclaimed, loses its
 * `verification: "unverified"` label; one resting only on
 * policy claims carries no legal citation. Outputs with no mapped claim keep the page URL and
 * their label.
 */
export function linkOutputToClaims<T extends Linkable>(item: T): T & { claims?: ClaimLink[] } {
  const iso2 = item.sourceUrl ? evidencedPages.get(item.sourceUrl) : undefined;
  if (!iso2) return item;
  const key = item.step ?? item.code ?? "";
  const claims = claimsForOutput(iso2, key, item.description);
  const first = claims[0];
  if (!first) return item;
  const linked: T & { claims?: ClaimLink[] } = { ...item, sourceUrl: first.url, claims };
  if (claims.every((c) => c.kind === "policy")) delete linked.citation;
  // Every legal statement it relies on now has claim-level evidence, unless the engine marked
  // the step conditional on an unverified request input (e.g. omitted HS code or personal use)
  // or summarizes an unverified sales-VAT / reverse-charge treatment.
  const hasUnverifiedTreatment =
    key === "origin_vat_strip" ||
    item.description?.includes("Conditional ") ||
    item.description?.includes("VAT on the sale") ||
    item.description?.includes("reverse-charged") ||
    item.description?.includes("no import VAT") ||
    item.description?.includes(DOMESTIC_SUMMARY);
  if (
    claims.every((c) => c.kind === "fact") &&
    unclaimedOutputPaths(iso2, key, item.description).length === 0 &&
    !hasUnverifiedTreatment
  ) {
    delete linked.verification;
  }
  return linked;
}

/**
 * Applies linkOutputToClaims to every trace step and blocker of a response. Required documents
 * keep the country page: which document applies follows from several values at once.
 */
export function linkResponseToClaims<T extends { trace: Linkable[]; blockers?: Linkable[] }>(
  response: T,
): T {
  return {
    ...response,
    trace: response.trace.map(linkOutputToClaims),
    ...(response.blockers && { blockers: response.blockers.map(linkOutputToClaims) }),
  };
}
