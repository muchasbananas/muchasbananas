/**
 * Regional rate: the rate on import for a buyer resident in a region (a province) whose tax is
 * charged with the national one, taken from the destination's `reducedRates` row for that region.
 * Pure: the caller adds `trace` and `unknowns` to the response.
 */
import { countryClaimLinks } from "../evidence-pack.js";
import type { BuyerType, CountryVatRule, TraceStep, UnknownItem } from "../schemas.js";
import { warn } from "../warnings.js";
import type { RegionalRateRule } from "./catalogue.js";

export interface RegionalRate {
  /** The rate that replaces the standard rate, or null to keep the standard rate. */
  ratePct: number | null;
  /** The region is known to the rule: the rows of `decidesCategory` need no generic warning. */
  evaluated: boolean;
  trace: TraceStep[];
  unknowns: UnknownItem[];
}

/** "ON", from "ON", "on" or "CA-ON". */
export function regionCode(region: string | null, iso2: string): string | null {
  const code = region
    ?.trim()
    .toUpperCase()
    .replace(new RegExp(`^${iso2}-`), "");
  return code ? code : null;
}

export function regionalRate(
  rule: RegionalRateRule,
  dest: Pick<CountryVatRule, "iso2" | "taxName" | "standardRatePct" | "reducedRates">,
  ctx: { region: string | null; buyerType: BuyerType },
): RegionalRate {
  const out: RegionalRate = { ratePct: null, evaluated: false, trace: [], unknowns: [] };
  const rowOf = (pct: number) =>
    dest.reducedRates.find((r) => r.category === rule.decidesCategory && r.ratePct === pct);
  const options = rule.regions
    .map(
      (r) => `${rowOf(r.reducedRatePct)?.label ?? `${r.reducedRatePct}%`} (${r.codes.join(", ")})`,
    )
    .join("; ");
  const code = regionCode(ctx.region, dest.iso2);
  const common = {
    iso2: dest.iso2,
    taxName: dest.taxName,
    standardRatePct: dest.standardRatePct,
    regionName: rule.regionName,
  };
  if (code === null) {
    out.unknowns.push({
      ...warn(rule.warnings.regionMissing, { ...common, options }),
      field: "destination.region",
    });
    return out;
  }
  const region = rule.regions.find((r) => r.codes.includes(code));
  const known =
    region !== undefined ||
    rule.standardOnly.codes.includes(code) ||
    rule.separateTax.codes.includes(code);
  if (!known) {
    out.unknowns.push({
      ...warn(rule.warnings.regionUnknown, {
        ...common,
        region: code,
        known: [
          ...rule.regions.flatMap((r) => r.codes),
          ...rule.standardOnly.codes,
          ...rule.separateTax.codes,
        ]
          .sort()
          .join(", "),
      }),
      field: "destination.region",
    });
    return out;
  }
  out.evaluated = true;
  const step = (description: string, claims?: TraceStep["claims"]): TraceStep => ({
    step: rule.trace.step,
    ruleId: rule.id,
    description,
    ...(rule.trace.citation && { citation: rule.trace.citation }),
    ...(claims?.[0]
      ? { sourceUrl: claims[0].url, claims }
      : rule.trace.sourceUrl && { sourceUrl: rule.trace.sourceUrl }),
    // The region mapping and the buyer-type assumption have no claim-level evidence.
    verification: "unverified",
  });
  if (rule.separateTax.codes.includes(code)) {
    out.unknowns.push({
      ...warn(rule.separateTax.warning, { ...common, region: code, note: rule.separateTax.note }),
      field: "destination.region",
    });
  }
  if (!region) {
    out.trace.push(
      step(
        `${rule.regionName} ${code}: ${rule.separateTax.codes.includes(code) ? rule.separateTax.note : rule.standardOnly.note} The quote charges the ${dest.standardRatePct}% ${dest.taxName}.`,
      ),
    );
    return out;
  }
  const row = rowOf(region.reducedRatePct);
  if (!row)
    throw new Error(
      `${rule.id}: no ${rule.decidesCategory} rate of ${region.reducedRatePct}% in ${dest.iso2}`,
    );
  if (!rule.buyerTypes.includes(ctx.buyerType)) {
    out.trace.push(step(`${rule.regionName} ${code}, ${ctx.buyerType} buyer: ${rule.otherBuyers}`));
    return out;
  }
  out.ratePct = row.ratePct;
  const base = `country.reducedRates[ratePct=${row.ratePct}]`;
  const { claims } = countryClaimLinks(dest.iso2, [
    `${base}.ratePct`,
    `${base}.scope`,
    `${base}.appliesToImportGoods`,
  ]);
  out.trace.push(
    step(
      `${rule.regionName} ${code}: ${row.label} instead of the ${dest.standardRatePct}% ${dest.taxName}. ${row.scope} ${rule.trace.assumption}`,
      claims,
    ),
  );
  return out;
}
