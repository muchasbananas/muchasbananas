/**
 * VAT rates for imports of particular goods: which rate a country charges on importing goods of
 * a given HS code (and, where the code does not decide it, product attributes), with the claims
 * that prove it. Data: rules/goods-rates/<ISO2>.json. Page: /customs/goods-rates/<iso2>.
 */
import at from "../../../../rules/goods-rates/AT.json" with { type: "json" };
import be from "../../../../rules/goods-rates/BE.json" with { type: "json" };
import bg from "../../../../rules/goods-rates/BG.json" with { type: "json" };
import ca from "../../../../rules/goods-rates/CA.json" with { type: "json" };
import ch from "../../../../rules/goods-rates/CH.json" with { type: "json" };
import cz from "../../../../rules/goods-rates/CZ.json" with { type: "json" };
import de from "../../../../rules/goods-rates/DE.json" with { type: "json" };
import dk from "../../../../rules/goods-rates/DK.json" with { type: "json" };
import ee from "../../../../rules/goods-rates/EE.json" with { type: "json" };
import es from "../../../../rules/goods-rates/ES.json" with { type: "json" };
import fi from "../../../../rules/goods-rates/FI.json" with { type: "json" };
import fr from "../../../../rules/goods-rates/FR.json" with { type: "json" };
import gb from "../../../../rules/goods-rates/GB.json" with { type: "json" };
import gr from "../../../../rules/goods-rates/GR.json" with { type: "json" };
import hr from "../../../../rules/goods-rates/HR.json" with { type: "json" };
import hu from "../../../../rules/goods-rates/HU.json" with { type: "json" };
import ie from "../../../../rules/goods-rates/IE.json" with { type: "json" };
import it from "../../../../rules/goods-rates/IT.json" with { type: "json" };
import lt from "../../../../rules/goods-rates/LT.json" with { type: "json" };
import lu from "../../../../rules/goods-rates/LU.json" with { type: "json" };
import lv from "../../../../rules/goods-rates/LV.json" with { type: "json" };
import mt from "../../../../rules/goods-rates/MT.json" with { type: "json" };
import nl from "../../../../rules/goods-rates/NL.json" with { type: "json" };
import no from "../../../../rules/goods-rates/NO.json" with { type: "json" };
import pl from "../../../../rules/goods-rates/PL.json" with { type: "json" };
import pt from "../../../../rules/goods-rates/PT.json" with { type: "json" };
import se from "../../../../rules/goods-rates/SE.json" with { type: "json" };
import si from "../../../../rules/goods-rates/SI.json" with { type: "json" };
import sk from "../../../../rules/goods-rates/SK.json" with { type: "json" };
import { type GoodsRateEvidence, GoodsRateEvidenceSchema } from "./evidence.js";
import type { GoodsRateRule } from "./schemas.js";

const SITE = "https://muchasbananas.com";

/** Every file in rules/goods-rates must be listed here (checked in test/goods-rates.test.ts). */
const FILES: unknown[] = [
  at,
  be,
  bg,
  ca,
  ch,
  cz,
  de,
  dk,
  ee,
  es,
  fi,
  fr,
  gb,
  gr,
  hr,
  hu,
  ie,
  it,
  lt,
  lu,
  lv,
  mt,
  nl,
  no,
  pl,
  pt,
  se,
  si,
  sk,
];

export const GOODS_RATE_EVIDENCE: Record<string, GoodsRateEvidence> = Object.fromEntries(
  FILES.map((json) => {
    const doc = GoodsRateEvidenceSchema.parse(json);
    return [doc.country, doc];
  }),
);

/** The engine's view: rules per destination country. */
export const GOODS_RATE_RULES: Record<string, GoodsRateRule[]> = Object.fromEntries(
  Object.values(GOODS_RATE_EVIDENCE).map((doc) => [doc.country, doc.rules]),
);

export function goodsRatesPageUrl(iso2: string): string {
  return `${SITE}/customs/goods-rates/${iso2.toLowerCase()}`;
}

export interface ClaimRef {
  id: string;
  kind: "fact" | "policy";
  url: string;
}

/** Links to the claims that prove a rule, on its country's goods-rates page. */
export function ruleClaims(iso2: string, rule: GoodsRateRule): ClaimRef[] {
  const doc = GOODS_RATE_EVIDENCE[iso2.toUpperCase()];
  return rule.claims.map((id) => ({
    id,
    kind: doc?.claims[id]?.kind ?? "fact",
    url: `${goodsRatesPageUrl(iso2)}#claim-${encodeURIComponent(id)}`,
  }));
}

export interface GoodsLine {
  hs6: string | null;
  vertical?: string;
  verticalAttrs?: Record<string, unknown>;
}

export interface GoodsRateEvaluation {
  /** Some rule covers the line's HS code: the goods were evaluated, whatever the outcome. */
  covered: boolean;
  /** The lowest reduced rate that applies to these goods unconditionally. */
  applied: GoodsRateRule | null;
  /** Rules stating that the law leaves these goods at the standard rate. */
  standard: GoodsRateRule[];
  /**
   * Lower rates that may apply but that the quote cannot decide: a legal condition the request
   * does not establish, or goods the HS code alone does not identify.
   */
  possible: { rule: GoodsRateRule; unless: string }[];
}

type Match = "yes" | "no" | "undecided";

function matchGoods(rule: GoodsRateRule, line: GoodsLine): Match {
  if (!line.hs6 || !rule.hsPrefixes.some((p) => line.hs6?.startsWith(p))) return "no";
  if (!rule.vertical) return "yes";
  if (line.vertical !== rule.vertical.id || !line.verticalAttrs) return "undecided";
  const attrs = line.verticalAttrs;
  const hit = rule.vertical.anyOf.some((set) =>
    Object.entries(set).every(([key, values]) =>
      (values as unknown[]).includes(attrs[key] as unknown),
    ),
  );
  return hit ? "yes" : "no";
}

/**
 * Evaluates a line against a country's rules. A reduced rate is applied only when the goods are
 * identified and no condition attaches; anything less is reported in `possible`.
 */
export function evaluateGoodsRate(
  rules: readonly GoodsRateRule[],
  line: GoodsLine,
  asOf: string,
): GoodsRateEvaluation {
  const result: GoodsRateEvaluation = { covered: false, applied: null, standard: [], possible: [] };
  for (const rule of rules) {
    if (asOf < rule.effectiveFrom || (rule.effectiveTo !== null && asOf > rule.effectiveTo))
      continue;
    const m = matchGoods(rule, line);
    if (m === "no") continue;
    if (rule.kind === "standard") {
      // Only goods the rule identifies are known to stay at the standard rate.
      if (m === "yes") {
        result.covered = true;
        result.standard.push(rule);
      }
      continue;
    }
    result.covered = true;
    if (rule.kind === "conditional") {
      result.possible.push({ rule, unless: rule.condition ?? "" });
    } else if (m === "undecided") {
      result.possible.push({ rule, unless: `the goods are ${rule.goods}` });
    } else if (!result.applied || rule.ratePct < result.applied.ratePct) {
      result.applied = rule;
    }
  }
  const applied = result.applied;
  if (applied) {
    result.possible = result.possible.filter((p) => p.rule.ratePct < applied.ratePct);
  }
  return result;
}
