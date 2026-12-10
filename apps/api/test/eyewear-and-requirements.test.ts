import { describe, expect, it } from "vitest";
import { buildCustomsDocuments } from "../src/customs/documents.js";
import { GUIDE_EVIDENCE } from "../src/customs/evidence-pack.js";
import { quoteLandedCost } from "../src/customs/quote.js";
import { evaluateShipmentRequirements } from "../src/customs/requirements.js";
import { classifyEyewear, resolveFdaProductCode } from "../src/customs/verticals/eyewear.js";

describe("eyewear vertical pack, requirements, and customs documents", () => {
  it("classifies optical products deterministically and maps verified Class 1 FDA codes", () => {
    expect(classifyEyewear({ category: "sunglasses", lensTint: "tinted" }).hs6).toBe("900410");
    expect(classifyEyewear({ category: "sunglasses", lensTint: "photochromic" }).hs6).toBe(
      "900410",
    );
    expect(classifyEyewear({ category: "rx_spectacles" }).hs6).toBe("900490");
    expect(classifyEyewear({ category: "rx_inserts" }).hs6).toBe("900490");
    expect(classifyEyewear({ category: "goggle_set" }).hs6).toBe("900490");
    expect(classifyEyewear({ category: "rx_lenses" }).hs6).toBe("900150");
    expect(classifyEyewear({ category: "frames_only" }).hs6).toBe("900311");

    expect(resolveFdaProductCode({ category: "rx_spectacles" })).toBe("HQG");
    expect(resolveFdaProductCode({ category: "frames_only" })).toBe("HQZ");
    expect(resolveFdaProductCode({ category: "sunglasses", isPrescription: false })).toBe("HQY");
    expect(resolveFdaProductCode({ category: "reading_glasses" })).toBe("HOI");
  });

  it("integrates eyewear classification directly into quoteLandedCost() when hs6 is omitted", () => {
    const res = quoteLandedCost({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      preferentialOriginProof: true,
      items: [
        {
          id: "auto_eyewear",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 20000, currency: "EUR" },
          taxMode: "net",
          vertical: "eyewear",
          verticalAttrs: { category: "rx_spectacles", lensMaterial: "polycarbonate" },
        },
      ],
    });

    expect(res.lines[0]?.hs6).toBe("900490");
    // Germany's goods-rate rule settles the standard rate for corrective spectacles: the only
    // unknown is the open question on the Swiss origin of assembled spectacles.
    expect(res.unknowns.map((u) => u.code)).toEqual(["ORIGIN_RULE_OPEN_QUESTION"]);
    expect(res.trace.some((t) => t.step === "vertical_classify")).toBe(true);
    expect(res.trace.some((t) => t.step === "goods_rate_standard")).toBe(true);
  });

  it("enforces US FDA Drop Ball (21 CFR 801.410) & Establishment Registration blockers", () => {
    const blocked = evaluateShipmentRequirements({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "USD",
      items: [
        {
          id: "us_rx",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 25000, currency: "USD" },
          taxMode: "net",
          vertical: "eyewear",
          verticalAttrs: { category: "rx_spectacles", lensMaterial: "glass" },
        },
      ],
    });

    expect(blocked.carrierHints.some((h) => h.value.includes("HQG"))).toBe(true);
    expect(blocked.requiredDocuments.some((d) => d.code === "FDA_DROP_BALL_CERT")).toBe(true);
    expect(
      blocked.requiredDocuments.find((d) => d.code === "FDA_DROP_BALL_CERT")?.reason,
    ).toContain("each finished glass lens for prescription use individually");
    expect(blocked.blockers.map((b) => b.code)).toContain(
      "US_FDA_ESTABLISHMENT_REGISTRATION_MISSING",
    );
    expect(blocked.blockers.map((b) => b.code)).toContain("US_FDA_DROP_BALL_EVIDENCE_MISSING");

    // Passing compliance IDs clears the blockers
    const cleared = evaluateShipmentRequirements({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "US" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "USD",
      merchantCompliance: {
        fdaEstablishmentRegistration: "3012345678",
        dropBallLotEvidenceId: "DB-2026-LOT-44",
      },
      items: [
        {
          id: "us_rx",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 25000, currency: "USD" },
          taxMode: "net",
          vertical: "eyewear",
          verticalAttrs: { category: "rx_spectacles", lensMaterial: "polycarbonate" },
        },
      ],
    });

    expect(cleared.blockers).toEqual([]);
  });

  it("links US FDA outputs to the evidenced guide's claims and labels the rest unverified", () => {
    const usLine = (verticalAttrs: Record<string, unknown>) =>
      evaluateShipmentRequirements({
        asOf: "2026-12-05",
        origin: { country: "JP" },
        destination: { country: "US" },
        incoterms: "DDP",
        buyerType: "B2C",
        currency: "USD",
        items: [
          {
            id: "l1",
            originCountry: "JP",
            quantity: 1,
            unitPrice: { amount: 9000, currency: "USD" },
            taxMode: "net",
            vertical: "eyewear",
            verticalAttrs,
          },
        ],
      });
    const guide = GUIDE_EVIDENCE["us-fda-eyewear"];
    const claimIds = (links?: { id: string }[]) => (links ?? []).map((c) => c.id);

    // Tinted non-prescription sunglasses: HQY, 21 CFR 886.5850, proven by the guide.
    const sun = usLine({ category: "sunglasses", lensTint: "tinted", lensMaterial: "glass" });
    const sunCode = sun.carrierHints.find((h) => h.code === "US_FDA_PRODUCT_CODE");
    expect(sunCode?.value).toContain("HQY");
    expect(sunCode?.verification).toBeUndefined();
    expect(claimIds(sunCode?.claims)).toContain("cls.sun.code");
    expect(sunCode?.sourceUrl).toBe(
      "https://muchasbananas.com/customs/compliance/us-fda-eyewear#claim-cls.sun.code",
    );
    // Non-prescription glass lenses are batch-sampled; only prescription glass is tested singly.
    const sunCert = sun.requiredDocuments.find((d) => d.code === "FDA_DROP_BALL_CERT");
    expect(sunCert?.reason).toContain("statistically significant sample");
    expect(sunCert?.reason).not.toMatch(/HQ[GYZ]|HOI/);
    expect(sunCert?.verification).toBeUndefined();
    expect(claimIds(sunCert?.claims)).toEqual([
      "imp.rule",
      "imp.batch",
      "imp.importer",
      "ent.irc",
      "imp.certificate",
    ]);
    // The guide's certificate claim is guidance ("should"); the proven reason says so.
    expect(sunCert?.reason).toContain("FDA guidance says a certificate should accompany each lot");

    // Every linked claim exists in the guide and is a fact.
    for (const out of [...sun.carrierHints, ...sun.requiredDocuments, ...sun.blockers]) {
      for (const c of out.claims ?? []) expect(guide?.claims[c.id]?.kind, c.id).toBe("fact");
    }

    // Unproven outputs say so.
    expect(sun.carrierHints.find((h) => h.code === "US_FDA_INTENDED_USE")?.verification).toBe(
      "unverified",
    );
    for (const code of [
      "US_FDA_ESTABLISHMENT_REGISTRATION_MISSING",
      "US_FDA_DROP_BALL_EVIDENCE_MISSING",
    ]) {
      expect(sun.blockers.find((b) => b.code === code)?.verification, code).toBe("unverified");
    }

    // Mappings the guide leaves open stay unverified.
    for (const attrs of [
      { category: "rx_inserts" },
      { category: "frames_only" },
      { category: "sunglasses", lensTint: "clear" },
      { category: "rx_spectacles" },
    ]) {
      const hint = usLine(attrs).carrierHints.find((h) => h.code === "US_FDA_PRODUCT_CODE");
      expect(hint?.verification, JSON.stringify(attrs)).toBe("unverified");
      expect(hint?.claims, JSON.stringify(attrs)).toBeUndefined();
    }
    const lens = usLine({ category: "rx_lenses" });
    expect(
      claimIds(lens.carrierHints.find((h) => h.code === "US_FDA_PRODUCT_CODE")?.claims),
    ).toContain("cls.rxlens.code");
    // Reading glasses: the guide cites no classification of them, so the certificate is unverified.
    const readers = usLine({ category: "reading_glasses" });
    expect(
      readers.requiredDocuments.find((d) => d.code === "FDA_DROP_BALL_CERT")?.verification,
    ).toBe("unverified");
    // A loose lens is not "eyeglasses or sunglasses": the guide leaves impact testing of it open.
    expect(lens.requiredDocuments.find((d) => d.code === "FDA_DROP_BALL_CERT")?.verification).toBe(
      "unverified",
    );
  });

  it("enforces EU MDR Class I (MDCG 2025-8) blockers for Rx eyewear but not non-Rx sunglasses", () => {
    const rxToEu = evaluateShipmentRequirements({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      items: [
        {
          id: "eu_rx",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 22000, currency: "EUR" },
          taxMode: "net",
          vertical: "eyewear",
          verticalAttrs: { category: "rx_spectacles" },
        },
      ],
    });

    const blockerCodes = rxToEu.blockers.map((b) => b.code);
    expect(blockerCodes).toContain("EU_MDR_DOC_MISSING");
    expect(blockerCodes).toContain("EU_MDR_AUTHORISED_REP_MISSING");
    expect(blockerCodes).toContain("EU_MDR_IMPORTER_MISSING");

    const nonRxSunToEu = evaluateShipmentRequirements({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      items: [
        {
          id: "eu_sun",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 18000, currency: "EUR" },
          taxMode: "net",
          vertical: "eyewear",
          verticalAttrs: { category: "sunglasses", isPrescription: false, lensTint: "tinted" },
        },
      ],
    });

    expect(nonRxSunToEu.blockers).toEqual([]);
  });

  it("validates KR PCCC, DAP consent, EU-IL Y864 docCode, and EUR.1 > €6,000 threshold", () => {
    // KR PCCC missing or invalid -> blocker; valid -> passes
    const krInvalid = evaluateShipmentRequirements({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "KR" },
      incoterms: "DAP",
      buyerType: "B2C",
      currency: "USD",
      buyerIdsProvided: { pccc: "INVALID123" },
      dapConsentConfirmed: false,
      items: [
        {
          id: "kr_1",
          hs6: "900410",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 12000, currency: "USD" },
          taxMode: "net",
        },
      ],
    });
    expect(krInvalid.blockers.map((b) => b.code)).toContain("INVALID_BUYER_ID_PCCC");
    expect(krInvalid.blockers.map((b) => b.code)).toContain("DAP_BUYER_CONSENT_REQUIRED");

    const krValid = evaluateShipmentRequirements({
      asOf: "2026-12-05",
      origin: { country: "CH" },
      destination: { country: "KR" },
      incoterms: "DAP",
      buyerType: "B2C",
      currency: "USD",
      buyerIdsProvided: { pccc: "P123456789012" },
      dapConsentConfirmed: true,
      items: [
        {
          id: "kr_1",
          hs6: "900410",
          originCountry: "CH",
          quantity: 1,
          unitPrice: { amount: 12000, currency: "USD" },
          taxMode: "net",
        },
      ],
    });
    expect(krValid.blockers).toEqual([]);

    // EU-IL Y864 docCode + EUR.1 threshold (> €6,000)
    const ilToDe = evaluateShipmentRequirements({
      asOf: "2026-12-05",
      origin: { country: "IL" },
      destination: { country: "DE" },
      incoterms: "DDP",
      buyerType: "B2C",
      currency: "EUR",
      items: [
        {
          id: "il_bulk",
          hs6: "900410",
          originCountry: "IL",
          quantity: 50,
          unitPrice: { amount: 15000, currency: "EUR" }, // €7,500 > €6,000
          taxMode: "net",
        },
      ],
    });
    expect(ilToDe.carrierHints.some((h) => h.value === "Y864")).toBe(true);
    const eur1 = ilToDe.requiredDocuments.find((d) => d.code === "EUR1_MOVEMENT_CERTIFICATE");
    expect(eur1).toBeDefined();
    expect(eur1?.sourceUrl).toBeUndefined();
    expect(eur1?.verification).toBe("unverified");
  });

  it("does not fall through to an invoice declaration when the origin-statement limit is unknown (AT)", () => {
    const shipment = (destination: string, rex?: string) =>
      evaluateShipmentRequirements({
        asOf: "2026-12-05",
        origin: { country: "CH" },
        destination: { country: destination },
        incoterms: "DDP",
        buyerType: "B2B",
        currency: "EUR",
        ...(rex ? { merchantCompliance: { rexOrApprovedExporterNumber: rex } } : {}),
        items: [
          {
            id: "tshirts",
            hs6: "610910",
            originCountry: "CH",
            quantity: 700,
            unitPrice: { amount: 1000, currency: "EUR" }, // €7,000
            taxMode: "net",
          },
        ],
      });

    const at = shipment("AT");
    const codes = at.requiredDocuments.map((d) => d.code);
    expect(codes).toContain("PREFERENTIAL_ORIGIN_PROOF");
    expect(codes).not.toContain("ORIGIN_DECLARATION");
    expect(at.unknowns.map((u) => u.code)).toContain("ORIGIN_PROOF_THRESHOLD_UNKNOWN");

    // An approved exporter may make an origin declaration whatever the value.
    const atRex = shipment("AT", "CHREX123");
    expect(atRex.requiredDocuments.map((d) => d.code)).toContain("ORIGIN_DECLARATION");
    expect(atRex.unknowns.map((u) => u.code)).not.toContain("ORIGIN_PROOF_THRESHOLD_UNKNOWN");
  });

  it("builds consistent Commercial Invoice, CN23, Origin Declaration, and FDA Drop Ball bundles", () => {
    const bundle = buildCustomsDocuments({
      orderId: "ORD-2026-001",
      invoiceNumber: "INV-2026-001",
      asOf: "2026-12-05",
      shipper: {
        name: "Example Eyewear AG",
        street: "Bahnhofstrasse 1",
        city: "Zurich",
        postalCode: "8001",
        country: "CH",
      },
      consignee: {
        name: "Jane Doe",
        street: "123 Market St",
        city: "San Francisco",
        postalCode: "94105",
        country: "US",
      },
      merchantCompliance: {
        fdaEstablishmentRegistration: "3012345678",
        dropBallLotEvidenceId: "LOT-2026-99",
      },
      quoteRequest: {
        origin: { country: "CH" },
        destination: { country: "US" },
        incoterms: "DDP",
        buyerType: "B2C",
        currency: "USD",
        shipping: { amount: 1500, currency: "USD" },
        preferentialOriginProof: true,
        items: [
          {
            id: "line_rx",
            description: "Prescription Performance Eyewear",
            originCountry: "CH",
            quantity: 2,
            unitPrice: { amount: 18000, currency: "USD" },
            taxMode: "net",
            netWeightGrams: 45,
            vertical: "eyewear",
            verticalAttrs: { category: "rx_spectacles", lensMaterial: "polycarbonate" },
          },
        ],
      },
    });

    expect(bundle.blockers).toEqual([]);
    expect(bundle.commercialInvoice.goodsSubtotalNet.amount).toBe(36000);
    expect(bundle.commercialInvoice.totalInvoiceValue.amount).toBe(37500);
    expect(bundle.cn23.totalNetWeightGrams).toBe(90);
    expect(bundle.fdaDropBallCertificate?.regulation).toBe("21 CFR 801.410");
    expect(bundle.fdaDropBallCertificate?.coveredLines[0]).toEqual({
      lineId: "line_rx",
      productCode: "HQG",
      testingMethod: "statistical_batch",
    });
  });
});
