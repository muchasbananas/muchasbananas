# Duty matrix: sources, data model, evidence, and plan

Status: design. Phase 0 (§4) is implemented in engine release 0.3.0: the model in `apps/api/src/customs/duty/`, the ingest Worker in `apps/ingest-worker/`. The open decisions of issue #24 are settled in §7; the owner confirmed 7.1 and 7.4 on 2026-12-10. Phase 1 (issue #73) is in progress; §8 records the resources it created.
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
   - SG: the List of Dutiable Goods has 597 HS8 lines. Liquor, tobacco and petroleum lines are specific (per litre of alcohol, per kg, per gram, per decalitre). The 480 motor-vehicle lines in chapter 87 carry ad valorem excise of 20% or 12% of customs value.
4. EU source: the competent authority (European Commission, DG TAXUD) publishes TARIC in three forms, which are public and need no credentials:
   - a SOAP web service
   - daily XLSX delta files
   - monthly full XLSX extracts on a public CIRCABC group

   The legal text for MFN rates is the annual CN Implementing Regulation in the OJ (Regulation (EU) 2025/1926 for 2026), which has a signed PDF. The UK XI API is an HMRC replica of TARIC. It is not the EU's competent authority, so under AGENTS.md it may serve only as a cross-check and never as the cited source for an EU claim.
5. The EU €3 duty applies in law from **1 July 2026**, although TARIC records it from 2026-11-01:
   - Regulation (EU) 2026/382 art 2: "From 1 July 2026 until 1 July 2028, a customs duty of EUR 3 per item … shall apply instead of the relief eliminated pursuant to Article 1". Art 4: "It shall apply from 1 July 2026."
   - Delegated Regulation (EU) 2026/1022 art 2(2) applies the new definitions and H7 rules from 1 July 2026. Art 2(3) defers only Annex point (2)(a) and (b), notes on per-item product-identifier data in the H1, H6 and H7 datasets, to 1 November 2026: "By way of derogation from paragraph 2, point (2), letters (a) and (b) of the Annex shall apply from 1 November 2026. However, operators may voluntarily provide the data as per point (2), letters (a) and (b) of the Annex from 1 July 2026."
   - So November is a declaration-data date, not the duty's start. `rules/tariffs/eu.json` (`effectiveFrom: "2026-07-01"`) agrees with the law, as does the TARIC footnote TM01066 text ("From 1 July 2026 until 1 July 2028"). TARIC (SOAP) and XI show measure type 107 (R0382/26, 3.000 EUR) valid from 2026-11-01, which is not the legal start date.
   - Consequence for ingest: the measure's `validFrom` is 2026-07-01, and its evidence for that field is the archived Regulation 2026/382 (arts 2 and 4), not the TARIC row. The TARIC row stays archived as a recorded disagreement (§3.1 item 6). Quotes dated July–October 2026 must apply the €3 duty wherever its conditions hold (§2.3 step 3).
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
| CA | CBSA Customs Tariff schedule XLSX (`01-99-2026-3-eng.xlsx`) | XLSX, PDF, ZIP | **UNVERIFIED** (CBSA terms page 404 on probed URLs) | Several consolidated editions per year (observed `-0` … `-3` for 2026) | None observed | 28 rate columns (MFN, General Tariff, 25 preferential treatments, plus `CAD`, meaning not checked); specific (`2.82¢/kg`, MFN for 0105.94.10), compound with a floor (`243%  but not less than $2.82/kg`, MFN and GT for 0402.21.12 and 0402.29.12; note dollars, not cents) and other; TRQ items (within/over access). Surtaxes and SIMA AD/CVD separate (CBSA "Measures in force", HTML) |
| JP | Japan Customs "Japan's Tariff Schedule" HTML per chapter (reference); statute via e-Gov Law API v2 | HTML (Shift_JIS); XML (base64 in JSON) | Japan Customs: Public Data License 1.0 (Docs) | Editions observed 2026-01-01, 04-01, 07-09, 08-01, 08-08, 10-31, 12-03 | None observed | General / Temporary / WTO / GSP / LDC / per-EPA columns; value-dependent formulas ("5% or (73.70 yen – value)/kg, whichever is the less"); TRQ; AD/CVD **UNVERIFIED** |
| CH | BAZG "Kostenlose Datenlieferungen" XLSX (duty rates by chapter, tariff_8_digit, FTA list) | XLSX | FAQ: reuse allowed "unter Berücksichtigung der Lizenzbestimmungen unter Quellenangabe"; files "unverbindlich" (Docs). Exact licence text **UNVERIFIED** | Data "in der Regel monatlich" (FAQ); page last update 26.11.2026 | None observed | Nearly all specific (CHF per 100 kg gross, per piece, per litre); seasonal periods; preferential by country group with direct-transport flag; quotas (text reference). Industrial tariffs abolished since 2024. AD regime: none known, **UNVERIFIED** |
| SG | Singapore Customs "List of Dutiable Goods" PDF; law: Customs (Duties) Order (SSO `SL/CA1960-OR4`) | PDF, HTML | **UNVERIFIED** | Ad hoc (e.g. tobacco change 12 Feb 2026 per Circular 04/2026, not opened) | None observed | 597 dutiable HS8 lines (liquor, tobacco, motor vehicles, petroleum); specific per litre of alcohol / kg / g / dal, and ad valorem excise (20% or 12% of customs value) on 480 motor-vehicle lines; separate customs and excise columns; codes without a row are unknown, not nil (§1.8) |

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
- **Consultation HTML.** `measures.jsp` is rendered client-side and our curl returned only scaffolding. It is useful only as a **deep link** for humans. It is not parsed and not used as evidence, which comes from archived artifacts (§3.1).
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

Recommendation: use the TARIC monthly full extract plus daily deltas as the bulk source, once the CIRCABC file URLs are confirmed. Keep the SOAP service for per-code verification and archiving. Use the CN regulation PDF for the MFN legal pinpoint. Run XI as an automated divergence detector, and never use it as a citation.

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
  - `other` is column 2. USITC: "Rates of duty in column 2 apply to products of countries listed in HTS general note 3(b)". It becomes a `non_mfn_base` measure whose `geo` is a General Note 3(b) `GeoGroup` sourced from the note's text in the same HTS revision (§2.3 step 4).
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
- Chapter pages (`data/e_07.htm`, Shift_JIS, ~570 KB) contain these columns: General, Temporary, WTO, GSP, LDC, 22 EPA columns (Singapore … JP-US Trade Agreement), unit, and law codes. Our probe copy (`jp_e07.html`, sha256 prefix `313ce46bee4e0124`) is the **2026-04-01 edition** ("Japan's Tariff Schedule as of April 1 2026"), not the current 2026-12-03 edition.
  - Example from that edition: 0702.00-000 tomatoes, General 5%, Temporary empty, WTO 3%, GSP empty, LDC Free, most EPA columns Free, RCEP (ASEAN/Australia/New Zealand) and RCEP (China) 1.9%.
  - **Parser trap:** the header's first row has `Statistical code` with `colspan=2` and `Description` with `rowspan=2`, so the second header row starts with the two code sub-columns and the rate headers are offset from the data cells. Mapping rate headers by position from the data row's first cell shifts every rate one column (it reads WTO 3% as Temporary). Map by the expanded header grid and assert on a fixture row such as 0702.00-000.
  - Value-dependent example: 0703.10-012 (onions, "More than 67 yen/kg but not more than 73.70 yen/kg in value for customs duty") has General "(73.70 yen - the value for customs duty)/kg" and, in the ASEAN and RCEP (ASEAN/Australia/New Zealand) columns, "5% or (73.70 yen - the value for customs duty)/kg, whichever is the less".
- The e-Gov Law API v2 works without auth.
  - `GET laws.e-gov.go.jp/api/2/law_data/143AC0000000054` returns 関税定率法 (Customs Tariff Act; revision `…_20260601_508AC0000000005`) as base64 XML: 7.9 MB, with 11,943 `TableRow`s in the appended table.
  - The statutory general rate is present (トマト … 五％).
  - Temporary rates sit in 関税暫定措置法 (Act on Temporary Measures concerning Customs). EPA rates sit in each agreement's annex.
- Recommendation: use the customs.go.jp schedule for bulk data. It is published by the competent authority, but it is a self-declared reference. Machine-verify the General and Temporary columns against e-Gov statute XML. Cite EPA cells to the agreement annex (MOFA) for featured facts only.

### 1.7 CH

- The BAZG data page lists 29 XLSX files, including `duty_rates_chapter_01_to_30.xlsx` (10.7 MB), `_31_to_63`, `_64_to_83`, `_84_to_97`, `tariff_8_digit.xlsx`, `FTA_Free_Trade_Agreements_List_Rules.xlsx`, and file descriptions.
- Duty rows have these columns: TN8, ZCO code (relief code), rate type NT/PR, country-group number and name, calculated rate (CHF), validity from/to, assessment basis (e.g. `per 100 kg gross`), direct-transport flag, and seasonal period.
- `tariff_8_digit.xlsx` has 10,203 TN8 rows. Chapters 01–30 have 47 country groups.
- xtares (`xtares.admin.ch`) is a session-based web application with no stable per-code URL that we observed. Archiving a page from it needs a scripted browser session.
- The legal source is the Zolltarifgesetz (SR 632.10) Annex 1 (Generaltarif, PDF per FAQ) plus the FTA ordinances on Fedlex. **Pinpoints not collected.**
- Many specific duties are assessed on **gross** weight, including packaging. This is a distinct input from net mass.

### 1.8 SG

- The List of Dutiable Goods PDF (79 KB, 597 HS8 lines) has two duty columns, Customs Duty and Excise Duty. Examples: `22030011 Stout or porter … $16.00 per litre of alcohol  $60.00 per litre of alcohol` (specific) and `87021010 CKD motor cars … Nil  20%` (ad valorem excise).
- The "List of Dutiable Goods" page (last updated 9 March 2026) states both bases: "Ad valorem rate: A percentage of the goods' customs value (e.g., 20% of customs value)". For motor vehicles: "Duties payable = Customs value × Excise duty rate". 480 chapter-87 lines are ad valorem (446 at 20%, 34 at 12%; our parse).
- Excise is levied on imports: "Excise Duty is levied on goods manufactured in, or imported into, Singapore." The Customs (Duties) Order para 2(1) sets the rates for goods "imported into or manufactured in Singapore" in columns (5), (6) or (7) of its First Schedule (`sso.agc.gov.sg/SL/CA1960-OR4`, observed 200, "Current version as at 06 Dec 2026"). The model carries SG excise as `excise_at_import` measures, evaluated in §2.3 step 6.
- **No completeness proof for absences.** The reference PDF is not the law, and nothing fetched shows that a code missing from it is free of customs and excise duty. The First Schedule was not parsed. A code with no row therefore evaluates to **unknown**, never to nil. A nil result needs a positive row, or a future parse of the First Schedule with a proof that the parse is complete.

## 2. Duty data model

### 2.1 Design principles

- **Measure-based, TARIC-shaped.** TARIC, the UK API, and (implicitly) every other source model duty as measures attached to a goods code, with a geographical area, validity, an optional quota or additional code, conditions, and a duty expression. Adopt that shape for all jurisdictions, and map columnar sources (CA, US, JP, CH) into it.
- **Duty as an expression tree, not a number.** The evaluator interprets the tree. Unknown or unsupported nodes evaluate to `unknown`, never to 0.
- **National code granularity.** Key measures by the national code (CN8/TARIC10, UK10, HTS8/10, CA10, JP9, CH TN8, SG HS8), and keep `hs6` as a derived index.
- **In-force dates, for every row the evaluator reads.** `validFrom`/`validTo` record legal applicability: the first day a row is in force, and the first day it no longer is (exclusive). This applies to measures, goods codes (including `parent` and `declarable`), and geographical-group membership alike. Future rates are ingested when published and apply automatically on their date; a shipment that straddles a change is quoted with the rate of its `asOf` date.
- **No "known at" dimension** (decided 2026-12-05, issue #24). We do not store when we learned a value. A correction overwrites the row; what a source said on any day stays provable from the raw archive (§3.1 item 1), and reproducing a past quote is left to quote logging (paid tier, not planned yet). Every response carries `X-API-Version` and `X-Ruleset-Version`, so integrators can keep their own record. History before our first ingest is not backfilled: a quote dated before a source's first archived snapshot returns unknown.
- **Provenance on every row**, pointing at an archived raw artefact by hash and a locator inside it.
- **Decimals as strings.** Use exact decimal strings or scaled integers. No floats, to match the integer minor-unit discipline in `money.ts`.

### 2.2 Zod sketch

The implemented schema is `apps/api/src/customs/duty/model.ts`. It follows this sketch, with an exclusive `validTo`, and with the subset of `DutyExpr` and `Locator` kinds phase 0 evaluates and verifies (`free`, `adValorem`, `specific`, `sum`, `max`, `min`, `clamp`, `unparsed`; locators `jsonPointer`, `textLines`, `csvCell`). The remaining kinds (`valueFormula`, `agriComponent`, conditions, quotas, XLSX/PDF/HTML locators) arrive with the parsers that emit them (phase 1). The sketch below is the target shape.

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
  deepLink: z.string().url().nullable(), // navigation aid only; never evidence (it can show a later revision)
  legalBasis: LegalActRefSchema.nullable(),
  field: z.string().nullable(),           // which field this evidences, e.g. "validFrom"; null = whole row
  supersededBy: z.string().nullable(),    // set on a feed row overridden by law for that field; kept as a recorded disagreement, never served as support
  inForce: z.object({                     // version of the source the value is quoted from
    versionId: z.string(),                // "2026HTSRev23", "CELEX:32025R1926", "TARIC extract 2026-12-01", e-Gov revision id
    applicableFrom: IsoDate,
  }),
  capture: Sha256.nullable(),             // optional screenshot (AGENTS.md item 7), only for an artifact that cannot be
                                          // rendered; readers otherwise see `artifact` highlighted at `locator` on demand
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
  | { op: "max"; terms: DutyExpr[] }                         // "whichever is the greater"; CA "243% but not less than $2.82/kg"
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
export const GeoGroupSchema = z.object({   // one row per membership version
  id: z.string(), members: z.array(z.string()),
  validFrom: IsoDate, validTo: IsoDate.nullable(),                              // in force; validTo exclusive
  provenance: z.array(ProvenanceSchema).min(1),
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
  "mfn",                 // EU third-country duty, GB, CH, SG, US column 1 general, CA MFN
  "non_mfn_base",        // replaces mfn: US column 2 (HTS General Note 3(b)); CA General Tariff (Customs Tariff s 29)
  "statutory_general",   // JP general rate (関税定率法 別表)
  "statutory_temporary", // JP temporary rate (関税暫定措置法); preferred over general
  "wto_bound",           // JP WTO bound rate; applies to WTO-rate origins (§2.3 step 4) when lower than the statutory rate
  "mfn_suspension",      // autonomous suspension replacing mfn (EU 112/115, end-use 105/...)
  "preferential",
  "preferential_quota",
  "mfn_quota",           // non-preferential TRQ (EU 122/123)
  "anti_dumping", "countervailing", "safeguard",
  "additional",          // US Ch.99, EU 695 additional duties, CA surtaxes
  "agricultural_component",
  "low_value_flat",      // EU 107 EUR 3 per item
  "handling_fee",        // EU 800 EUR 2 (not a duty; kept for collection)
  "excise_at_import",    // SG excise (specific and ad valorem); CH/JP pending (§6)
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
  validFrom: IsoDate, validTo: IsoDate.nullable(),        // in force; validTo exclusive
  provenance: z.array(ProvenanceSchema).min(1),
});

export const GoodsCodeSchema = z.object({
  jurisdiction: z.enum(["EU", "GB", "US", "CA", "JP", "CH", "SG"]),
  code: z.string(), productLineSuffix: z.string().nullable(), parent: z.string().nullable(),
  declarable: z.boolean(), hs6: z.string().length(6),
  description: z.string(),
  supplementaryUnit: UnitSchema.nullable(),
  validFrom: IsoDate, validTo: IsoDate.nullable(),                              // in force; validTo exclusive
  provenance: z.array(ProvenanceSchema).min(1),
});
```

Storage: one JSON file per jurisdiction is not viable (EU: 171,642 attached measures, `docs/analysis/tariff-data-workload.md` §1.1). The decision is in §7.1: D1 is the canonical store, R2 holds the raw archive. The D1 schema is `apps/ingest-worker/migrations/0001_duty_matrix.sql`.

### 2.3 Quote engine evaluation

All reference data is read as of one date, `effectiveAt` (the request's `asOf`). A row is visible when `validFrom ≤ effectiveAt < validTo`; a null `validTo` is open-ended.

**End dates.** `validTo` is exclusive: it is the first day the row no longer applies. Sources and the current rule files give inclusive last days (TARIC end dates; `effectiveTo` in `apps/api/src/customs/rulepack.ts` `isEffectiveAt`, which tests `asOf > effectiveTo`). Ingest therefore stores `validTo` = source end date + 1 day, and a migration of existing `effectiveTo` values does the same. Where a source states an exclusive bound ("until 1 July 2028" in Reg. 2026/382 art 2, if read as exclusive), ingest stores it unchanged; the evidence for `validTo` records which reading was taken. This filter applies to `GoodsCode`, `GeoGroup` and `Measure` rows alike. The migration of `rules/tariffs` does this conversion (`apps/api/src/customs/duty/legacy.ts`).

The engine runs these steps:

1. **Resolve the code** from visible `GoodsCode` rows.
   - If the request carries a national code, use it.
   - If it carries only `hs6`, enumerate the visible declarable descendants.
   - If their measure sets differ, return a min–max range and `unknowns[{field:"nationalCode", candidates:[…]}]`.
2. **Select measures.** Keep visible measures whose goods code equals the line's code or is a visible ancestor with `appliesToDescendants`, and whose `geo` includes the origin through visible `GeoGroup` rows and exclusions.
3. **EU low-value branch (parcel level, before any line duty).** This mirrors the current evaluator (`apps/api/src/customs/quote.ts`, Step 3). The EUR 3 `low_value_flat` measure applies only when all of these hold:
   - `effectiveAt` is in [2026-07-01, 2028-07-01) (Reg. 2026/382 arts 2, 4; the `effectiveTo` reading of "until 1 July 2028" is open in the claims audit).
   - The sale is a B2C distance sale of imported goods (Del. Reg. 2015/2446 art 1(24) as replaced by Del. Reg. 2026/1022).
   - The **total intrinsic value of the consignment** is ≤ EUR 150 (Reg. 2026/382 art 2). This is a parcel test, not a line test.
   - Either the import uses IOSS (art 2(a); VAT Directive art 143(1)(ca)), in which case every line takes EUR 3 and no preference is available; or it does not, in which case a line that claims a tariff preference is excluded from "goods in postal consignment" (art 1(24)) and keeps its preferential duty, while the other lines take EUR 3. Commission guidance § 5.4: "Declaring a preference is possible as long as the IOSS has not been used to collect the VAT".
   - If IOSS status is unknown and any line could claim a preference, assume non-IOSS and add `unknowns[{field:"euIossImport"}]`, as the current evaluator does.

   For eligible lines the EUR 3 duty **replaces** the ordinary duty: steps 4 and 5 are skipped for them. Lines that fail a guard fall through to step 4. Whether trade-defence or additional measures apply on top of the EUR 3 duty is not settled here; if such a measure is visible for an eligible line, add an `unknowns[]` entry rather than silently dropping or adding it.

   **Item count.** The duty is EUR 3 per **item** of the customs declaration, and an item is "one or more goods in a consignment sharing the same tariff classification, description and, if provided …, origin" (Del. Reg. 2015/2446 art 1(61), inserted by Del. Reg. 2026/1022 art 1(1)(b)). Recital 4 of 2026/1022: the duty "applies to each of the items. This also occurs when two or more identical items are declared on separate lines in a declaration, although it is allowed to group these identical items and declare them in one line." The count therefore depends on how the declarant groups goods, which the cart does not determine:
   - If the request carries `euDeclarationItems` (a partition of the cart lines into declaration items), the engine checks that each group shares national code, description and declared origin, rejects any group that does not, and charges EUR 3 per group.
   - Otherwise it assumes maximal grouping (one item per distinct national code + description + origin) and returns the total as a range: minimum = that grouped count, maximum = one item per cart line (a declarant could split further, for example one line per unit; the range does not cover that). It adds `unknowns[{field:"euDeclarationItems"}]` whenever the two differ. The current evaluator groups by HS6, which is coarser than the tariff classification, so it can undercount when two lines share an HS6 but not a CN8/TARIC code.
4. **Choose the base duty.**
   - **US column 2.** If the origin is in the visible General Note 3(b) group, the base is the `non_mfn_base` (column 2) measure, and column 1 special rates are not candidates. USITC: "Rates of duty in column 2 apply to products of countries listed in HTS general note 3(b)" and "Countries being given column 1-special duty rates must all be eligible for general or NTR duty rates." If no column 2 measure is visible for the code, the duty is unknown, never the column 1 rate.
   - **CA General Tariff.** The base is `mfn` only for goods originating in a country on the List of Countries. Otherwise the General Tariff applies: "A General Tariff rate of customs duty of 35% applies to (a) goods that originate in a country that is not set out in the List of Countries; (b) goods that originate in a country set out in the List of Countries and that fail to meet the conditions for entitlement to any other tariff treatments …" (Customs Tariff s 29(1), current to 2026-11-12). The exception in s 29(2) keeps the MFN rate where it "is, or is equivalent to, more than 35%" or a Note or tariff item so provides, so the evaluator takes the GT column as a `non_mfn_base` measure. In the 2026-3 XLSX, GT is 35% for 7,132 items and equals the MFN cell for the other 240 (our parse), which is consistent with s 29(2); the ingest asserts this per item. The evaluator needs the List of Countries as a `GeoGroup`. A GT cell that cannot be parsed is unknown, never the MFN rate.
   - **JP statutory and WTO rates.** Japan Customs states the order: "customs duties are applied to the preferential rate, WTO bound rate, temporary rate, and general rate, in that order of priority", temporary rates "are applied in preference to general rates", and "WTO bound rates are applicable when they are lower than temporary rates or general rates" (Customs Answer 1105). So the statutory rate is `statutory_temporary` where one is visible, else `statutory_general`. WTO rates also reach some non-members: they "may be applicable to certain non-member countries or regions of the WTO with which Japan has not concluded bilateral trade agreements …, if those countries give Japan effective MFN status based on the reciprocity principle … (Beneficial Tariff System)" (same page). The engine needs a visible `GeoGroup` of WTO-rate origins: WTO members, bilateral MFN partners and Beneficial Tariff System countries, each membership evidenced. For an origin in that group the base is the lower of the statutory rate and `wto_bound`; for an origin evidenced as outside it, the statutory rate; for an origin the group does not settle, the duty is unknown with an `unknowns[]` reason. Example, 0702.00-000 (2026-04-01 edition): General 5%, no Temporary, WTO 3%, so the base is 3% for an origin in the group and 5% for one outside it. GSP/LDC and EPA rates are preference candidates on top of that base (next bullets); GSP/LDC rates are not used when an EPA rate is lower than or equal to them.
   - Otherwise (EU, GB, CH, SG, US column 1, CA List of Countries origins) start from `mfn`.
   - Preference candidates are `preferential` and `preferential_quota` measures. The engine picks the lowest evaluated duty among those whose `proofOfOrigin` the caller can satisfy:
     - With `claimPreference: false`, it uses the base.
     - With no flag, it reports both values and lists the proof required.
   - Quota measures are evaluated twice, in-quota and out-of-quota. Quota balance is not in the ruleset, so the result states "subject to quota availability".
5. **Add additive measures.** These are `anti_dumping`, `countervailing`, `safeguard`, `additional`, and `agricultural_component`.
   - When an `additionalCode` (manufacturer) is required and missing, apply the residual "all other companies" outcome if one exists and add an `unknowns[]` entry. Otherwise raise a blocker.
   - Apply `stacking` in this order, per line: start from the `base` duty (step 4); apply each `replaces_base` measure; add each `adds_to_base` measure to the duty; apply each `cap_total` measure to the duty so far; then add each `adds_to_total` measure, which no cap limits. If two `replaces_base` measures are visible for one line, return unknown. The current US Ch. 99 code (`apps/api/src/customs/tariff-duty.ts`) has two modes: `all_in` (US note 52(k): the total is the larger of the column 1 rate and the heading's rate) and `add`, applied in that order; whether a given measure is all-in must come from its legal text.
6. **Add excise at import.** Evaluate `excise_at_import` measures (SG: specific per litre of alcohol, kg, g or dal; ad valorem on customs value for motor vehicles) as a separate charge line, not as duty. Report it in its own total. How it enters the GST base must be sourced before GST integration. A code with no visible customs or excise row evaluates to unknown (§1.8).
7. **Apply the Union handling fee** (`handling_fee`) at parcel level: EUR 2 per item for every B2C distance sale released for free circulation, of any value and whether or not step 3 applied (Reg. 2026/2108 art 20(2); Del. Reg. 2026/2152), from 2026-11-01. Commission guidance § 3.2: the fee "applies per item as the temporary 3 EUR customs duty but irrespective of the items’ value". The item count follows step 3's rule (`euDeclarationItems`, or the grouped-count-to-cart-lines range with its `unknowns[]` entry), and applies above EUR 150 too. From 2028-07-01, art 20(4) requires a lower amount for goods sold in distance sales **from a customs warehouse for distance sales** (art 287(5)(a)). That amount is not yet set, so for `effectiveAt` ≥ 2028-07-01 with `fromDistanceSalesWarehouse: true` the fee is unknown with an `unknowns[]` reason; with the flag absent, the engine returns the EUR 2 amount and an `unknowns[{field:"fromDistanceSalesWarehouse"}]` entry.
8. **Evaluate `DutyExpr`.**
   - Compute exactly, in minor units of the jurisdiction currency, and use FX for specific amounts in a foreign currency. EU specific duties are in EUR. CH is in CHF. US uses cents or dollars.
   - Any `unparsed`, `agriComponent` without a Meursing code, or condition of kind `unsupported` makes the line's duty `unknown` with a reason. It is never 0.
9. **Trace.** Each applied measure emits a `trace[]` step with the measure id, outcome index, inputs used, the `effectiveAt` used, and its evidence: artifact hash, locator, `extractedText`, version in force, legal act, and viewer link (§3). A measure without that evidence is not applied; the line is unknown.

Some measures need inputs beyond today's request:

| Input | Needed for | Examples |
|---|---|---|
| `netMassKg` | specific duties per kg/100 kg net, entry price per 100 kg | EU 0702 entry price, US `3.9¢/kg`, CA `2.82¢/kg` (0105.94.10 MFN) and the floor in `243%  but not less than $2.82/kg` (0402.21.12 MFN) |
| `grossMassKg` | CH specific duties | CH `per 100 kg gross` on most agricultural lines |
| `quantity` + `supplementaryUnit` (pairs, items, litres, % vol, MWh) | per-item / per-litre / alcohol duties | SG `$16.00 per litre of alcohol`, EU €/hl, US per dozen |
| `alcoholByVolume` | per litre of pure alcohol | SG, EU spirits |
| `unitPrice` (customs value per unit) | entry price, value-dependent formulas | EU Annex 2, JP onions |
| `nationalCode` | anything below HS6 | all |
| `manufacturer` (AD additional code) | AD/CVD | EU `88IT` Bridgestone (Tianjin) |
| `documents[]` (proof of origin, certificates, end-use authorisation) | preferences, suspensions, conditional AD rates | TARIC D008/D018 conditions |
| `composition` (milk fat, sugar, starch) | Meursing agricultural components | EU 1905 90 45 example in TARIC explainer |
| `inQuota` (caller assertion) | TRQ | EU 091104, CH quota 106 |
| `euDeclarationItems` (partition of cart lines into declaration items) | EU €3 item count | Del. Reg. 2015/2446 art 1(61); 2026/1022 recital 4 |
| `fromDistanceSalesWarehouse` | EU handling fee from 2028-07-01 | Reg. 2026/2108 art 20(4) |

## 3. Evidence for bulk-ingested data

AGENTS.md applies to every served value, including API `trace[]` output, and requires for each one a source, pinpoint, verbatim quote, access date, version in force, and an archived copy with its hash, in which readers see the quote highlighted. Bulk data gets no exception. What changes is only how the evidence is produced: mechanically, from archived source files, instead of by hand from live pages.

### 3.1 Mechanism

1. **Raw archive.** Every ingest fetch is stored unmodified and content-addressed: `raw/<sha256>` in object storage (R2), with a `RawArtifact` manifest committed to git. The repo keeps manifests only.
   - Observed sizes per snapshot: EU CN PDF 14 MB, US HTS JSON 12.6 MB, CA XLSX 3.9 MB, CH duty XLSX about 4 × 10 MB, JP chapter HTML 97 × ~0.6 MB, and a TARIC daily ZIP of ~60 KB.
   - Snapshots are retained indefinitely. With no `knownAt` dimension (§2.1), the archive is the only record of what a source said on a given day.
   - An ingest run archives a response only when its bytes differ from the source's last snapshot (`apps/ingest-worker/src/worker.ts`).
2. **Locator and verbatim quote.** Each parsed value records `extractedText` (the exact cell or row string, which is the quote) and a `Locator` into one archived artifact. A verifier re-opens the artifact by hash, re-hashes it, re-extracts at the locator, asserts equality with `extractedText`, and asserts that the claimed value appears in it (`verifyProvenance` in `apps/api/src/customs/duty/archive.ts`; `bun scripts/raw-archive.ts verify`). "Capture" for bulk data is this extraction from the archived file (`captureFromArchive`, `bun scripts/raw-archive.ts capture`), never a live fetch. Non-English quotes carry an author's translation when displayed.
3. **Version in force.** Each value records `inForce` (the source revision and the date it applies from, e.g. HTS 2026 Revision 23 from 2026-11-10); the access date is the artifact's `retrievedAt`. Each value also records, where the source names one, its legal act and pinpoint:
   - EU: TARIC `regulation_id` mapped to CELEX/ELI; for MFN cells, a second locator to the CN8 row in the CN regulation PDF.
   - US: the HTS revision PDF page. CA: the consolidated PDF page. JP: e-Gov revision id and table row. CH: the Generaltarif PDF. SG: the Customs (Duties) Order First Schedule.
   - A value whose source is competent-authority data without a mechanically derived legal pinpoint is labelled "authority data", not "law" (AGENTS.md source rank 2). It still needs the archived artifact, locator and version.
4. **Highlight from the archive, on demand, not from a live page.** The evidence is the archived artifact, its hash and the locator. Readers see the quote highlighted in that artifact at the locator (PDF page region, XLSX row, HTML node, JSON value), rendered on demand by the evidence viewer from the hash-addressed archive; nothing is rendered in batch and no crop is stored. A screenshot is stored only for an artifact that cannot be rendered meaningfully. A live deep link, even with a date parameter such as TARIC `SimDate`, can show a later correction for the same date, so it is never evidence; `deepLink` is a navigation aid only. Sources without a stable per-code page (CH xtares, SG, CA) need no special case, because the highlight comes from the archived file.
5. **Serve only evidenced values.** A value is served only when items 2–4 are complete: on a published page, in `llms.txt`, in a compliance guide, and in any API response or `trace[]` step. Its archived artifact must be stored and servable at its hash, and the verifier must have located its quote there. A value whose artifact or locator is missing or unverified evaluates to unknown, with a reason in `unknowns[]`. The build fails if a displayed value lacks any element. The API refuses to apply a measure that lacks any element.
6. **Independent cross-checks.** Run these on each ingest:
   - EU TARIC against UK XI
   - JP schedule against e-Gov statute
   - UK API against the reference document, for MFN
   - US JSON against the PDF, for a sample

   **Legal overrides need their own evidence.** Where a legal act settles a disagreement with a feed row (for example TARIC dates measure 107 from 2026-11-01, while Regulation 2026/382 arts 2 and 4 apply the duty from 2026-07-01), the overriding value is evidenced by the legal act, archived like any other artifact: a `Provenance` entry with `field: "validFrom"`, the archived OJ text, a locator to the operative sentence ("It shall apply from 1 July 2026."), `extractedText` and version in force. The gate checks each field against the provenance entry that names it, so the TARIC row's evidence cannot back the July date. The TARIC row's provenance is kept on the measure as a recorded disagreement (`supersededBy: "validFrom"`) and is never shown as support for the served value. `trace[]` cites the legal-act evidence that drove the quote. Where no legal act settles the disagreement, the value is withdrawn from quoting and publication, with an `unknowns[]` reason.
7. **Drift and staleness.** `health.ts` records per-source `sourceVersion` and last success. A value whose source is older than the source's cadence plus a grace period is quoted with `stale: true`, and is never silently treated as current.

### 3.2 Proposed AGENTS.md additions

Add a section "Bulk tariff data" after "Updating pages". It adds rules for bulk ingest; it relaxes none of the existing ones.

> **Bulk tariff data.** Tariff values ingested in bulk by `tools/ingest` meet every requirement in "What a citation must contain", for every place they are served, including API `trace[]` output. In addition:
>
> 1. Ingest only from the source listed for that jurisdiction in `docs/duty-matrix-design.md` §1. A replica published by another authority, such as the UK XI tariff for EU measures, may serve only as a cross-check and is never a citation.
> 2. Store every fetched response unmodified, addressed by its SHA-256 hash, with the request URL, retrieval time, HTTP status, and source version. Never edit an archived response.
> 3. Every value records the verbatim source text it was parsed from, a locator into the archived response (sheet/row/column, JSON pointer, XPath, or PDF page and line), and the source version in force. The build re-extracts at the locator and fails if the text differs or does not contain the claimed value.
> 4. Readers see the quote highlighted in the archived response at the locator, rendered on demand from the hash-addressed archive, never from a live page. A live URL is not evidence, even with a date parameter. A screenshot is stored only for a response that cannot be rendered meaningfully.
> 5. A value without a complete citation and a stored, servable archived response is not served anywhere. The quote API returns it as unknown.
> 6. Every measure records its legal act. Where the source names one (TARIC `regulation_id`, HTS revision, statute revision), link the official text of that act. Values without a mechanically derived legal pinpoint are labelled "authority data", not "law".
> 7. A duty that the parser cannot represent exactly is stored as `unparsed` and quoted as unknown. Never approximate a specific, compound, or conditional duty as a percentage. Never treat a missing row as 0 or as duty-free.
> 8. If two official sources disagree for a value and no legal act settles it, remove the value from quotes and publication, record the disagreement in `unknowns[]`, and report it. Do not pick one.
> 9. A source that is older than its declared cadence plus grace marks its values `stale`. Never present stale data as current.
> 10. Ingest code is evidence. Changes to a parser must ship with fixture tests on archived responses that cover every duty-expression type the parser emits.

Item 7 of "What a citation must contain" already makes the archived copy and its hash the evidence, with the highlight rendered on demand and a screenshot only where the copy cannot be rendered. Rule 4 above applies that to bulk artifacts.

## 4. Phased plan

| Phase | Scope | Work | Size (observed unless marked) |
|---|---|---|---|
| 0 (done, 0.3.0) | Model + evidence infra | `MeasureSchema` and `GoodsCodeSchema` with in-force dates; `DutyExpr` evaluator with exact rational arithmetic and per-jurisdiction rounding (`duty/rounding.ts`); raw archive + locator verifier and capture from archived files; quote inputs `netWeightGrams` (existing), `grossWeightGrams`, `volumeLitres`, `alcoholByVolumePct`, `supplementaryUnits`, with `INPUT_REQUIRED` and a `dutyRange` when one is missing; `GET /v1/customs/inputs`; the current tariff entries compiled into measures with no quote change; dated reduced VAT rates; D1 schema and ingest Worker defined, not applied. Deferred to phase 1: `GeoGroup` rows, `documents`/`manufacturer` inputs, the viewer for JSON/CSV locators, and moving the EU €3 duty and handling fee from `rules/tariffs` policies into measures | — |
| 1a | EU | TARIC monthly extract (confirm CIRCABC file URLs) + daily deltas; parser for TARIC duty strings (`%`, `EUR`, `EUR DTN`, `MIN`/`MAX`, `Cond:` chains, EA/ADSZ/ADFM); CN 2026 PDF locator for MFN; XI divergence check | CN8 9,776; HS6 5,616; declarable ~16.8k (XI count as proxy); measures: **estimate 10^5–10^6** incl. AD additional codes and controls (not measured); daily delta ~450 measure rows (2026-12-04) |
| 1b | GB | UK API `/uk/api/` with developer-portal OAuth key; enumerate 21 sections → 16,794 declarable codes → commodity calls (≈ 22 min at 750 req/min); same TARIC-style parser on structured components | 16,794 codes; 64 measures on one sampled code (0702009907), so **estimate 10^5–10^6** |
| 2a | US | One `exportList` JSON per revision; parse general/special/other columns + program letters (`other` → `non_mfn_base` with a General Note 3(b) `GeoGroup`); Ch. 99 from notes; AD/CVD as blocker flag only | 6,858 HTS8, 19,949 HTS10, 3,112 Ch. 99 rows, ~1,800 non-ad-valorem general rates |
| 2b | CH | BAZG duty XLSX ×4 + tariff_8_digit + FTA list; gross-mass input | 10,203 TN8; 89,366 duty rows for ch. 01–30 alone (all chapters **not counted**) |
| 3a | CA | CBSA XLSX; 28 rate columns → measures by tariff treatment (GT → `non_mfn_base` with a List of Countries `GeoGroup`); SIMA list as blocker flag; surtax orders inventory | 7,372 items × up to 28 treatments |
| 3b | JP | 97 chapter HTML pages per edition; expanded-grid column mapping (General → `statutory_general`, Temporary → `statutory_temporary`, WTO → `wto_bound`, GSP/LDC/EPA → `preferential`); e-Gov cross-check | **not counted**; 22 EPA columns |
| 3c | SG | 597 dutiable lines as `excise_at_import` (specific and ad valorem) plus customs-duty measures; codes without a row stay unknown | 597 |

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
- **History volume.** With in-force dates only, D1 keeps the rows in force now and in the future plus ended rows; superseded corrections are overwritten. Row-level normalized EU history grows ~0.06–0.23 GB a year (workload analysis §3.3), within one D1 database for years. The raw archive in R2 grows ~2–4 GB a year without GB (§4.2 there).

## 5. Size summary

| Jur. | National lines (observed) | HS6 | Measures / rate cells |
|---|---|---|---|
| EU | 9,776 CN8; ~16.8k TARIC10 (XI proxy) | 5,616 | not measured; estimate 10^5–10^6 |
| GB | 16,794 declarable | ~5.7k | not measured; estimate 10^5–10^6 |
| US | 6,858 HTS8 / 19,949 HTS10 | 5,669 | ~6.9k lines × 3 columns + special-program lists + 3,112 Ch. 99 |
| CA | 7,372 | not counted | ≤ 7,372 × 28 |
| JP | not counted | not counted | not counted |
| CH | 10,203 TN8 | not counted | ≥ 89,366 (ch. 01–30 only) |
| SG | 597 dutiable (rest unknown) | — | 597 × 2 (customs, excise) |

## 6. Open questions for the maintainer

Items 2, 3, 6 and 7 are settled or proposed in §7.

1. **API contract.** Should `/v1/customs/quote` require a national code when duties differ below HS6, or return ranges? Should the anonymous "20 unique HS6/day" limit count national codes?
2. **Storage.** Choose between per-code KV blobs, R2 objects, or D1. DESIGN.md currently says "Zero D1 on the hot path".
3. **Scope of trade remedies.** Compute AD/CVD where the source is structured (EU, GB), and only flag them in the US and CA? Or flag them everywhere? This includes whether they stack on the EU €3 duty (§2.3 step 3).
4. **Excise at import beyond SG.** SG excise is modelled as `excise_at_import` (§1.8). Should CH and JP excise collected at import be measures too, or stay with the VAT overlays?
5. **Evidence rules.** Accept the §3.2 additions? Every served value needs its archived artifact and a verified locator, so values wait as unknown until the archive and verifier have run for their source. Highlights are rendered on demand from the archive, so there is no batch of 10^5–10^6 crops to render or store.
6. **Credentials.** Register a UK developer-portal key, and an EU Login if CIRCABC monthly files turn out to need a session. Both involve account details that only the maintainer should supply.
7. **Public raw archive.** May the raw archive be public? This depends on the unconfirmed CA, CH, SG, and US licence terms.
8. **XI.** Keep `eu-xi.ts` as a cross-check job, or remove it after TARIC ingest lands?
9. **HS 2028.** The WCO HS 2028 amendments are expected to apply from 1 January 2028 (**UNVERIFIED**). Goods codes with in-force dates handle this, but correlation tables between versions are a separate ingest.

## 7. Decisions (2026-12-10)

These settle the "Waiting on the data-volume analysis" list of issue #24, using the numbers in `docs/analysis/tariff-data-workload.md` ("the workload analysis"). The decisions that turn on cost or licence risk (7.1, 7.4) were confirmed by the owner on 2026-12-10.

### 7.1 Storage: D1 canonical store, R2 raw archive, no separate read copy yet

**Confirmed by the owner, 2026-12-10** (running cost; it also replaces DESIGN.md's "Zero D1 on the hot path").

- **Canonical store: one D1 database (`muchasbananas-duty`)**, row-level and source-level: measures attached where the source attaches them, conditions and provenance as their own rows, goods-tree ancestry resolved at read time (≤5 nodes). Schema: `apps/ingest-worker/migrations/0001_duty_matrix.sql`.
  - Fit: normalized data is ~0.33 GB in total, and normalized EU history grows 0.06–0.23 GB a year (workload §2.4, §3.3), far inside 10 GB per database. Expanded per-code records with conditions inlined (~4.9 GB, and 13.5–40 GB of EU history over 5 years) do not fit one database; that layout is rejected.
  - Writes: 0.36M–1.2M rows a year including EU conditions (§3.2), against 50M rows a month included.
  - Listings, filters and search (R7, R8, R11 in workload §5.1, the website rate tables): one indexed query each, and FTS5 for descriptions. Every other option needs these precomputed.
  - Consistency: an ingest batch commits on the primary; a quote never mixes two deltas within a query. KV would mix them for up to ~60 s.
- **Raw archive: R2 (`muchasbananas-raw-archive`)**, `raw/<sha256>`, 2–4 GB a year without GB (workload §4.2) at $0.015/GB-month. D1 holds the manifest rows (`raw_artifacts`).
- **No separate fast read copy now.** Reads are point lookups of ~14–175 rows per line (§5.3). At scenario A and B (up to 100k quotes a day) D1 with read replicas (Sessions API) serves them within the included 25 billion rows read a month. A per-code KV copy, compiled from D1 after each ingest, is added only when measured traffic approaches scenario C (~1,450 line lookups/s at peak, above D1's single-database ceiling of ~1,000 queries/s). At C the KV copy costs ~$370/month in reads against ~$23–107 for D1 (§6.2), so it is a throughput decision, not a default.
- **Until phase 1 ingest lands**, the API keeps the hand-verified entries bundled in the Worker (`rules/tariffs`, compiled to measures at load). The API Worker gets its D1 binding with phase 1, when the database exists.

### 7.2 Anti-dumping and countervailing duties: flag, do not compute (phase 1)

Decided, engineering. AD/CVD rates are company-specific, change on review, and need the manufacturer's additional code; US AD/CVD is not in the HTS (§1.4) and CA SIMA is an HTML list (§1.5). Phase 1 ingests EU and GB AD/CVD measures (kinds `anti_dumping`, `countervailing`) and, for US and CA, the scope lists. When one is in force for the line's code and origin, the quote returns a blocking `unknowns[]` entry naming the measure, its legal act and the residual rate where the source gives one, and does not add it to the duty. Computing EU and GB AD/CVD from a `manufacturer` input is a later phase, once the residual-rate and company-code evidence is in place. Whether trade remedies stack on the EU €3 duty stays an `unknowns[]` entry (§2.3 step 3).

### 7.3 Evidence for bulk data: captured at ingest from the archived file, verified before serving

Decided, engineering. No batch of screenshots: the workload analysis prices 0.63M–1.11M captures at 26–46 GB per snapshot (§4.3); none of them is needed.

- **When:** at ingest, for every new or changed row. The parser records the locator and `extractedText`; the verifier then re-reads the archived bytes at the locator (`captureFromArchive`) and sets `provenance.verified_at`. A row whose provenance is not all verified is not served (§3.1 item 5).
- **Re-verification:** in full when a parser version changes (its `parser` string), and for a daily random sample, so drift in the verifier itself shows up.
- **Display:** the evidence viewer highlights the locator in the archived file on demand (JSON pointer, CSV cell, text lines; XLSX and PDF with phase 1). A screenshot is stored only for an artifact that cannot be rendered (AGENTS.md item 7).

### 7.4 Public raw archive: public only where the licence allows it

**Confirmed by the owner, 2026-12-10** (licence risk). Serve archived artifacts publicly, by hash, only for sources whose reuse licence is confirmed: GB (Open Government Licence v3.0), EU (Commission Decision 2011/833/EU; europa.eu content CC BY 4.0 "unless otherwise indicated") and JP (Public Data License 1.0) (§1.1). Keep US, CA, CH and SG private until their terms are confirmed (§1.1 marks them **UNVERIFIED**); for those, the viewer shows the archived cell or row at the locator (the quote, which a citation may reproduce), not the whole file. Confirming each remaining licence is a task for phase 1, per source.

### 7.5 A separate ingest Worker; Cron Triggers, and Workflows for long runs

Decided, engineering (proposed in issue #24, 2026-12-05). One Worker, `muchasbananas-ingest` (`apps/ingest-worker/`):

- It holds the write bindings (D1, R2) and the source credentials. The UK Trade Tariff OAuth client (`UK_TARIFF_CLIENT_ID`, `UK_TARIFF_CLIENT_SECRET`) moves to it from `muchasbananas-api` when it is first deployed; the API Worker keeps no source credentials. Owner action at that deploy: create the database and bucket, apply the migration, set the secrets, remove them from the API Worker.
- **Schedules:** Cron Triggers per source rhythm (EU daily delta after 19:00 CET on weekdays, GB around 05:20 UTC, the edition-based sources checked daily and archived only when the bytes change).
- **Long runs:** the full GB pull (~16.8k calls, ~22 min at 750 requests/min) and EU monthly reloads run as Cloudflare Workflows, one step per batch of codes, so each step stays inside a Worker invocation's limits (1,000 subrequests to bindings, CPU time) and retries on its own. Queues are not needed at this volume; they can fan out per-code work later if Workflows prove too slow.
- **Failures:** every run writes an `ingest_runs` row (`ok`, `unchanged`, `error`). Alerting on errors and on staleness (a source older than its cadence plus grace) is issue #23.
- **GitHub Actions** keeps build, test and deploy only. The "Deploy ingest" workflow applies pending D1 migrations and deploys the ingest Worker on every push to main.

### 7.6 UK developer-portal key

The credentials are stored as Worker secrets on `muchasbananas-api` (issue #24, comment of 2026-12-05). They move to the ingest Worker under §7.5. Worker secrets cannot be read back or copied between Workers, so the move is an owner step: `wrangler secret put UK_TARIFF_CLIENT_ID --name muchasbananas-ingest`, the same for `UK_TARIFF_CLIENT_SECRET`, then `wrangler secret delete … --name muchasbananas-api` for both. GB ingest stays off until the ingest Worker has them.

## 8. Phase 1 resources (created 2026-12-10)

| Resource | Name | Id / address | Notes |
|---|---|---|---|
| D1 database | `muchasbananas-duty` | `c5fb81c4-7bb6-486e-a1ce-1e018f1916df` | Location hint WEUR; read replication `auto` (Sessions API). Migrations in `apps/ingest-worker/migrations/`, applied by the "Deploy ingest" workflow |
| R2 bucket, private | `muchasbananas-raw-archive` | binding `RAW_ARCHIVE` | Every archived response, `raw/<sha256>` |
| R2 bucket, public | `muchasbananas-raw-public` | `https://raw.muchasbananas.com/raw/<sha256>` | A copy of GB, EU and JP responses only (§7.4); written by the ingest Worker (`PUBLIC_ARCHIVE_JURISDICTIONS`) |
| Worker | `muchasbananas-ingest` | Workflow `muchasbananas-ingest` (binding `INGEST_WORKFLOW`) | Each cron starts one Workflow instance per source; `wrangler workflows trigger muchasbananas-ingest '{"sourceId":"…"}'` starts one by hand |

### 8.1 EU TARIC ingest (issue #73)

Observed 2026-12-10, replacing the **UNVERIFIED** monthly-file URLs of §1.2:

- The CIRCABC library of the group is listable without a login: `GET https://circabc.europa.eu/service/circabc/spaces/<folder id>/children?guest=true` (the `nodes/…` path of the probe returned 404). The monthly extract is in "TARIC data/<year>/<NN - Month>"; for December 2026 that folder holds "Duties Import 01-99.xlsx" (9.3 MB, 171,642 measure rows, produced 2026-12-01T06:08:34Z), "Measure exclusions.xlsx", "Geographical areas composition.xlsx", "Nomenclature EN.xlsx" and 14 other files. Each downloads from `https://circabc.europa.eu/sd/a/<node id>/<file name>`.
- The daily ZIP downloads from `taric_management.jsp?publicationDate=<YYYY-MM-DD HH:MM>&message=extract` after two redirects that set a session cookie. Its "Measures" sheet has columns GOODS CODE, ADD_CODE, ORD_NUMB, START_DATE, DESCR_START_DATE, END_DATE, RED_IND, REGULATION, DUTY, GEOGR_AREA, MEAS_TYP_ID, PUBLISH (INSERT, UPDATE, DELETE) and REC_SEQ_NUM. It carries no exclusions.
- Neither extract carries a measure SID. A measure is identified by goods code, additional code, order number, origin code, measure type and start date (`nativeKey` in `apps/ingest-worker/src/eu/taric.ts`).

The ingest (`apps/ingest-worker/src/eu/`), run by the `eu.taric` Workflow on the weekday 19:30 UTC cron:

1. Finds the latest month folder. When its files differ from the loaded ones, archives the four files (private and public bucket), parses them from the archived bytes, replaces every TARIC row in D1, and verifies every row's quote against the archive (§7.3).
2. Applies, oldest first, every daily delta published after the extract was produced and not yet applied, each archived and verified the same way.

Scope: chapters 61, 85 and 90 (`TARIC_CHAPTERS`): the MVP's eyewear lines and the chapters of the other `rules/tariffs` entries. Group memberships are loaded for all groups. Of the December extract that is 6,258 measures (mfn 675, preferential 4,220, preferential quota 195, suspensions 668, quotas 34, end use 261, anti-dumping 138, countervailing 52, additional 9, low-value duty 3, handling fee 3), 2,000 goods codes and 3,013 group memberships. Measure types without a duty (controls, prohibitions, supplementary units, AD/CVD notices) are not loaded.

Duty texts are parsed by `taric-duty.ts`: ad valorem, specific per kg, 100 kg, tonne, hl, l, item, pair and 1,000 items (net mass, or gross with qualifier G), sums, and MIN/MAX bounds. Conditional duties ("Cond: …"), agricultural components (EA, ADSZ, ADFM and their reduced forms), other units and qualifiers, and the flat per-item amounts of measure types 107 and 800 stay `unparsed` (unknown when quoted). The fixtures in `apps/ingest-worker/test/fixtures/taric/` are real archived files: one row per distinct duty-text shape of the December extract (85 shapes), the 2026-12-09 daily ZIP and the December group-membership workbook.

The loaded rows are not yet served by the quote API (phase 1 step 4).

### 8.3 API read path (issue #73)

The API binds the duty store as `DUTY_DB` and reads it through D1 sessions (`withSession("first-unconstrained")`, so read replicas serve it), cached per isolate for five minutes (`apps/api/src/customs/duty/d1.ts`):

- **Rates.** `RATE_SOURCE` names the source each jurisdiction's rates come from. All are `bundled` (rules/tariffs): switching EU to `eu.taric` or US to `us.hts` would price every national code and ask for one where the HS6 does not settle the rate (§6, Q1), and the US program and column-2 groups are not yet resolved to countries. The read path is the same for either source: `dutySetFromD1` reads one source's goods codes and verified measures in data order. `bundledStatements` writes the compiled rules/tariffs as source `bundled`. `bun scripts/quote-regression.ts --baseline . --d1` runs the candidate engine on duty sets read back from D1 (SQLite with the production migrations): 229,768 quotes, 0 differ.
- **Trade defence.** Anti-dumping and countervailing measures (TARIC 551–554) come from the ingested rows: verified rows only, origin groups resolved through `geo_groups`. A line whose code (or, without one, any code under its HS6) and origin they cover gets the blocking unknown `TRADE_DEFENCE_MEASURE`: the duty depends on the exporter's additional code, which the quote does not price. On 2026-12-10 none of the 190 loaded measures touches an HS6 of rules/tariffs, so no live quote changed.
- **Fallback.** Without the binding, or when D1 fails, quotes use the bundled data alone, as before.
- **EU per-item charges as measures.** The compiled EU set carries the EUR 3 low-value duty (`low_value_flat`) and the EUR 2 handling fee (`handling_fee`) as per-item measures on every code (`goodsCode "*"`), with the claims of `lowValuePolicy` and `handlingFeePolicy`. The engine still applies the conditions (value ceiling, buyer type, IOSS) from the policies. TARIC carries both as measure types 107 and 800; its 107 rows start 2026-11-01, not 2026-07-01 as Council Regulation (EU) 2026/382 Art. 2 says, so the legal source stays the bundled policy.

### 8.4 Freshness and alerts (issue #73)

- **Per quote.** A quote that read ingested data (today: the EU trade-defence measures from TARIC) has a `duty_data_freshness` trace step naming the source and its last successful ingest (`ingest_runs` of `eu.taric.daily`), and `stale` in the response. `stale` is true when that ingest is older than the source's interval (EU: 96 hours, so a Friday run still covers Monday), and the quote then carries the warning `DUTY_DATA_STALE`. Quotes that read no ingested data have no `stale` field.
- **Per source.** `/health` reports `ingest`: for each recorded run (`eu.taric.monthly`, `eu.taric.daily`, `us.hts.exportList`, `us.hts.load`) the last run, its status and error, the last success and whether it is stale; null when D1 is unbound or unreadable.
- **Alerts.** The "Ingest alert" workflow (08:30 and 21:15 UTC) reads `/health` and opens the issue "Duty data ingest needs attention" when a run failed or a source is stale, comments on it while that lasts, and closes it once every run is healthy. The ingest-weekly alert of #23 belonged to the frozen engine repository; this replaces it.

### 8.2 US HTS ingest and GB

**US.** The daily 07:00 UTC run archives the USITC export (`us.hts.exportList`, private bucket: the US licence is unconfirmed, §7.4) and, when the archived bytes changed since the last load, loads it into D1 as source `us.hts` (`apps/ingest-worker/src/us/`): for chapters 61, 85 and 90, every coded line becomes a goods code (10-digit lines declarable), and each rate column a measure on that line: `general` as `mfn` (erga omnes), `other` as `non_mfn_base` for the group `US:GN3b` (General Note 3(b); its membership is not loaded yet), and each "rate (programs)" group of `special` as a `preferential` measure for the program indicators (`US:SPI:<code>`, not yet resolved to countries). Each measure's quote is the rate cell, located by JSON pointer and verified against the archive. Rates parsed: ad valorem, Free, ¢ or $ per kg, t, liter, each, dozen or pair, and sums; the rest stays `unparsed`. The export names neither a revision nor dates, so a loaded measure is valid from the day its artifact was retrieved. Chapter 99 stays in the hand-verified overlay; AD/CVD is not in the HTS (§1.4).

**GB.** Not ingested yet: the UK Trade Tariff OAuth client is a secret of `muchasbananas-api` only (§7.6).

The UK Trade Tariff OAuth secrets stay on `muchasbananas-api` until the owner sets them on `muchasbananas-ingest` (§7.6): Worker secrets cannot be read back, and a Secrets Store binding would need the values to be entered again as well.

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
