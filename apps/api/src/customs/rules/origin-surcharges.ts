/**
 * Origin surcharges: additional duties by origin from an overlay (tariff-duty.ts applies them per
 * line). This module adds the notices a quote needs about what the overlay leaves out.
 */
import type { UnknownItem } from "../schemas.js";
import { warn } from "../warnings.js";
import type { OriginSurchargesRule } from "./catalogue.js";

export interface SurchargeLine {
  id: string;
  originCountry: string | null;
}

/**
 * The notices for an import on `effectiveAt`, once the overlay is in force (`modelledFrom`): its
 * scope, and every proposed measure from its date for lines of a named origin. An origin matches
 * by its ISO2 code or by its party (`partyOf`, e.g. "EU" for a member state).
 */
export function surchargeNotices(
  rule: OriginSurchargesRule,
  ctx: {
    effectiveAt: string;
    modelledFrom: string;
    jurisdiction: string;
    partyOf: (iso2: string) => string | null;
  },
  lines: readonly SurchargeLine[],
): { unknowns: UnknownItem[] } {
  const unknowns: UnknownItem[] = [];
  if (ctx.effectiveAt < ctx.modelledFrom) return { unknowns };
  unknowns.push({
    ...warn(rule.scopeNotice.warning, {
      jurisdiction: ctx.jurisdiction,
      ...rule.scopeNotice.params,
    }),
    field: "items",
  });
  for (const proposal of rule.proposals) {
    const hit = lines.filter((l) => {
      if (!l.originCountry) return false;
      const party = ctx.partyOf(l.originCountry);
      return (
        proposal.origins.includes(l.originCountry) ||
        (party !== null && proposal.origins.includes(party))
      );
    });
    if (ctx.effectiveAt >= proposal.from && hit.length > 0) {
      unknowns.push({
        ...warn(proposal.warning, {
          lines: hit.map((l) => l.id).join(", "),
          ...proposal.params,
        }),
        field: "originCountry",
      });
    }
  }
  return { unknowns };
}
