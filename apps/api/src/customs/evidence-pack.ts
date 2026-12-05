/**
 * Claim-level evidence served by the API. For a country listed here, `/countries/:iso2` returns
 * this evidence and no legacy registry citations: the overlay carries no `citationIds` for it
 * (enforced in test/grounding.test.ts), so the API and the country page cite the same proof.
 */

import capturesJson from "../../../../rules/evidence/captures.json" with { type: "json" };
import atClaims from "../../../../rules/evidence/claims/AT.json" with { type: "json" };
import sourcesJson from "../../../../rules/evidence/sources.json" with { type: "json" };
import {
  CapturesManifestSchema,
  type CountryEvidence,
  CountryEvidenceSchema,
  EvidenceSourceSchema,
  evidenceKey,
} from "./evidence.js";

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
              const image = captures.images[evidenceKey(ref)];
              if (!source || !snapshot || !image) {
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
                captureUrl: `${SITE}${image.path.replace(/^apps\/web\/public/, "")}`,
              };
            }),
          }),
    })),
    omitted: doc.omitted.map(({ path, label }) => ({ path, label })),
  };
}
