/**
 * Origin preference: a lower duty for goods of an origin the destination's tariff grants a
 * preference to, when proof of origin is presented and the goods travel directly. The request
 * must state the proof: a quote that does not know whether it travels with the goods charges the
 * MFN rate (carriers clear without the preference when the proof is missing).
 */
import type { FtaRate, OriginProof, TariffEntry } from "../schemas.js";
import type { OriginProofRule } from "./catalogue.js";

/**
 * The proof of preferential origin the request states for a line. "unspecified": a proof travels
 * with the goods, without saying which (preferentialOriginProof true). Undefined: not stated.
 */
export type StatedProof = OriginProof | "unspecified" | undefined;

/** The proof a line states: its own originProof, then preferentialOriginProof, then the request's. */
export function statedProof(
  line: { originProof?: OriginProof; preferentialOriginProof?: boolean },
  req: { originProof?: OriginProof; preferentialOriginProof?: boolean },
): StatedProof {
  const fromFlag = (flag: boolean | undefined): StatedProof =>
    flag === undefined ? undefined : flag ? "unspecified" : "none";
  return (
    line.originProof ??
    fromFlag(line.preferentialOriginProof) ??
    req.originProof ??
    fromFlag(req.preferentialOriginProof)
  );
}

export interface PreferenceLine {
  originCountry: string | null;
  /** The proof stated for the line. Undefined: the preference is not granted ("proof_unknown"). */
  originProof: StatedProof;
}

export interface PreferenceContext {
  effectiveAt: string;
  /** The country the goods are shipped from. */
  shippedFrom: string;
  /**
   * The tariff jurisdiction of a country (a customs union such as the EU for its member states),
   * or null when the rule data has none. A preference keyed by it covers goods of any member.
   */
  partyOf: (iso2: string) => string | null;
  /** The destination's origin_proof rules (rules/calculation). */
  originProofRules: readonly OriginProofRule[];
}

export type PreferenceStatus =
  | "applies"
  | "indirect"
  | "no_proof"
  | "supplier_declaration_only"
  | "proof_not_accepted"
  | "proof_unknown";

export type Preference =
  | { status: "none" }
  | {
      status: PreferenceStatus;
      key: string;
      fta: FtaRate;
      /** The origin_proof rule covering the preference on this route, if the data has one. */
      rule: OriginProofRule | undefined;
      /** The origin indication for the declaration text. */
      originIndication: string;
    };

/** The origin_proof rule covering a preference key for goods shipped from `shippedFrom`. */
export function originProofRuleFor(
  rules: readonly OriginProofRule[],
  key: string,
  shippedFrom: string,
  effectiveAt: string,
): { rule: OriginProofRule; originIndication: string } | undefined {
  // A cover naming the route wins over one for any route.
  for (const routed of [true, false]) {
    for (const rule of rules) {
      if (effectiveAt < rule.effectiveFrom) continue;
      const cover = rule.covers.find(
        (c) =>
          c.tariffKey === key &&
          (routed ? c.shippedFrom === shippedFrom : c.shippedFrom === undefined),
      );
      if (cover) return { rule, originIndication: cover.originIndication ?? key };
    }
  }
  return undefined;
}

/**
 * The preference a line can claim. A rate keyed by the origin's party (e.g. "EU") covers goods of
 * any of its countries. A rate with `shippedFrom` (SWITZ 1007) needs goods shipped from that
 * country. Any other preference is "indirect" when the goods are shipped from outside the origin's
 * party: whether it still applies turns on the agreement's non-alteration rule, which the quote
 * cannot check. A supplier's proof alone, or a proof the agreement's rule data does not accept,
 * does not make the preference apply.
 */
export function preferenceFor(
  entry: Pick<TariffEntry, "mfnRatePct" | "ftaRates">,
  line: PreferenceLine,
  ctx: PreferenceContext,
): Preference {
  const origin = line.originCountry;
  if (!origin) return { status: "none" };
  const party = ctx.partyOf(origin);
  const keys = party !== null && party !== origin ? [origin, party] : [origin];
  for (const key of keys) {
    const fta = entry.ftaRates[key];
    if (!fta || fta.ratePct >= entry.mfnRatePct) continue;
    if (fta.effectiveFrom && ctx.effectiveAt < fta.effectiveFrom) continue;
    if (fta.shippedFrom && fta.shippedFrom !== ctx.shippedFrom) continue;
    const found = originProofRuleFor(ctx.originProofRules, key, ctx.shippedFrom, ctx.effectiveAt);
    const base = { key, fta, rule: found?.rule, originIndication: found?.originIndication ?? key };
    const proof = line.originProof;
    if (proof === undefined) return { status: "proof_unknown", ...base };
    if (proof === "none") return { status: "no_proof", ...base };
    if (proof === "supplier_declaration") return { status: "supplier_declaration_only", ...base };
    const accepted = found?.rule.proof?.accepted;
    if (proof !== "unspecified" && accepted && !accepted.some((a) => a === proof))
      return { status: "proof_not_accepted", ...base };
    const direct =
      fta.shippedFrom !== undefined ||
      ctx.shippedFrom === origin ||
      (party !== null && party === ctx.partyOf(ctx.shippedFrom));
    return { status: direct ? "applies" : "indirect", ...base };
  }
  return { status: "none" };
}
