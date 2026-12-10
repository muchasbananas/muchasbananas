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

/** Every file in rules/goods-rates must be listed here (checked in the public evidence tests). */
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
