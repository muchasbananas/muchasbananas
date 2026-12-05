/**
 * Claim-level evidence served by the API. For a country listed here, `/countries/:iso2` returns
 * this evidence and no legacy registry citations: the overlay carries no `citationIds` for it
 * (enforced in test/grounding.test.ts), so the API and the country page cite the same proof.
 */

import capturesJson from "../../../../rules/evidence/captures.json" with { type: "json" };
import atClaims from "../../../../rules/evidence/claims/AT.json" with { type: "json" };
import sourcesJson from "../../../../rules/evidence/sources.json" with { type: "json" };
import euTariffClaims from "../../../../rules/evidence/tariffs/EU.json" with { type: "json" };
import gbTariffClaims from "../../../../rules/evidence/tariffs/GB.json" with { type: "json" };
import usTariffClaims from "../../../../rules/evidence/tariffs/US.json" with { type: "json" };
import {
  archivePath,
  CapturesManifestSchema,
  type CountryEvidence,
  CountryEvidenceSchema,
  type EvidenceRef,
  EvidenceSourceSchema,
  evidenceKey,
  type TariffEvidence,
  TariffEvidenceSchema,
  viewerPath,
} from "./evidence.js";

const SITE = "https://muchasbananas.com";

/** Every file in rules/evidence/claims must be listed here (checked in test/evidence.test.ts). */
export const COUNTRY_EVIDENCE: Record<string, CountryEvidence> = Object.fromEntries(
  [atClaims].map((json) => {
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

const sources = Object.fromEntries(
  Object.entries(sourcesJson.sources).map(([id, s]) => [id, EvidenceSourceSchema.parse(s)]),
);
const captures = CapturesManifestSchema.parse(capturesJson);

/**
 * Links for one quote: `viewerUrl` shows it highlighted in the archived copy of its source,
 * `snapshotUrl` is that copy (gzip of the bytes `snapshotSha256` names), and `captureUrl` (a PNG
 * screenshot) is present only where one is kept.
 */
function quoteLinks(ref: EvidenceRef, snapshotSha256: string) {
  const image = captures.images[evidenceKey(ref)];
  return {
    viewerUrl: `${SITE}${viewerPath(ref)}`,
    snapshotUrl: `${SITE}${archivePath(snapshotSha256, sources[ref.sourceId]?.format)}`,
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
                ...quoteLinks(ref, snapshot.sha256),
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
                    ...quoteLinks(corr, csnap.sha256),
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
 * Which data each engine output relies on, by trace step or blocker code. The claims that bind
 * those paths are the proof for that output; anything not listed links to the country page.
 */
const OUTPUT_DATA_PATHS: Array<[RegExp, (m: RegExpMatchArray) => string[]]> = [
  [/^destination_tax_summary$/, () => ["country.standardRatePct", "country.valuationBase"]],
  [/^vat_(tax_amount_)?de_minimis$/, () => ["country.deMinimis.vatRelief"]],
  [
    /^duty_(tax_amount_)?de_minimis$/,
    () => ["country.deMinimis.dutyRelief.amount", "country.deMinimis.dutyRelief.effectiveTo"],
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

export interface ClaimLink {
  id: string;
  kind: "fact" | "policy";
  url: string;
}

/** The claims behind one engine output of an evidenced country, in the order of OUTPUT_DATA_PATHS. */
export function claimsForOutput(iso2: string, stepOrCode: string): ClaimLink[] {
  const doc = COUNTRY_EVIDENCE[iso2.toUpperCase()];
  if (!doc) return [];
  for (const [pattern, pathsOf] of OUTPUT_DATA_PATHS) {
    const m = stepOrCode.match(pattern);
    if (!m) continue;
    return pathsOf(m).flatMap((path) =>
      Object.entries(doc.claims)
        .filter(([, claim]) => claim.binds.some((b) => b.path === path))
        .map(([id, claim]) => ({
          id,
          kind: claim.kind,
          url: `${countryPageUrl(doc.country)}#claim-${encodeURIComponent(id)}`,
        })),
    );
  }
  return [];
}

const evidencedPages = new Map(
  Object.keys(COUNTRY_EVIDENCE).map((iso2) => [countryPageUrl(iso2), iso2]),
);

type Linkable = {
  step?: string;
  code?: string;
  sourceUrl?: string;
  citation?: string;
  verification?: "unverified";
};

/**
 * Points each trace step or blocker that cites an evidenced country page at the
 * claims it relies on. `sourceUrl` becomes the first claim; `claims` lists them all. An output
 * resting only on fact claims loses its `verification: "unverified"` label; one resting only on
 * policy claims carries no legal citation. Outputs with no mapped claim keep the page URL and
 * their label.
 */
export function linkOutputToClaims<T extends Linkable>(item: T): T & { claims?: ClaimLink[] } {
  const iso2 = item.sourceUrl ? evidencedPages.get(item.sourceUrl) : undefined;
  if (!iso2) return item;
  const claims = claimsForOutput(iso2, item.step ?? item.code ?? "");
  const first = claims[0];
  if (!first) return item;
  const linked: T & { claims?: ClaimLink[] } = { ...item, sourceUrl: first.url, claims };
  if (claims.every((c) => c.kind === "policy")) delete linked.citation;
  // Every legal statement it relies on now has claim-level evidence.
  if (claims.every((c) => c.kind === "fact")) delete linked.verification;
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
