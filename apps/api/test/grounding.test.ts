import { describe, expect, it } from "vitest";
import { loadDefaultRulePack } from "../src/customs/rulepack.js";
import { isOfficialGovUrl } from "../src/customs/schemas.js";

describe("strict fact-grounding & official government citation enforcement", () => {
  const pack = loadDefaultRulePack();

  it("ensures every citation in rules/citations.json points to an official government/legal domain", () => {
    const entries = Object.values(pack.citations.citations);
    expect(entries.length).toBeGreaterThan(0);

    for (const c of entries) {
      expect(isOfficialGovUrl(c.url), `Citation "${c.id}" has non-government URL: ${c.url}`).toBe(
        true,
      );
    }
  });

  it("ensures every VAT rate, reduced rate, de minimis threshold, and buyer ID cites an existing verified citation", () => {
    const validIds = new Set(Object.keys(pack.citations.citations));

    for (const [iso2, country] of Object.entries(pack.vatAndDeMinimis.countries)) {
      expect(country.standardRateCitationIds.length).toBeGreaterThan(0);
      for (const id of country.standardRateCitationIds) {
        expect(validIds.has(id), `${iso2}.standardRateCitationIds references unknown "${id}"`).toBe(
          true,
        );
      }

      for (const r of country.reducedRates) {
        expect(r.citationIds.length).toBeGreaterThan(0);
        for (const id of r.citationIds) {
          expect(
            validIds.has(id),
            `${iso2}.reducedRates[${r.ratePct}] references unknown "${id}"`,
          ).toBe(true);
        }
      }

      for (const [dmName, dm] of Object.entries(country.deMinimis)) {
        if (!dm) continue;
        expect(dm.citationIds.length).toBeGreaterThan(0);
        for (const id of dm.citationIds) {
          expect(validIds.has(id), `${iso2}.deMinimis.${dmName} references unknown "${id}"`).toBe(
            true,
          );
        }
      }

      for (const b of country.checkoutBuyerIds) {
        expect(
          b.citationIds?.length ?? 0,
          `${iso2}.checkoutBuyerIds.${b.field} missing citationIds`,
        ).toBeGreaterThan(0);
        for (const id of b.citationIds ?? []) {
          expect(
            validIds.has(id),
            `${iso2}.checkoutBuyerIds.${b.field} references unknown "${id}"`,
          ).toBe(true);
        }
      }
    }
  });

  it("ensures every tariff entry, US Chapter 99 rule, and openFDA overlay cites an official gov URL", () => {
    for (const [jur, file] of Object.entries(pack.tariffs)) {
      expect(isOfficialGovUrl(file.sourceUrl), `Tariff file ${jur} non-gov URL`).toBe(true);
      if (file.lowValuePolicy) {
        expect(
          isOfficialGovUrl(file.lowValuePolicy.sourceUrl),
          `Low-value policy ${jur} non-gov URL`,
        ).toBe(true);
      }
      for (const [hs6, entry] of Object.entries(file.entries)) {
        expect(isOfficialGovUrl(entry.sourceUrl), `Tariff ${jur}/${hs6} non-gov URL`).toBe(true);
      }
    }

    for (const rule of pack.usCh99.rules) {
      expect(isOfficialGovUrl(rule.sourceUrl), `US Ch.99 ${rule.id} non-gov URL`).toBe(true);
    }

    expect(isOfficialGovUrl(pack.fdaEyewear.sourceUrl)).toBe(true);
    expect(isOfficialGovUrl(pack.fdaEyewear.dropBallRegulation.sourceUrl)).toBe(true);
  });
});
