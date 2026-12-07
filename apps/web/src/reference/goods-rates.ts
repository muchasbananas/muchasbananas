/**
 * VAT rates for imports of particular goods: which rate a country charges on importing goods of
 * a given HS code (and, where the code does not decide it, product attributes), with the claims
 * that prove it. Data: rules/goods-rates/<ISO2>.json. Page: /customs/goods-rates/<iso2>.
 */
import es from "../../../../rules/goods-rates/ES.json" with { type: "json" };
import gb from "../../../../rules/goods-rates/GB.json" with { type: "json" };
import ie from "../../../../rules/goods-rates/IE.json" with { type: "json" };
import pt from "../../../../rules/goods-rates/PT.json" with { type: "json" };
import { type GoodsRateEvidence, GoodsRateEvidenceSchema } from "./evidence.js";

/** Every file in rules/goods-rates must be listed here (checked in the public evidence tests). */
const FILES: unknown[] = [es, gb, ie, pt];

export const GOODS_RATE_EVIDENCE: Record<string, GoodsRateEvidence> = Object.fromEntries(
  FILES.map((json) => {
    const doc = GoodsRateEvidenceSchema.parse(json);
    return [doc.country, doc];
  }),
);
