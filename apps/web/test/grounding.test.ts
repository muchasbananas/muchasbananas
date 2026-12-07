import { describe, expect, it } from "vitest";
import citations from "../../../rules/citations.json";
import fdaEyewear from "../../../rules/overlays/fda-eyewear.json";
import usCh99 from "../../../rules/overlays/us-ch99.json";
import vatAndDeMinimis from "../../../rules/overlays/vat-and-deminimis.json";
import ca from "../../../rules/tariffs/ca.json";
import ch from "../../../rules/tariffs/ch.json";
import eu from "../../../rules/tariffs/eu.json";
import gb from "../../../rules/tariffs/gb.json";
import jp from "../../../rules/tariffs/jp.json";
import sg from "../../../rules/tariffs/sg.json";
import us from "../../../rules/tariffs/us.json";
import { COUNTRY_EVIDENCE } from "../src/reference/evidence-pack.js";
import { isOfficialGovUrl } from "../src/reference/schemas.js";

describe("strict fact-grounding & official government citation enforcement", () => {
  const tariffs = { ca, ch, eu, gb, jp, sg, us };

  it("ensures every citation in rules/citations.json points to an official government/legal domain", () => {
    const entries = Object.values(citations.citations);
    expect(entries.length).toBeGreaterThan(0);

    for (const c of entries) {
      expect(isOfficialGovUrl(c.url), `Citation "${c.id}" has non-government URL: ${c.url}`).toBe(
        true,
      );
    }
  });

  it("ensures every VAT rate, reduced rate, de minimis threshold, and buyer ID cites an existing verified citation", () => {
    const validIds = new Set(Object.keys(citations.citations));

    for (const [iso2, country] of Object.entries(vatAndDeMinimis.countries)) {
      const idLists: [string, string[] | undefined][] = [
        [
          "standardRateCitationIds",
          "standardRateCitationIds" in country ? country.standardRateCitationIds : undefined,
        ],
        ...country.reducedRates.map((r): [string, string[] | undefined] => [
          `reducedRates[${r.ratePct}]`,
          "citationIds" in r ? r.citationIds : undefined,
        ]),
        ...Object.entries(country.deMinimis)
          .filter(([, dm]) => dm !== null)
          .map(([name, dm]): [string, string[] | undefined] => [
            `deMinimis.${name}`,
            dm && "citationIds" in dm ? dm.citationIds : undefined,
          ]),
        ...country.checkoutBuyerIds.map((b): [string, string[] | undefined] => [
          `checkoutBuyerIds.${b.field}`,
          "citationIds" in b ? b.citationIds : undefined,
        ]),
      ];

      if (COUNTRY_EVIDENCE[iso2]) {
        // Claim-level evidence replaces the registry: a legacy citation here would be served by
        // the API next to values whose proof lives in rules/evidence, without proving them.
        for (const [where, ids] of idLists) {
          expect(ids, `${iso2}.${where}: remove legacy citationIds (claim-level evidence)`).toBe(
            undefined,
          );
        }
        continue;
      }

      for (const [where, ids] of idLists) {
        expect(ids?.length ?? 0, `${iso2}.${where} missing citationIds`).toBeGreaterThan(0);
        for (const id of ids ?? []) {
          expect(validIds.has(id), `${iso2}.${where} references unknown "${id}"`).toBe(true);
        }
      }
    }
  });

  it("ensures every tariff entry, US Chapter 99 rule, and openFDA overlay cites an official gov URL", () => {
    for (const [jur, file] of Object.entries(tariffs)) {
      expect(isOfficialGovUrl(file.sourceUrl), `Tariff file ${jur} non-gov URL`).toBe(true);
      if ("lowValuePolicy" in file && file.lowValuePolicy) {
        expect(
          isOfficialGovUrl(file.lowValuePolicy.sourceUrl),
          `Low-value policy ${jur} non-gov URL`,
        ).toBe(true);
      }
      for (const [hs6, entry] of Object.entries(file.entries)) {
        expect(isOfficialGovUrl(entry.sourceUrl), `Tariff ${jur}/${hs6} non-gov URL`).toBe(true);
      }
    }

    for (const rule of usCh99.rules) {
      expect(isOfficialGovUrl(rule.sourceUrl), `US Ch.99 ${rule.id} non-gov URL`).toBe(true);
    }

    expect(isOfficialGovUrl(fdaEyewear.sourceUrl)).toBe(true);
    expect(isOfficialGovUrl(fdaEyewear.dropBallRegulation.sourceUrl)).toBe(true);
  });
});
