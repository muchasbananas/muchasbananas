/**
 * Reads the duty data in force on a date: the goods codes under an HS6, and the measures that
 * apply to a code for an origin.
 */
import type { RulePack } from "../rulepack.js";
import type { TariffFile, TariffJurisdiction } from "../schemas.js";
import { compileTariffFile } from "./legacy.js";
import { type DutySet, type GoodsCode, inForce, type Measure } from "./model.js";

const compiled = new WeakMap<TariffFile, DutySet>();

/** The jurisdiction's duty data: an injected set, or the compiled tariff file. */
export function dutySetOf(pack: RulePack, jur: TariffJurisdiction): DutySet {
  const injected = pack.dutySets?.[jur];
  if (injected) return injected;
  const file = pack.tariffs[jur];
  let set = compiled.get(file);
  if (!set) {
    set = compileTariffFile(file);
    compiled.set(file, set);
  }
  return set;
}

/** Declarable codes under `hs6` in force on `date`, in data order. */
export function codesUnder(set: DutySet, hs6: string, date: string): GoodsCode[] {
  return set.goodsCodes.filter((g) => g.hs6 === hs6 && g.declarable && inForce(g, date));
}

/** Every declarable code ever loaded under `hs6`, whatever its dates. */
export const allCodesUnder = (set: DutySet, hs6: string) =>
  set.goodsCodes.filter((g) => g.hs6 === hs6 && g.declarable);

/**
 * The nodes a measure can be attached to for this line: the code, its parents in force on `date`,
 * the HS6 and its heading and chapter.
 */
function attachmentPoints(set: DutySet, hs6: string, code: string | null, date: string) {
  const points = new Set<string>([hs6, hs6.slice(0, 4), hs6.slice(0, 2)]);
  let current = code;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    points.add(current);
    const node = set.goodsCodes.find((g) => g.code === current && inForce(g, date));
    current = node?.parent ?? null;
  }
  return points;
}

/** Measures in force on `date` attached to the line's code or (inherited) above it. */
export function measuresFor(
  set: DutySet,
  hs6: string,
  code: string | null,
  date: string,
): Measure[] {
  const points = attachmentPoints(set, hs6, code, date);
  return set.measures.filter(
    (m) =>
      inForce(m, date) &&
      (m.goodsCode === code ||
        (points.has(m.goodsCode) && (m.appliesToDescendants || m.goodsCode === hs6))),
  );
}

/**
 * Measures in force attached below `hs6` (to a national code). With only an HS6 the line's duty
 * then depends on which code it is declared under.
 */
export function measuresBelow(set: DutySet, hs6: string, date: string): Measure[] {
  return set.measures.filter(
    (m) => inForce(m, date) && m.goodsCode.startsWith(hs6) && m.goodsCode !== hs6,
  );
}

/** Whether a measure's geography covers an origin (or its party, e.g. "EU"). */
export function coversOrigin(m: Measure, origin: string | null, party: string | null): boolean {
  const keys = [origin, party].filter((k): k is string => k !== null);
  if (keys.some((k) => m.geo.exclude.includes(k))) return false;
  return m.geo.include.includes("*") || keys.some((k) => m.geo.include.includes(k));
}
