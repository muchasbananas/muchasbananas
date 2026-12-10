/**
 * Which optional inputs a line needs for an exact duty (GET /v1/customs/inputs): the quantity
 * inputs of the measures that can apply to a code, a national code when an HS6 does not decide
 * the duty, and the origin when the measures differ by origin. Integrations call it once per
 * product to collect those inputs before quoting.
 */
import type { RulePack } from "../rulepack.js";
import type { TariffJurisdiction } from "../schemas.js";
import { QUANTITY_FIELDS, type QuantityField, quantityFields } from "./evaluate.js";
import { codesUnder, coversOrigin, dutySetOf, measuresBelow, measuresFor } from "./select.js";

export type InputField = QuantityField | "nationalCode" | "originCountry";

export interface InputRequirement {
  field: InputField;
  /** Why the duty can need it. */
  reason: string;
  /** The measures that need it. */
  measures: string[];
}

export interface InputsLookup {
  jurisdiction: TariffJurisdiction;
  hs6: string;
  nationalCode: string | null;
  effectiveAt: string;
  /** False when no duty data is loaded for the code on that date: nothing can be said. */
  loaded: boolean;
  /** Declarable codes under the HS6 in force on that date. */
  nationalCodes: string[];
  inputs: InputRequirement[];
}

const REASON: Record<QuantityField, string> = {
  netWeightGrams: "A duty is charged per net mass (per unit, in grams).",
  grossWeightGrams: "A duty is charged per gross mass, packing included (per unit, in grams).",
  volumeLitres: "A duty is charged per volume (per unit, in litres).",
  alcoholByVolumePct: "A duty is charged per litre of pure alcohol.",
  supplementaryUnits: "A duty is charged per supplementary unit (e.g. pairs), on the line.",
};

export function lookupInputs(
  pack: RulePack,
  jurisdiction: TariffJurisdiction,
  code: string,
  origin: string | null,
  effectiveAt: string,
  partyOf: (iso2: string) => string | null,
): InputsLookup {
  const hs6 = code.slice(0, 6);
  const nationalCode = code.length > 6 ? code : null;
  const set = dutySetOf(pack, jurisdiction);
  const nationalCodes = codesUnder(set, hs6, effectiveAt).map((g) => g.code);
  const all = measuresFor(set, hs6, nationalCode, effectiveAt);
  const below = nationalCode ? [] : measuresBelow(set, hs6, effectiveAt);
  const party = origin ? partyOf(origin) : null;
  const candidates = [...all, ...below].filter(
    (m) => origin === null || coversOrigin(m, origin, party),
  );
  const inputs: InputRequirement[] = [];
  if (below.length > 0) {
    inputs.push({
      field: "nationalCode",
      reason:
        "Measures are attached to national codes under this HS6, so the duty depends on the code.",
      measures: below.map((m) => m.id),
    });
  }
  if (origin === null && all.some((m) => !m.geo.include.includes("*"))) {
    inputs.push({
      field: "originCountry",
      reason:
        "Some measures apply only to goods of certain origins (preferences or trade remedies).",
      measures: all.filter((m) => !m.geo.include.includes("*")).map((m) => m.id),
    });
  }
  for (const field of QUANTITY_FIELDS) {
    const needing = candidates.filter((m) => quantityFields(m.duty).includes(field));
    if (needing.length > 0) {
      inputs.push({ field, reason: REASON[field], measures: needing.map((m) => m.id) });
    }
  }
  return {
    jurisdiction,
    hs6,
    nationalCode,
    effectiveAt,
    loaded: all.some((m) => m.kind === "mfn" || m.kind === "non_mfn_base"),
    nationalCodes,
    inputs,
  };
}
