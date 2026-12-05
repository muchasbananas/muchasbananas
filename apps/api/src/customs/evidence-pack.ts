/**
 * Claim-level evidence served by the API. For a country listed here, `/countries/:iso2` returns
 * this evidence and no legacy registry citations: the overlay carries no `citationIds` for it
 * (enforced in test/grounding.test.ts), so the API and the country page cite the same proof.
 */

import capturesJson from "../../../../rules/evidence/captures.json" with { type: "json" };
import atClaims from "../../../../rules/evidence/claims/AT.json" with { type: "json" };
import usFdaEyewearGuide from "../../../../rules/evidence/guides/us-fda-eyewear.json" with {
  type: "json",
};
import sourcesJson from "../../../../rules/evidence/sources.json" with { type: "json" };
import {
  archivePath,
  CapturesManifestSchema,
  type CountryEvidence,
  CountryEvidenceSchema,
  type EvidenceRef,
  EvidenceSourceSchema,
  evidenceKey,
  type GuideEvidence,
  GuideEvidenceSchema,
  viewerPath,
} from "./evidence.js";
import type { ClaimLink } from "./schemas.js";

const SITE = "https://muchasbananas.com";

/** Every file in rules/evidence/claims must be listed here (checked in test/evidence.test.ts). */
export const COUNTRY_EVIDENCE: Record<string, CountryEvidence> = Object.fromEntries(
  [atClaims].map((json) => {
    const doc = CountryEvidenceSchema.parse(json);
    return [doc.country, doc];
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
    snapshotUrl: `${SITE}${archivePath(snapshotSha256)}`,
    ...(image && { captureUrl: `${SITE}${image.path.replace(/^apps\/web\/public/, "")}` }),
  };
}

export function countryPageUrl(iso2: string): string {
  return `${SITE}/customs/countries/${iso2.toLowerCase()}`;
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

export type { ClaimLink };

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
