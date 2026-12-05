# Duty matrix: sources, data model, evidence, and plan

Status: research and design proposal. Nothing here is implemented.
Research date: 2026-12-05. All "observed" statements below come from requests made on that date with a generic User-Agent and no credentials. Items marked **UNVERIFIED** were not confirmed against a live source.

## 0. Findings in brief

1. Coverage is a stub. `rules/tariffs/*.json` holds 4 to 6 HS6 entries per jurisdiction (25 KB in total). DESIGN.md §1.4 claims "~5,300 HS6 codes". The CN 2026 PDF has 5,616 distinct 6-digit prefixes across 9,776 CN8 codes (our extraction). The UK and XI tariffs each have about 16,800 declarable 10-digit commodity codes.
2. HS6 alone does not identify a duty. Inside one HS6 code, rates differ by national subdivision, such as CN8, TARIC10, HTS8/10, or TN8. HS6 0702.00 (tomatoes) in the EU has entry-price bands per season. In the US it has two seasonal 8-digit lines with specific duties. The quote API must accept a national code, or return a range and an `unknowns[]` entry.
3. A single `mfnRatePct` cannot carry the observed data:
   - EU CN 2026: 1,066 lines contain a specific-duty unit (€/100 kg, €/hl, €/kg, €/p/st).
   - US HTS: 1,120 general-column rates are specific or other, and 662 are compound.
   - CH: of 89,366 duty rows for chapters 01 to 30, 88,423 are "per 100 kg gross".
   - CA: 330 MFN cells are not plain ad valorem.
   - JP: rates depend on value per kg, for example onions 0703.10.
   - SG: all 564 dutiable lines are specific, per litre of alcohol or per kg.
4. EU source: the competent authority (European Commission, DG TAXUD) publishes TARIC in three forms, which are public and need no credentials:
   - a SOAP web service
   - daily XLSX delta files
   - monthly full XLSX extracts on a public CIRCABC group

   The legal text for MFN rates is the annual CN Implementing Regulation in the OJ (Regulation (EU) 2025/1926 for 2026), which has a signed PDF. The UK XI API is an HMRC replica of TARIC. It is not the EU's competent authority, so under AGENTS.md it may serve only as a cross-check and never as the cited source for an EU claim.
5. Discrepancy to resolve before further EU work:
   - TARIC (SOAP) and XI both show measure type 107 "Low-value consignment customs duty" (R0382/26, 3.000 EUR) with validity start **2026-11-01**.
   - `rules/tariffs/eu.json` has `lowValuePolicy.effectiveFrom: "2026-07-01"`, and the TARIC footnote TM01066 text says "From 1 July 2026 until 1 July 2028".
   - The two dates disagree. This needs a maintainer decision (see §6).
6. Stale or deprecated inputs in the current ingesters:
   - `japan-html.ts` points at the 2026-04-01 schedule. Japan Customs lists a 2026-12-03 edition.
   - `uk-gt.ts` and `eu-xi.ts` use `/api/v2/...` paths without the `/uk` or `/xi` prefix. The UK docs list "Paths without /uk or /xi are deprecated".
   - The UK docs say rate limiting applies from September 2026 and that a higher limit needs developer-portal OAuth credentials.

## 1. Sources per jurisdiction

Legend: **Observed** means we fetched it. **Docs** means the statement is quoted or summarised from the linked official page. **UNVERIFIED** means it was not confirmed.

### 1.1 Summary table

| Jur. | Best primary machine-readable source | Format | Licence / reuse | Update cadence | Auth / limits | Beyond ad valorem |
|---|---|---|---|---|---|---|
| EU | TARIC (DG TAXUD): monthly full extract on CIRCABC + daily delta ZIP + SOAP `goodsMeasForWs`. Law: CN Implementing Reg. (EU) 2025/1926 (OJ L, 31.10.2025) + the measure's own legal act (TARIC `regulation_id`) | XLSX (monthly, daily), SOAP/XML, signed PDF (OJ) | EC reuse decision 2011/833/EU; europa.eu content CC BY 4.0 "unless otherwise indicated" (Docs) | TARIC daily, Mon–Fri after 19:00 (Docs; observed daily files 2026-10-23…2026-12-04); monthly extract as at the 1st (Docs); CN yearly | None observed. CIRCABC group metadata: "public and not password-protected. No registration is mandatory." | Yes: specific, compound, MIN/MAX, entry price, agricultural components (EA/ADSZ/ADFM, Meursing), tariff quotas (order numbers), suspensions, AD/CVD with company additional codes, retaliatory "additional duties", low-value flat duty, handling fee |
| GB | UK Trade Tariff API (HMRC), `/uk/api/...` | JSON:API | OGL v3.0 (Docs footer) | Daily (observed `updates/latest`: CDS daily extract applied 2026-12-05T05:20Z) | Anonymous on `www.` host still works (observed). From Sept 2026 rate-limited; dev portal gives 750 req/min per key, OAuth2 client_credentials, on `api.trade-tariff.service.gov.uk` (Docs). Anonymous limit: **UNVERIFIED** | Yes: same TARIC-style measure model (components, conditions, quotas with order numbers, trade remedies, suspensions) |
| US | USITC HTS REST (`hts.usitc.gov/reststop`) | JSON, CSV, PDF | US federal work (public domain): **UNVERIFIED** on site | 24 revisions in 2026 as of 2026-12-05 (observed `releaseList`; current "2026HTSRev23", start 11/10/2026) | None observed | General/special/other columns: specific, compound (`$1.104/kg + 14.9%`), seasonal lines, quota references; Ch. 99 additional duties (3,112 rows). AD/CVD **not** in HTS: CBP ADCVD (SPA, API not confirmed) and Commerce/Federal Register |
| CA | CBSA Customs Tariff schedule XLSX (`01-99-2026-3-eng.xlsx`) | XLSX, PDF, ZIP | **UNVERIFIED** (CBSA terms page 404 on probed URLs) | Several consolidated editions per year (observed `-0` … `-3` for 2026) | None observed | 28 rate columns (MFN, General Tariff, 25 preferential treatments, plus `CAD`, meaning not checked); specific (`2.82¢/kg`) and other; TRQ items (within/over access). Surtaxes and SIMA AD/CVD separate (CBSA "Measures in force", HTML) |
| JP | Japan Customs "Japan's Tariff Schedule" HTML per chapter (reference); statute via e-Gov Law API v2 | HTML (Shift_JIS); XML (base64 in JSON) | Japan Customs: Public Data License 1.0 (Docs) | Editions observed 2026-01-01, 04-01, 07-09, 08-01, 08-08, 10-31, 12-03 | None observed | General / Temporary / WTO / GSP / LDC / per-EPA columns; value-dependent formulas ("5% or (73.70 yen – value)/kg, whichever is the less"); TRQ; AD/CVD **UNVERIFIED** |
| CH | BAZG "Kostenlose Datenlieferungen" XLSX (duty rates by chapter, tariff_8_digit, FTA list) | XLSX | FAQ: reuse allowed "unter Berücksichtigung der Lizenzbestimmungen unter Quellenangabe"; files "unverbindlich" (Docs). Exact licence text **UNVERIFIED** | Data "in der Regel monatlich" (FAQ); page last update 26.11.2026 | None observed | Nearly all specific (CHF per 100 kg gross, per piece, per litre); seasonal periods; preferential by country group with direct-transport flag; quotas (text reference). Industrial tariffs abolished since 2024. AD regime: none known, **UNVERIFIED** |
| SG | Singapore Customs "List of Dutiable Goods" PDF; law: Customs (Duties) Order (SSO `SL/CA1960-OR4`) | PDF, HTML | **UNVERIFIED** | Ad hoc (e.g. tobacco change 12 Feb 2026 per Circular 04/2026, not opened) | None observed | 564 dutiable HS8 lines (liquor, tobacco, motor vehicles, petroleum), specific per litre of alcohol / kg; customs vs excise columns; everything else non-dutiable |

### 1.2 EU

The EU has three candidate sources.

| Source | Evidence | Role |
|---|---|---|
| TARIC (DG TAXUD) | Competent authority's integrated tariff. Each measure carries its legal act (`regulation_id`, e.g. `R2261/98`, `R1926/25`, `R0382/26`) | **Primary data source** |
| CN Implementing Regulation (EU) 2025/1926 | The law for conventional (MFN) rates, nomenclature, entry-price Annex 2, and WTO quota notes | **Legal pinpoint** for MFN cells |
| Access2Markets (DG TRADE) | Probe of `/access-to-markets/api/v2/tariffs` returned 404. Public API **UNVERIFIED**. It is a secondary presentation of TARIC | Not used |
| UK XI API (HMRC) | Matches TARIC on sampled codes (see below), but HMRC is not the EU authority and the XI tariff is the Windsor Framework application of EU measures in Northern Ireland | **Cross-check only** |

What we observed on each TARIC surface:

- **SOAP web service.** The WSDL is at `https://ec.europa.eu/taxation_customs/dds2/taric/services/goods?wsdl`. Its operations are `goodsDescrForWs(goodsCode, languageCode, referenceDate)` and `goodsMeasForWs(goodsCode, countryCode, referenceDate, tradeMovement)`.
  - Calls without auth returned HTTP 200.
  - Measures carry validity dates, `regulation_id`, `duty_rate` as a string (e.g. `2.900 % `, `3.000 EUR `, `184.800 EUR DTN `), measure type, footnotes, additional code, and order number.
  - **Limitation (observed):** for 0702000000 / MA, measure type 103 "Third country duty" (R1926/25, 2026-11-01 to 2026-12-20) came back with **no `duty_rate`**. The entry-price bands are conditions, and SOAP does not return them. SOAP is therefore lossy for conditional duties and suitable only for spot checks and deep links.
  - A non-declarable code (`0702000007`) returned an empty measure list, not an error.
- **Daily delta.** The list is at `daily_publications.jsp`. Each "Download" link goes through two 302 redirects to `downloadcsv?...DDS2-TARIC.zip`, and the redirects need cookies.
  - The file for 2026-12-04 19:23 is 63,640 bytes, sha256 prefix `7c6648a72acefbb6`.
  - It contains 7 XLSX files: Goods_Nomenclature, Add_Codes, Certificates, Footnotes, Measures, Measure_Conditions, and Measure_Footnotes.
  - `Measures` has 456 data rows, mostly anti-dumping (types 552, 553, 554) with company additional codes (e.g. `88IT` "Bridgestone (Tianjin) Tire Company Limited").
  - Duties are encoded as text, e.g. `Cond:  A cert: D-018 (01):23.940 % ; A (01):24.010 % `.
  - The explainer calls the daily files "still in a development phase and are subject to modifications".
- **Monthly full extract.** It is published on CIRCABC group `0e5f18c2-4b2f-42e9-aed4-dfe50ae1263b` ("TARIC and Quota data and information").
  - `GET https://circabc.europa.eu/service/circabc/groups/<id>?guest=true` returned 200, with `isPublic: True` and the description quoted in the table.
  - The library listing through the REST API returned 401 or 404 without a session, and the UI is a single-page app. **The exact monthly file URLs were not retrieved: UNVERIFIED.**
  - The explainer PDF ("Explanations for the TARIC database extractions", Rev. 11, 9 June 2026; fetched from `circabc.europa.eu/sd/a/3d892b27-…/Explanation for the Taric database extractions.pdf`) names "Duties Import 01-99.xlsx", measure conditions, quotas, legal bases, Meursing tables, and others.
  - Per the explainer, the extracts reflect "the first day of the month" and "contain all applicable data on the reference day and all data applicable after that day".
- **Consultation HTML.** `measures.jsp` is rendered client-side and our curl returned only scaffolding. It is useful as a **deep link** for humans and for highlighted capture in a real browser, not for parsing.
- **CN 2026 legal text.**
  - The OJ PDF `https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=OJ:L_202501926` is 14,185,342 bytes and 1,105 pages, sha256 prefix `103bc36c6357d67e`.
  - Example rows: `9004 10 10 – – With lenses optically worked …  2,9  p/st` and, in Annex 2, the 0702 00 entry-price bands (`8,8 + 1,7 €/100 kg/net (1)` …).
  - A signed version is linked (`TXT/SIG`). The EUR-Lex HTML variant returned only about 9 KB of text, so the PDF is the parseable artefact.

XI and TARIC agreed on the sampled codes:

| Code | Measure | TARIC (SOAP) | XI API |
|---|---|---|---|
| 9004101000 | 103 | 2.9% (R2261/98) | 2.90% (legal act R9822610) |
| 6109100010 | 103 | 12% (R1734/96) | 12.00% |
| both | 107 | 3.000 EUR from 2026-11-01 | €3.00 from 2026-11-01 |
| both | 800 | 2.000 EUR from 2026-11-01 | €2.00 from 2026-11-01 |

Recommendation: use the TARIC monthly full extract plus daily deltas as the bulk source, once the CIRCABC file URLs are confirmed. Keep the SOAP service for per-code verification and capture. Use the CN regulation PDF for the MFN legal pinpoint. Run XI as an automated divergence detector, and never use it as a citation.

### 1.3 GB

- `GET /api/v2/commodities/9004109100` (deprecated path) returned 200 with 299,264 bytes of JSON:API. `GET /api/v2/commodities/0702009907` returned 200.
- Measures carry structured `measure_component` objects: `duty_amount`, `monetary_unit_code`, `measurement_unit_code`, `measurement_unit_qualifier_code`, and `duty_expression_id`. They also carry conditions, permutations, order numbers, and legal acts. The UK data model is TARIC-derived.
- Example, 0702009907 from origin 1011 (erga omnes): MFN is `8.00%` from 2026-11-01 to 2027-05-14. Seasonal preferences for MA and LB are 3.50% over the same window.
- `goods_nomenclatures/section/{1..21}` enumerates the tree: 25,946 nodes and 16,794 declarable codes for UK, and 16,797 for XI.
- The legal source is "The Tariff of the United Kingdom" reference document under the Customs Tariff (Establishment) (EU Exit) Regulations 2020, plus the preferential-arrangement regulations and trade-preference notices. **Pinpoint URLs were not collected: UNVERIFIED.** The HMRC API is "official guidance from the competent authority" (rank 2) and is acceptable for bulk data. Featured facts still need the reference-document pinpoint.
- The CDS daily tariff extract named in `updates/latest` (`tariff_dailyExtract_v1_20261204T235959.gzip`) is the HMRC upstream feed. Public access to it is **UNVERIFIED** and probably requires an SDES subscription.

### 1.4 US

- `exportList?from=0101&to=9999&format=JSON&styles=false` returned the full HTS in one request: 12.6 MB in 3.3 s, sha256 prefix `532e0c00ff4300e1`.
  - It has 35,805 rows. Of these, 6,858 are 8-digit lines and 19,949 are 10-digit lines, across 5,669 HS6 codes (chapter 99 excluded).
  - Each row has `general`, `special` (program letters, e.g. `Free (AU,BH, CL,CO,D,E,IL, JO,KR,MA, OM,P,PA,PE,S,SG)`), `other`, `units`, `footnotes`, `quotaQuantity`, and `additionalDuties`.
  - The field name `addiitionalDuties` is misspelt in the source.
- `file?release=currentRelease&filename=finalCopy` is the full PDF (18.8 MB). The HTS is the legal instrument (19 U.S.C. §1202). The PDF edition is the pinpoint source for quotes.
- The Ch. 99 notes (`getChapterNotes?doc=99`, 5.3 MB text) define the additional-duty programs. The current `us-ch99.json` overlay models these.
- AD/CVD:
  - `trade.cbp.dhs.gov/ace/adcvd/adcvd-public/` returns a single-page-app shell, and a guessed API path returned the same HTML. The API is **UNVERIFIED**.
  - `aceservices.cbp.dhs.gov` did not resolve.
  - The Federal Register API (`federalregister.gov/api/v1/documents.json`) works and carries the legal AD/CVD orders.
  - Recommendation: do not compute AD/CVD for the US. Flag it as a blocker when the HTS10 is in scope of an order, because rates are company-specific and cash deposits change on review.

### 1.5 CA

- The XLSX is 3.9 MB with 23,023 rows. Its columns are `TARIFF, EFF_DATE_DESC, …, UOM, MFN, GT, AUT, NZT, CCCT, LDCT, GPT, UST, MXT, CIAT, CT, CRT, IT, NT, SLT, PT, COLT, JT, PAT, HNT, KRT, CEUT, UAT, CPTPT, UKT, CPUKT, IDT, CAD`.
  - Effective dates are Excel serials.
  - It has 7,372 tariff items with an MFN cell (5,137 Free, 1,905 ad valorem, 330 other).
- Legal source: the Customs Tariff (S.C. 1997, c. 36), Schedule. The Justice Laws XML (`laws-lois.justice.gc.ca/eng/XML/C-54.011.xml`, 914 KB) does **not** contain the tariff-item rows (no hit for `0702.00`). The CBSA consolidated PDF is the pinpoint artefact.
- SIMA "Measures in force" (`cbsa-asfc.gc.ca/sima-lmsi/mif-mev/menu-eng.html`) is HTML (date modified 2026-09-17). The page says SIMA findings prevail over the list (search summary, **not re-read**).
- Surtax orders (for example, countermeasures) are separate Orders in Council in the Canada Gazette. **Not inventoried.**

### 1.6 JP

- The English schedule's index says: "This information is for reference only, not for official use. Please refer to the relevant statutory publications in Japanese for confirmation." The Japanese index says "あくまでご参考としてご利用ください" ("Please use this for reference only"; author's translation).
- Chapter pages (`data/e_07.htm`, Shift_JIS, ~570 KB) contain these columns: General, Temporary, WTO, GSP, LDC, about 20 EPA columns, unit, and law codes. Example: 0702.00-000 tomatoes, General 5%, Temporary 3%, WTO Free, …
- The e-Gov Law API v2 works without auth.
  - `GET laws.e-gov.go.jp/api/2/law_data/143AC0000000054` returns 関税定率法 (Customs Tariff Act; revision `…_20260601_508AC0000000005`) as base64 XML: 7.9 MB, with 11,943 `TableRow`s in the appended table.
  - The statutory general rate is present (トマト … 五％).
  - Temporary rates sit in 関税暫定措置法 (Act on Temporary Measures concerning Customs). EPA rates sit in each agreement's annex.
- Recommendation: use the customs.go.jp schedule for bulk data. It is published by the competent authority, but it is a self-declared reference. Machine-verify the General and Temporary columns against e-Gov statute XML. Cite EPA cells to the agreement annex (MOFA) for featured facts only.

### 1.7 CH

- The BAZG data page lists 29 XLSX files, including `duty_rates_chapter_01_to_30.xlsx` (10.7 MB), `_31_to_63`, `_64_to_83`, `_84_to_97`, `tariff_8_digit.xlsx`, `FTA_Free_Trade_Agreements_List_Rules.xlsx`, and file descriptions.
- Duty rows have these columns: TN8, ZCO code (relief code), rate type NT/PR, country-group number and name, calculated rate (CHF), validity from/to, assessment basis (e.g. `per 100 kg gross`), direct-transport flag, and seasonal period.
- `tariff_8_digit.xlsx` has 10,203 TN8 rows. Chapters 01–30 have 47 country groups.
- xtares (`xtares.admin.ch`) is a session-based web application with no stable per-code URL that we observed. Highlighted capture needs a scripted browser session.
- The legal source is the Zolltarifgesetz (SR 632.10) Annex 1 (Generaltarif, PDF per FAQ) plus the FTA ordinances on Fedlex. **Pinpoints not collected.**
- Many specific duties are assessed on **gross** weight, including packaging. This is a distinct input from net mass.

### 1.8 SG

- The List of Dutiable Goods PDF (79 KB, 564 HS8 lines) has two duty columns, Customs Duty and Excise Duty. Example: `22030011 Stout or porter … $16.00 per litre of alcohol  $60.00 per litre of alcohol`.
- The overview page (last updated 9 March 2026) says "Goods not subject to customs or excise duty are non-dutiable, although GST may still apply unless exempted". This sentence supports the **absence** claim for every other code. Its legal pinpoint is the Customs (Duties) Order schedule (`sso.agc.gov.sg/SL/CA1960-OR4`, observed 200, "Current version as at 06 Dec 2026"). Row-level parse **not attempted**.
- Excise duty is due on imports as well, so the model must carry it as a measure type that applies at import.

## 2. Duty data model

### 2.1 Design principles

- **Measure-based, TARIC-shaped.** TARIC, the UK API, and (implicitly) every other source model duty as measures attached to a goods code, with a geographical area, validity, an optional quota or additional code, conditions, and a duty expression. Adopt that shape for all jurisdictions, and map columnar sources (CA, US, JP, CH) into it.
- **Duty as an expression tree, not a number.** The evaluator interprets the tree. Unknown or unsupported nodes evaluate to `unknown`, never to 0.
- **National code granularity.** Key measures by the national code (CN8/TARIC10, UK10, HTS8/10, CA10, JP9, CH TN8, SG HS8), and keep `hs6` as a derived index.
- **Bitemporal.** `validFrom`/`validTo` record legal applicability. `knownFrom`/`knownTo` record when our ruleset asserted the row. Rows are append-only, and corrections close `knownTo` and add a new row.
- **Provenance on every row**, pointing at an archived raw artefact by hash and a locator inside it.
- **Decimals as strings.** Use exact decimal strings or scaled integers. No floats, to match the integer minor-unit discipline in `money.ts`.

### 2.2 Zod sketch

```ts
import { z } from "zod";

const Decimal = z.string().regex(/^-?\d+(\.\d+)?$/); // exact; parsed to scaled bigint in the evaluator
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Sha256 = z.string().regex(/^[a-f0-9]{64}$/);

// ---------- provenance ----------
export const RawArtifactSchema = z.object({
  sha256: Sha256,                       // content address; archive key = raw/<sha256>
  sourceId: z.string(),                 // registry key, e.g. "eu.taric.monthly", "us.hts.exportList"
  requestUrl: z.string().url(),         // exact URL incl. query
  retrievedAt: z.string().datetime(),
  httpStatus: z.number().int(),
  contentType: z.string(),
  bytes: z.number().int(),
  sourceVersion: z.string().nullable(), // "2026HTSRev23", "TARIC_20261204_1923", "2026_12_03", e-Gov revision id
});

export const LocatorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("xlsx"), file: z.string().optional(), sheet: z.string(), row: z.number().int(), cols: z.array(z.string()) }),
  z.object({ kind: z.literal("jsonPointer"), pointer: z.string() }),           // RFC 6901
  z.object({ kind: z.literal("xpath"), path: z.string() }),
  z.object({ kind: z.literal("pdf"), page: z.number().int(), lineRange: z.tuple([z.number(), z.number()]) }),
  z.object({ kind: z.literal("html"), cssPath: z.string(), textOffset: z.tuple([z.number(), z.number()]).optional() }),
]);

export const LegalActRefSchema = z.object({
  id: z.string(),                 // "CELEX:32025R1926", "TARIC:R1926/25", "19 USC 1202 HTS 2026 Rev 23", "SR 632.10 Anhang 1"
  url: z.string().url(),          // ELI / EUR-Lex / Fedlex / SSO / e-Gov
  pinpoint: z.string(),           // "Annex I, Part Two, CN 9004 10 10"
  versionInForce: z.string().nullable(),
});

export const ProvenanceSchema = z.object({
  artifact: Sha256,               // -> RawArtifact
  locator: LocatorSchema,
  extractedText: z.string(),      // the raw cell/row text the value was parsed from, verbatim
  deepLink: z.string().url().nullable(), // human-facing per-code page at the source, if one exists
  legalBasis: LegalActRefSchema.nullable(),
  parser: z.string(),             // "ingest/eu-taric@<git sha>"
});

// ---------- quantities ----------
export const UnitSchema = z.object({
  measure: z.enum(["mass", "volume", "count", "alcohol_volume", "energy", "area", "length", "value"]),
  unit: z.string(),               // "kg" | "100kg" | "t" | "l" | "hl" | "item" | "pair" | "1000items" | "MWh" | "m2" ...
  qualifier: z.enum(["net", "gross", "drained", "dry_matter", "pure_alcohol", "sugar", "none"]).default("none"),
});

// ---------- duty expression ----------
export type DutyExpr =
  | { op: "free" }
  | { op: "adValorem"; pct: string }
  | { op: "specific"; amount: string; currency: string; per: z.infer<typeof UnitSchema>; perQuantity: string } // 1.7 EUR per 100 kg net -> perQuantity "100", unit "kg", net
  | { op: "sum"; terms: DutyExpr[] }                         // compound: 8.8% + 1.7 EUR/100 kg
  | { op: "max"; terms: DutyExpr[] }                         // "whichever is the greater"
  | { op: "min"; terms: DutyExpr[] }                         // "whichever is the less"
  | { op: "clamp"; expr: DutyExpr; min?: DutyExpr; max?: DutyExpr } // TARIC MIN/MAX components
  | { op: "valueFormula"; text: string; perUnit: z.infer<typeof UnitSchema>; ceilingPerUnit: string; currency: string } // JP "(73.70 yen - value)/kg"
  | { op: "agriComponent"; kind: "EA" | "EAR" | "ADSZ" | "ADSZR" | "ADFM" | "ADFMR" } // needs Meursing additional code
  | { op: "unparsed"; raw: string };                         // evaluator -> unknown

// ---------- conditions (disjunctive list of guarded outcomes) ----------
export const ConditionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("document"), code: z.string(), present: z.boolean() }),       // TARIC D008, Y929, N954; CH ZCO
  z.object({ kind: z.literal("additionalCode"), type: z.string(), code: z.string() }),    // AD company code, Meursing 7xxx
  z.object({ kind: z.literal("unitPrice"), per: UnitSchema, perQuantity: Decimal, gte: Decimal.optional(), lt: Decimal.optional(), currency: z.string() }), // entry price, JP value/kg
  z.object({ kind: z.literal("season"), from: z.string().regex(/^\d{2}-\d{2}$/), to: z.string().regex(/^\d{2}-\d{2}$/) }),
  z.object({ kind: z.literal("endUse"), code: z.string() }),
  z.object({ kind: z.literal("withinQuota"), quotaId: z.string() }),
  z.object({ kind: z.literal("directTransport"), required: z.boolean() }),                // CH Direktbeförderung
  z.object({ kind: z.literal("unsupported"), raw: z.string() }),
]);
export const GuardedDutySchema = z.object({
  when: z.array(ConditionSchema),          // all must hold
  duty: z.custom<DutyExpr>(),
  action: z.enum(["apply", "prohibit", "noDuty"]).default("apply"),
});

// ---------- geography ----------
export const GeoRefSchema = z.object({
  include: z.array(z.string()),            // ISO2 or group id: "TARIC:1011" (erga omnes), "TARIC:2020" (GSP), "CH:100002" (EFTA), "CA:CPTPT"
  exclude: z.array(z.string()).default([]),
});
export const GeoGroupSchema = z.object({   // membership is itself bitemporal + provenanced
  id: z.string(), members: z.array(z.string()), validFrom: IsoDate, validTo: IsoDate.nullable(),
  provenance: z.array(ProvenanceSchema),
});

// ---------- preference ----------
export const ProofOfOriginSchema = z.object({
  code: z.string(),                        // "statement_on_origin" | "EUR.1" | "REX" | "importer_knowledge" | "CA:CUSMA_cert" ...
  docCode: z.string().nullable(),          // TARIC/CDS document code, e.g. "U164", "N954"
  valueCeiling: z.object({ amount: Decimal, currency: z.string() }).nullable(), // e.g. any-exporter statement limit
});
export const PreferenceSchema = z.object({
  agreementId: z.string(),                 // registry: "EU-JP-EPA", "UK-AU-FTA", "US:GSP", "CH:FTA-EU-1972"
  proofOfOrigin: z.array(ProofOfOriginSchema).min(1), // any-of
  directTransport: z.boolean().nullable(),
});

// ---------- quota ----------
export const QuotaSchema = z.object({
  id: z.string(),                          // "EU:091104", "CH:106", "US:Ch99 subheading", "CA:TRQ item"
  allocation: z.enum(["fcfs", "licence", "unknown"]),
  volume: Decimal.nullable(), unit: UnitSchema.nullable(),
  periodFrom: IsoDate, periodTo: IsoDate,
  provenance: z.array(ProvenanceSchema),
  // balance is NOT stored; it is live state outside the ruleset
});

// ---------- measure ----------
export const MeasureKindSchema = z.enum([
  "mfn",                 // third-country / general / column 1 general
  "mfn_suspension",      // autonomous suspension replacing mfn (EU 112/115, end-use 105/...)
  "preferential",
  "preferential_quota",
  "mfn_quota",           // non-preferential TRQ (EU 122/123)
  "anti_dumping", "countervailing", "safeguard",
  "additional",          // US Ch.99, EU 695 additional duties, CA surtaxes
  "agricultural_component",
  "low_value_flat",      // EU 107 EUR 3 per item
  "handling_fee",        // EU 800 EUR 2 (not a duty; kept for collection)
  "excise_at_import",    // SG excise, CH/JP where collected by customs (scope decision)
]);

export const MeasureSchema = z.object({
  id: z.string(),                           // stable: `${jur}:${nativeSid ?? hash(key fields)}`
  jurisdiction: z.enum(["EU", "GB", "US", "CA", "JP", "CH", "SG"]),
  goodsCode: z.string(),                    // national code at the level the source attaches it
  appliesToDescendants: z.boolean(),        // TARIC/UK measures inherit down the tree
  kind: MeasureKindSchema,
  native: z.object({ system: z.string(), type: z.string(), sid: z.string().nullable() }), // {TARIC,"142","…"}
  geo: GeoRefSchema,
  preference: PreferenceSchema.nullable(),
  quota: z.string().nullable(),             // -> Quota.id
  additionalCode: z.object({ type: z.string(), code: z.string(), label: z.string() }).nullable(),
  outcomes: z.array(GuardedDutySchema).min(1), // unconditional measure = one outcome with when: []
  stacking: z.enum(["base", "replaces_base", "adds_to_base", "adds_to_total", "cap_total"]),
  legalActs: z.array(LegalActRefSchema),
  validFrom: IsoDate, validTo: IsoDate.nullable(),        // legal time
  knownFrom: z.string().datetime(), knownTo: z.string().datetime().nullable(), // system time
  provenance: z.array(ProvenanceSchema).min(1),
});

export const GoodsCodeSchema = z.object({
  jurisdiction: z.enum(["EU", "GB", "US", "CA", "JP", "CH", "SG"]),
  code: z.string(), productLineSuffix: z.string().nullable(), parent: z.string().nullable(),
  declarable: z.boolean(), hs6: z.string().length(6),
  description: z.string(),
  supplementaryUnit: UnitSchema.nullable(),
  validFrom: IsoDate, validTo: IsoDate.nullable(),
  provenance: z.array(ProvenanceSchema).min(1),
});
```

Storage: one JSON file per jurisdiction is not viable. EU measures are likely 10^5 or more rows, an estimate (see §5). Use per-jurisdiction, per-chapter NDJSON (`rules/duty/<jur>/<chapter>.ndjson`) generated by ingest, plus a compiled lookup artefact for the Worker. For example, use a KV or R2 object per national code, or a D1 table. DESIGN.md says "Zero D1 on the hot path", so a precompiled per-code JSON blob in KV, fetched on demand, keeps that property. The maintainer must decide this (§6).

### 2.3 Quote engine evaluation

The engine runs these steps for each line:

1. **Resolve the code.**
   - If the request carries a national code, use it.
   - If it carries only `hs6`, enumerate the declarable descendants valid at `effectiveAt`.
   - If their measure sets differ, return a min–max range and `unknowns[{field:"nationalCode", candidates:[…]}]`.
2. **Select measures.** Keep measures that satisfy all of the following:
   - `validFrom ≤ effectiveAt < validTo`
   - `knownFrom ≤ knownAt < knownTo`
   - the goods code equals the line's code or is an ancestor with `appliesToDescendants`
   - `geo` resolves to include the origin at `effectiveAt`, through `GeoGroup` membership and exclusions
3. **Choose the base duty.**
   - Start from `mfn`. A `mfn_suspension` measure with `replaces_base` overrides it when its conditions hold, for example an end-use authorisation.
   - Preference candidates are `preferential` and `preferential_quota` measures. The engine picks the lowest evaluated duty among those whose `proofOfOrigin` the caller can satisfy:
     - With `claimPreference: false`, it uses MFN.
     - With no flag, it reports both values and lists the proof required.
   - Quota measures are evaluated twice, in-quota and out-of-quota. Quota balance is not in the ruleset, so the result states "subject to quota availability".
4. **Add additive measures.** These are `anti_dumping`, `countervailing`, `safeguard`, `additional`, and `agricultural_component`.
   - When an `additionalCode` (manufacturer) is required and missing, apply the residual "all other companies" outcome if one exists and add an `unknowns[]` entry. Otherwise raise a blocker.
   - Apply `stacking` rules in this order: base → `adds_to_base` → `cap_total`. This generalises the current US Ch. 99 logic.
5. **Apply flat consignment measures.** These are `low_value_flat` and `handling_fee`, applied at parcel level after line evaluation, as the current EU €3 logic does.
6. **Evaluate `DutyExpr`.**
   - Compute exactly, in minor units of the jurisdiction currency, and use FX for specific amounts in a foreign currency. EU specific duties are in EUR. CH is in CHF. US uses cents or dollars.
   - Any `unparsed`, `agriComponent` without a Meursing code, or condition of kind `unsupported` makes the line's duty `unknown` with a reason. It is never 0.
7. **Trace.** Each applied measure emits a `trace[]` step with the measure id, outcome index, inputs used, and provenance (artifact hash, locator, deep link, legal act).

Some measures need inputs beyond today's request:

| Input | Needed for | Examples |
|---|---|---|
| `netMassKg` | specific duties per kg/100 kg net, entry price per 100 kg | EU 0702 entry price, US `3.9¢/kg`, CA `2.82¢/kg` |
| `grossMassKg` | CH specific duties | CH `per 100 kg gross` on most agricultural lines |
| `quantity` + `supplementaryUnit` (pairs, items, litres, % vol, MWh) | per-item / per-litre / alcohol duties | SG `$16.00 per litre of alcohol`, EU €/hl, US per dozen |
| `alcoholByVolume` | per litre of pure alcohol | SG, EU spirits |
| `unitPrice` (customs value per unit) | entry price, value-dependent formulas | EU Annex 2, JP onions |
| `nationalCode` | anything below HS6 | all |
| `manufacturer` (AD additional code) | AD/CVD | EU `88IT` Bridgestone (Tianjin) |
| `documents[]` (proof of origin, certificates, end-use authorisation) | preferences, suspensions, conditional AD rates | TARIC D008/D018 conditions |
| `composition` (milk fat, sugar, starch) | Meursing agricultural components | EU 1905 90 45 example in TARIC explainer |
| `inQuota` (caller assertion) | TRQ | EU 091104, CH quota 106 |

## 3. Evidence for bulk-ingested data

AGENTS.md item 7 requires a highlighted crop per claim. At 10^4 to 10^6 cells per jurisdiction, cropping every cell ahead of time is not feasible. This proposal keeps the standard's intent: every value is provable from a primary source, is verbatim, and is reproducible. It changes when and how the proof is produced.

### 3.1 Mechanism

1. **Raw archive.** Every ingest fetch is stored unmodified and content-addressed: `raw/<sha256>` in object storage (R2), with a `RawArtifact` manifest committed to git. The repo keeps manifests only.
   - Observed sizes per snapshot: EU CN PDF 14 MB, US HTS JSON 12.6 MB, CA XLSX 3.9 MB, CH duty XLSX about 4 × 10 MB, JP chapter HTML 97 × ~0.6 MB, and a TARIC daily ZIP of ~60 KB.
   - Snapshots are retained indefinitely, because bitemporal `knownAt` queries must be reproducible.
2. **Per-cell locator plus verbatim extract.** Each parsed value records `extractedText`, the exact cell or row string, and a `Locator`. A verification step re-opens the archived artefact by hash, re-extracts at the locator, and asserts byte equality with `extractedText`. It also asserts that the claimed value appears in `extractedText`. This is the bulk analogue of "the quote must contain the claimed value".
3. **Legal basis per measure.**
   - EU: TARIC `regulation_id` maps to CELEX/ELI. For MFN cells, the CN regulation PDF page and line where the CN8 row appears is a second locator in a second artefact.
   - US: the HTS revision PDF page.
   - CA: the consolidated PDF page.
   - JP: e-Gov revision id and table row for the statutory columns.
   - CH: the Generaltarif PDF.
   - SG: the Customs (Duties) Order schedule.
   - If the legal-basis locator cannot be produced mechanically, the cell is still usable in quotes but is labelled `evidence: "authority-data"` instead of `"law"`.
4. **Deep link per code**, where the source has one:
   - EU: `ec.europa.eu/taxation_customs/dds2/taric/measures.jsp?Lang=en&Taric=<10>&Area=<ISO2>&SimDate=<yyyymmdd>`
   - GB: `www.trade-tariff.service.gov.uk/commodities/<10>?day=…`
   - US: `hts.usitc.gov/search?query=<hts>`, format to be confirmed
   - JP: chapter page
   - CA: PDF page anchor
   - CH: none stable (xtares is session-based)
   - SG: PDF
5. **On-demand highlighted capture.** When a code is displayed on a published page (`/customs/tariffs/[jur]/[hs6]`, a compliance guide, or `llms.txt`), or when an API caller requests `evidence=capture`, a headless browser loads the deep link at the archived `SimDate`. It highlights `extractedText`, saves the crop, the page copy, and the sha256, and caches them by `(deepLink, date, extractedText)`.
   - Published pages may render only codes whose capture exists. The build fails otherwise.
   - API responses may return codes without a capture, with `evidence.level = "machine-verified"`.
6. **Independent cross-checks.** Run these on each ingest. Any disagreement removes the cell from publication and quoting and opens an `unknowns[]` reason:
   - EU TARIC against UK XI
   - JP schedule against e-Gov statute
   - UK API against the reference document, for MFN
   - US JSON against the PDF, for a sample
7. **Drift and staleness.** `health.ts` records per-source `sourceVersion` and last success. A cell whose source is older than the source's cadence plus a grace period is quoted with `stale: true`, and is never silently treated as current.

### 3.2 Proposed AGENTS.md additions

Add a section "Bulk tariff data" after "Updating pages":

> **Bulk tariff data.** Tariff cells ingested in bulk by `tools/ingest` follow these rules instead of the per-claim highlighted-capture requirement (item 7), until a cell is displayed on a published page.
>
> 1. Ingest only from the source listed for that jurisdiction in `docs/duty-matrix-design.md` §1. A replica published by another authority, such as the UK XI tariff for EU measures, may serve only as a cross-check and is never a citation.
> 2. Store every fetched response unmodified, addressed by its SHA-256 hash, with the request URL, retrieval time, HTTP status, and source version. Never edit an archived response.
> 3. Every cell records the verbatim source text it was parsed from and a locator into the archived response (sheet/row/column, JSON pointer, XPath, or PDF page and line). The build re-extracts at the locator and fails if the text differs or does not contain the claimed value.
> 4. Every measure records its legal act. Where the source names one (TARIC `regulation_id`, HTS revision, statute revision), link the official text of that act. Cells without a mechanically derived legal pinpoint are labelled "authority data", not "law".
> 5. A duty that the parser cannot represent exactly is stored as `unparsed` and quoted as unknown. Never approximate a specific, compound, or conditional duty as a percentage, and never default a missing cell to 0.
> 6. Before a tariff cell appears on a published page (website, `llms.txt`, compliance guide), the capture tool must produce its highlighted capture from the deep link at the archived date. The build fails for any displayed cell without one.
> 7. If two official sources disagree for a cell, remove it from quotes and publication, record the disagreement in `unknowns[]`, and report it. Do not pick one.
> 8. A source that is older than its declared cadence plus grace marks its cells `stale`. Never present stale data as current.
> 9. Ingest code is evidence. Changes to a parser must ship with fixture tests on archived responses that cover every duty-expression type the parser emits.

Also amend "What a citation must contain", item 7. The current text is:

> 7. **Highlighted capture**: a cropped screenshot of the source with the quoted words highlighted, plus a saved copy of the fetched page and its SHA-256 hash, produced by the capture tool, never edited by hand.

Proposed replacement:

> 7. **Highlighted capture**: a cropped screenshot of the source with the quoted words highlighted, plus a saved copy of the fetched page and its SHA-256 hash, produced by the capture tool, never edited by hand. For bulk tariff cells, see "Bulk tariff data": the capture is produced when the cell is first displayed.

## 4. Phased plan

| Phase | Scope | Work | Size (observed unless marked) |
|---|---|---|---|
| 0 | Model + evidence infra | `MeasureSchema`, `DutyExpr` evaluator with exact arithmetic, raw archive + locator verifier, capture-on-display hook, quote API inputs (`nationalCode`, `netMassKg`, `grossMassKg`, `quantity`, `supplementaryUnits`, `documents`, `manufacturer`). Migrate the current 4–6 entries per file into measures. Resolve §0 item 5 | — |
| 1a | EU | TARIC monthly extract (confirm CIRCABC file URLs) + daily deltas; parser for TARIC duty strings (`%`, `EUR`, `EUR DTN`, `MIN`/`MAX`, `Cond:` chains, EA/ADSZ/ADFM); CN 2026 PDF locator for MFN; XI divergence check | CN8 9,776; HS6 5,616; declarable ~16.8k (XI count as proxy); measures: **estimate 10^5–10^6** incl. AD additional codes and controls (not measured); daily delta ~450 measure rows (2026-12-04) |
| 1b | GB | UK API `/uk/api/` with developer-portal OAuth key; enumerate 21 sections → 16,794 declarable codes → commodity calls (≈ 22 min at 750 req/min); same TARIC-style parser on structured components | 16,794 codes; 64 measures on one sampled code (0702009907), so **estimate 10^5–10^6** |
| 2a | US | One `exportList` JSON per revision; parse general/special/other columns + program letters; Ch. 99 from notes; AD/CVD as blocker flag only | 6,858 HTS8, 19,949 HTS10, 3,112 Ch. 99 rows, ~1,800 non-ad-valorem general rates |
| 2b | CH | BAZG duty XLSX ×4 + tariff_8_digit + FTA list; gross-mass input | 10,203 TN8; 89,366 duty rows for ch. 01–30 alone (all chapters **not counted**) |
| 3a | CA | CBSA XLSX; 28 rate columns → measures by tariff treatment; SIMA list as blocker flag; surtax orders inventory | 7,372 items × up to 28 treatments |
| 3b | JP | 97 chapter HTML pages per edition; column header → agreement mapping; e-Gov cross-check | **not counted**; ~20 EPA columns |
| 3c | SG | 564 dutiable lines; "non-dutiable" absence claim for all other codes | 564 |

Risks:

- **Parser correctness on duty strings.** TARIC `Cond:` encodings, JP value formulas, and US compound or seasonal text are free-form. Mitigation: `unparsed` falls back to unknown, every parsed string pattern has fixture coverage, and the cross-source checks run on every ingest.
- **Source access changes.** Several are already visible:
  - The UK anonymous API is now rate-limited and on a deprecated host.
  - The TARIC daily files are "subject to modifications".
  - The CIRCABC UI is a single-page app.
  - The CBP ADCVD tool is a single-page app.
  - Mitigation: the archive means a source outage never loses history.
- **Size versus the Worker.** Per-code blobs keep request-time work small. The full EU measure set does not fit a single bundled JSON.
- **Legal-pinpoint gap.** TARIC's legal-act ids give the act but not the article or annex row. For non-MFN measures, such as AD regulations, the pinpoint must come from parsing the act's annex. Until then those cells are "authority data".
- **HS6-only callers.** Moving to national codes changes the API contract. Returning ranges with unknowns keeps compatibility but makes quotes less precise.
- **Licences.** CA, CH (exact terms), SG, and US were not confirmed. Republishing raw archives publicly may need permission.
- **Bitemporal volume.** Daily EU and UK changes over years grow the store linearly. This is acceptable for object storage, and it needs compaction of `knownTo` chains.

## 5. Size summary

| Jur. | National lines (observed) | HS6 | Measures / rate cells |
|---|---|---|---|
| EU | 9,776 CN8; ~16.8k TARIC10 (XI proxy) | 5,616 | not measured; estimate 10^5–10^6 |
| GB | 16,794 declarable | ~5.7k | not measured; estimate 10^5–10^6 |
| US | 6,858 HTS8 / 19,949 HTS10 | 5,669 | ~6.9k lines × 3 columns + special-program lists + 3,112 Ch. 99 |
| CA | 7,372 | not counted | ≤ 7,372 × 28 |
| JP | not counted | not counted | not counted |
| CH | 10,203 TN8 | not counted | ≥ 89,366 (ch. 01–30 only) |
| SG | 564 dutiable (rest nil) | — | 564 × 2 (customs, excise) |

## 6. Open questions for the maintainer

1. **EU low-value duty start date.** TARIC and XI show measure 107 valid from 2026-11-01. `eu.json` and footnote TM01066 say 1 July 2026. Which is legally correct for the period in between? Read Regulation (EU) 2026/382 art 2 and any delaying act before changing either side.
2. **API contract.** Should `/v1/customs/quote` require a national code when duties differ below HS6, or return ranges? Should the anonymous "20 unique HS6/day" limit count national codes?
3. **Storage.** Choose between per-code KV blobs, R2 objects, or D1. DESIGN.md currently says "Zero D1 on the hot path".
4. **Scope of trade remedies.** Compute AD/CVD where the source is structured (EU, GB), and only flag them in the US and CA? Or flag them everywhere?
5. **Excise at import.** Model SG excise, and duty-like charges such as CH and JP excise, as measures, or keep them with VAT overlays?
6. **Evidence rules.** Accept the "capture on display" change to AGENTS.md (§3.2)? Without it, the published tariff pages cannot exceed the number of hand-captured cells.
7. **Credentials.** Register a UK developer-portal key, and an EU Login if CIRCABC monthly files turn out to need a session. Both involve account details that only the maintainer should supply.
8. **Public raw archive.** May the raw archive be public? This depends on the unconfirmed CA, CH, SG, and US licence terms.
9. **XI.** Keep `eu-xi.ts` as a cross-check job, or remove it after TARIC ingest lands?
10. **HS 2028.** The WCO HS 2028 amendments are expected to apply from 1 January 2028 (**UNVERIFIED**). Bitemporal goods codes handle this, but correlation tables between versions are a separate ingest.

## Appendix A. Probe log (2026-12-05)

Raw files are in the session scratchpad, not committed. Hash prefixes are the first 16 hex characters of the SHA-256.

| Request | Result |
|---|---|
| `GET ec.europa.eu/taxation_customs/dds2/taric/services/goods?wsdl` | 200 text/xml, ops `goodsDescrForWs`, `goodsMeasForWs` |
| `POST …/services/goods` `goodsMeasForWs(0702000000, MA, 2026-12-05, I)` | 200, 11,208 B, 10 measures; type 103 with no `duty_rate`; 695 "Additional duties" R1227/25; quotas 091104/091193; standard import value `184.800 EUR DTN`; hash `8895c9cf0aaec9f6` |
| `POST … goodsMeasForWs(9004101000, CN, …)` | 103 `2.900 %` R2261/98; 107 `3.000 EUR` from 2026-11-01 R0382/26; 800 `2.000 EUR` R2108/26 |
| `POST … goodsMeasForWs(6109100010, BD, …)` | 103 `12.000 %`; 142 `0.000 %` R0978/12 to 2026-12-31 |
| `GET …/taric/daily_publications.jsp?Lang=en` → `taric_management.jsp` → `daily_publications.jsp?isExtracted=true` → `downloadcsv?…` | 200 application/zip, 63,640 B, hash `7c6648a72acefbb6`, 7 XLSX |
| `GET …/taric/measures.jsp?…` | 200 HTML, data rendered client-side (no measures in markup) |
| `GET circabc.europa.eu/service/circabc/groups/0e5f18c2-…?guest=true` | 200, `isPublic: True` |
| `GET circabc.europa.eu/service/circabc/nodes/…/children` | 401 / 404 |
| `GET circabc.europa.eu/sd/a/3d892b27-…/Explanation for the Taric database extractions.pdf` | 200, 1,048,832 B, Rev. 11 (9 June 2026) |
| `GET eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=OJ:L_202501926` | 200, 14,185,342 B, 1,105 pages, hash `103bc36c6357d67e` |
| `GET trade.ec.europa.eu/access-to-markets/api/v2/tariffs?product=900410&partner=CN` | 404 |
| `GET www.trade-tariff.service.gov.uk/api/v2/updates/latest` | 200, CDS daily extract applied 2026-12-05T05:20:46Z |
| `GET …/api/v2/commodities/0702009907` | 200, 273,321 B, hash `d6db2b8fe2a56531` |
| `GET …/xi/api/v2/commodities/9004109100` | 200, 371,523 B, hash `9d1d6e0b4428dd2f` |
| `GET …/{uk,xi}/api/v2/goods_nomenclatures/section/1..21` | 200; 16,794 / 16,797 declarable |
| `GET docs.trade-tariff.service.gov.uk/developer-portal.html` | "rate limit of 750 requests per minute, per API key"; OAuth 2.0 |
| `GET hts.usitc.gov/reststop/exportList?from=0101&to=9999&format=JSON&styles=false` | 200, 12,642,109 B, hash `532e0c00ff4300e1` |
| `GET hts.usitc.gov/reststop/releaseList` | 200; current `2026HTSRev23`, release start 11/10/2026 |
| `GET hts.usitc.gov/reststop/file?release=currentRelease&filename=finalCopy` | 200 PDF, 18,806,423 B |
| `GET trade.cbp.dhs.gov/ace/adcvd/adcvd-public/` | 200 SPA shell |
| `GET www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/2026/01-99/01-99-2026-3-eng.xlsx` | 200, 3,921,192 B, hash `0c3b9a1fd98c20ad` |
| `GET laws-lois.justice.gc.ca/eng/XML/C-54.011.xml` | 200, no tariff-item rows |
| `GET www.customs.go.jp/english/tariff/index.htm` | 200; latest edition `2026_12_03` |
| `GET laws.e-gov.go.jp/api/2/law_data/143AC0000000054` | 200, 11,966,395 B JSON, hash `10377323b659549c` |
| `GET www.customs.go.jp/copyright_e.htm` | 200; "Public Data License (Version 1.0:PDL1.0)" |
| `GET www.bazg.admin.ch/de/tares-kostenlose-datenlieferungen-aufgrund-von-kundenwuenschen` | 200; 29 XLSX links; "Letzte Aktualisierung: 26.11.2026" |
| `GET www.bazg.admin.ch/dam/de/sd-web/suXEbuatJI1d/duty_rates_chapter_01_to_30.xlsx` | 200, 10,751,230 B, hash `0e61d35235a27ca2` |
| `GET www.bazg.admin.ch/dam/de/sd-web/Y0N9bcGy7QX1/FAQ_d.pdf` | 200 (Stand 01.01.2026) |
| `GET isomer-user-content.by.gov.sg/…/List Of Dutiable Goods.pdf` | 200, 79,398 B, hash `5fc7c7cf6ac6f74a` |
| `GET sso.agc.gov.sg/SL/CA1960-OR4` | 200; "Current version as at 06 Dec 2026" |
