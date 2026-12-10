import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseCanadaCbsaWorkbook } from "../src/sources/canada-cbsa.js";
import {
  parseUkTradeTariffCommodity,
  type UkTradeTariffJsonApiResponse,
} from "../src/sources/eu-xi.js";
import { crossCheckFxRates, parseEcbDailyXml } from "../src/sources/fx.js";
import { parseJapanChapterHtml } from "../src/sources/japan-html.js";
import { parseOpenFdaEyewear } from "../src/sources/openfda.js";
import { parseUsitcCh99Export, parseUsitcRowsForHs6 } from "../src/sources/usitc.js";

describe("government feed source parsers", () => {
  it("parses EU XI / UK GT JSON:API commodity with MFN, FTA, IL Y864 docCode, and UK VAT", () => {
    const payload: UkTradeTariffJsonApiResponse = {
      data: {
        id: "9004109100",
        type: "commodity",
        attributes: {
          goods_nomenclature_item_id: "9004109100",
          description: "Sunglasses with lenses optically worked",
        },
      },
      included: [
        {
          id: "m_mfn",
          type: "measure",
          relationships: {
            measure_type: { data: { id: "103", type: "measure_type" } },
            duty_expression: { data: { id: "d_mfn", type: "duty_expression" } },
            geographical_area: { data: { id: "1011", type: "geographical_area" } },
          },
        },
        { id: "d_mfn", type: "duty_expression", attributes: { formatted_base: "2.90 %" } },
        {
          id: "m_ch",
          type: "measure",
          relationships: {
            measure_type: { data: { id: "142", type: "measure_type" } },
            duty_expression: { data: { id: "d_free", type: "duty_expression" } },
            geographical_area: { data: { id: "CH", type: "geographical_area" } },
          },
        },
        { id: "CH", type: "geographical_area", attributes: { description: "Switzerland" } },
        {
          id: "m_il",
          type: "measure",
          relationships: {
            measure_type: { data: { id: "142", type: "measure_type" } },
            duty_expression: { data: { id: "d_free", type: "duty_expression" } },
            geographical_area: { data: { id: "IL", type: "geographical_area" } },
            measure_conditions: { data: [{ id: "cond_il", type: "measure_condition" }] },
          },
        },
        { id: "IL", type: "geographical_area", attributes: { description: "Israel" } },
        { id: "cond_il", type: "measure_condition", attributes: { document_code: "Y864" } },
        { id: "d_free", type: "duty_expression", attributes: { formatted_base: "0.00 %" } },
        {
          id: "m_vat",
          type: "measure",
          relationships: {
            measure_type: { data: { id: "305", type: "measure_type" } },
            duty_expression: { data: { id: "d_vat", type: "duty_expression" } },
            geographical_area: { data: { id: "1011", type: "geographical_area" } },
          },
        },
        { id: "d_vat", type: "duty_expression", attributes: { formatted_base: "20.00 %" } },
      ],
    };

    const { entry, vatRatePct } = parseUkTradeTariffCommodity(
      payload,
      "900410",
      "https://www.trade-tariff.service.gov.uk/xi/api/v2/commodities/9004109100",
      "2026-12-05",
    );

    expect(entry.mfnRatePct).toBe(2.9);
    expect(entry.ftaRates.CH?.ratePct).toBe(0);
    expect(entry.ftaRates.IL?.docCode).toBe("Y864");
    expect(vatRatePct).toBe(20);
  });

  it("parses USITC HTS rows with parent-to-leaf inheritance and Chapter 99 export", () => {
    const rows = [
      {
        htsno: "9004.10.00",
        indent: "1",
        description: "Sunglasses",
        general: "2%",
        special: "Free (A,AU,IL,KR,S,SG)",
      },
      {
        htsno: "9004.10.00.00",
        indent: "2",
        description: "Sunglasses",
        general: "",
        special: "",
      },
    ];

    const entry = parseUsitcRowsForHs6(
      rows,
      "900410",
      "https://hts.usitc.gov/reststop/search?keyword=900410",
      "2026-12-05",
    );

    expect(entry).not.toBeNull();
    expect(entry?.mfnRatePct).toBe(2);
    expect(entry?.ftaRates.CA?.program).toBe("USMCA");
    expect(entry?.ftaRates.SG?.ratePct).toBe(0);
    expect(entry?.ftaRates.KR?.ratePct).toBe(0);

    const ch99 = parseUsitcCh99Export(
      [
        { htsno: "9903.01.24", description: "Articles of China", general: "20%" },
        { htsno: "9903.01.25", description: "Baseline", general: "10%" },
        { htsno: "", description: "Note row", general: "" },
      ],
      "2026-12-05",
    );
    expect(ch99.headingCount).toBe(2);
    expect(ch99.headings[0]?.htsno).toBe("9903.01.24");
  });

  it("parses openFDA Class 1 eyewear codes and rejects Class 2 surgical HQJ/HQA", () => {
    const { overlay, warnings } = parseOpenFdaEyewear(
      [
        {
          product_code: "HQG",
          device_name: "Lens, Spectacle (Prescription)",
          regulation_number: "886.5844",
          device_class: "1",
          submission_type_id: "4",
        },
        {
          product_code: "HQZ",
          device_name: "Frame, Spectacle",
          regulation_number: "886.5842",
          device_class: "1",
          submission_type_id: "4",
        },
        {
          product_code: "HQY",
          device_name: "Sunglasses (Non-Prescription)",
          regulation_number: "886.5850",
          device_class: "1",
          submission_type_id: "4",
        },
        {
          product_code: "HOI",
          device_name: "Spectacles, Magnifying",
          regulation_number: "886.5840",
          device_class: "1",
          submission_type_id: "4",
        },
        {
          product_code: "HQJ",
          device_name: "Surgical device — MUST IGNORE",
          regulation_number: "886.5844",
          device_class: "2",
        },
      ],
      "2026-12-05",
    );

    expect(Object.keys(overlay.productCodes).sort()).toEqual(["HOI", "HQG", "HQY", "HQZ"]);
    expect(overlay.productCodes.HQJ).toBeUndefined();
    expect(warnings.some((w) => w.includes("HQJ"))).toBe(true);
  });

  it("parses Japan Customs Chapter HTML for WTO MFN and Switzerland EPA Free", () => {
    const html = `
      <table>
        <tr>
          <td>9004.10</td><td>000</td><td>Sunglasses</td>
          <td>8%</td><td></td><td>5.3%</td><td>Free</td><td>Switzerland: Free, EU: Free</td>
        </tr>
      </table>
    `;
    const entries = parseJapanChapterHtml(
      html,
      new Set(["900410"]),
      "https://www.customs.go.jp/english/tariff/2026_04_01/data/e_90.htm",
      "2026-12-05",
    );

    expect(entries["900410"]?.mfnRatePct).toBe(5.3);
    expect(entries["900410"]?.ftaRates.CH?.ratePct).toBe(0);
    expect(entries["900410"]?.ftaRates.DE?.program).toBe("Japan-EU EPA");
  });

  it("parses Canada CBSA official XLSX tariff workbook", () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ["Tariff Item", "Description of Goods", "MFN Tariff", "Applicable Preferential Tariffs"],
      ["9004.10.00.00", "Sunglasses", "5%", "UST: Free, SLT: Free, CEUT: Free, UKT: Free"],
      ["9001.50.00.00", "Spectacle lenses of other materials", "Free", "UST: Free"],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Chapter 90");
    const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;

    const entries = parseCanadaCbsaWorkbook(out, new Set(["900410", "900150"]), "2026-12-05");
    expect(entries["900410"]?.mfnRatePct).toBe(5);
    expect(entries["900410"]?.ftaRates.US?.program).toBe("CUSMA");
    expect(entries["900410"]?.ftaRates.CH?.program).toBe("Canada-EFTA FTA");
    expect(entries["900410"]?.ftaRates.GB?.program).toBe("Canada-UK TCA");
    expect(entries["900150"]?.mfnRatePct).toBe(0);
  });

  it("parses ECB daily XML and flags FX divergence > 2.5%", () => {
    const xml = `
      <gesmes:Envelope>
        <Cube>
          <Cube time='2026-12-05'>
            <Cube currency='USD' rate='1.0800'/>
            <Cube currency='CHF' rate='0.9400'/>
          </Cube>
        </Cube>
      </gesmes:Envelope>
    `;
    const ecb = parseEcbDailyXml(xml);
    expect(ecb.USD).toBe(1.08);
    expect(ecb.CHF).toBe(0.94);

    const okWarnings = crossCheckFxRates({ EUR: 1, USD: 1.085, CHF: 0.941 }, ecb);
    expect(okWarnings).toEqual([]);

    const badWarnings = crossCheckFxRates({ EUR: 1, USD: 1.25, CHF: 0.94 }, ecb);
    expect(badWarnings).toHaveLength(1);
    expect(badWarnings[0]).toContain("USD");
  });
});
