# Tariff data: volume, change rate and access patterns

Status: internal engineering analysis to help choose a storage design. It does not propose a schema or a store.
Measured on 2026-12-05. Companion to `docs/duty-matrix-design.md`, which lists the sources.

Labels used on every number:

- **Observed:** counted from a file or response fetched on 2026-12-05. The source URL is in the section.
- **Estimated:** derived; the method is stated next to it.
- **Not measured:** the reason is stated.

Terms:

- **Code:** a declarable national goods code (TARIC10, UK10, HTS10, CA tariff item, JP 9-digit statistical line, CH TN8, SG HS8).
- **Rate cell:** one rate for one code and one origin group (one column of a national schedule, or one TARIC/UK measure). The normalized JSON sizes below store one JSON object per cell.
- **Attached measure (EU, GB):** a measure as the source stores it, attached to one node of the goods tree. **Expanded measure:** the same measure repeated on every declarable code below that node.

## Summary

| Jur. | Codes | Rate cells / measures | Normalized JSON (current) | Raw snapshot | Updates / year | Records changed / update |
|---|---|---|---|---|---|---|
| EU | 16,803 (O) | 171,642 attached; 1,230,672 expanded (O) | 42.5 MB attached measures + 57.5 MB conditions, footnotes, exclusions (O); ~284 MB expanded (E) | 115.5 MB monthly extract (O) | ~250 daily deltas + 12 monthly extracts (O) | median 578, max 5,936 measure rows per daily delta (O, 30 deltas); ~109k–390k per year (E) |
| GB | 16,794 (O) | ~1.15M expanded (E, 199-code sample, 95% CI 1.12–1.19M) | ~720 MB expanded with conditions (E) | no bulk file; ~5.1 GB as per-code API pull (E) | daily (O) | median 0, mean ~38 commodity change events per day (O, 2026-09-09 to 2026-12-05); ~94k expanded measures per year (E, wide error) |
| US | 19,949 HTS10 + 3,112 ch. 99 rows (O) | 145,343 (O) | 21.0 MB (O) | 12.6 MB JSON + 18.8 MB PDF (O) | 24 in 2026, 33 in 2025 (O) | median 16 change-record rows per revision, max 811 (O); staged 1 January cuts not measured |
| CA | 7,372 (O) | 177,954 (O) | 26.3 MB (O) | 3.9 MB XLSX (O) | 1–4 editions (O) | 1,349 cells (0.76%) T2026-3 → T2027 (O); ~6.7k cells when a new FTA column arrives (E) |
| JP | 9,659 (O) | 201,334 (O) | 24.2 MB (O) | 40.2 MB HTML (0.83 MB gzip) (O) | 2–7 editions (O) | ~16.6k cells in the April edition, ~400 in the others (E, 6-chapter sample) |
| CH | 7,511 with duty rows; 10,203 in TN8 list (O) | 250,855 (O) | 62.8 MB (O) | 29.7 MB XLSX (O) | monthly per BAZG FAQ (docs) | ≥15k rows per year, in bursts of ~6k (E, lower bound) |
| SG | 597 (O) | 1,194 (O; 1,186 parsed) | ~106 KB (O) | 79 KB PDF (O) | 1–8 amending orders (O) | 10–100 cells per order (E) |
| **Total** | **~79k** | **~1.1M at source level (EU attached, GB at EU fan-out); ~3.2M with EU and GB expanded** (E) | **~0.3 GB at source level; ~1.2 GB expanded** (E) | | | **~1k–3.5k records per day** (E, §3.3) |

(O) Observed, (E) Estimated.

## The five numbers that matter most for storage

1. **73 measures per EU code** (median 74, p95 102, max 326). An EU per-code record is ~46 KB at the median normalized size (73 × 628 B, Estimated). One attached EU measure fans out to 7.2 codes on average (Observed: 1,230,672 / 171,642).
2. **~1.2M expanded measures each for EU and GB**, against ~150k–250k rate cells for each other jurisdiction. Two jurisdictions hold ~75% of the rows.
3. **EU writes ~110k–390k measure rows a year, published every working day**, with peaks of 5,936 measures and 19,231 conditions in one delta. Every other source publishes 1–33 times a year.
4. **85–94% of non-EU/GB cells are free or zero** (US 85%, CA 93%, JP 87%, CH 94%). In CH chapters 31–97, 52 of 161,489 rows are non-zero.
5. **Read:write ratio of ~75:1 at 1k quotes/day and ~750,000:1 at 10M quotes/day** (Estimated, §5.3). Reads are point lookups by code; listings and history are rare.

## 1. Entities and counts

### 1.1 EU (TARIC)

Source: the TARIC monthly extract on CIRCABC, December 2026 folder (reference day 2026-12-01).

- Group: `https://circabc.europa.eu/service/circabc/groups/0e5f18c2-4b2f-42e9-aed4-dfe50ae1263b?guest=true`
- Folder listing: `https://circabc.europa.eu/service/circabc/spaces/{nodeId}/children?guest=true` (the `/nodes/{id}/children` path in the design doc returns 404). Library root node `90dd4b94-39dd-45f4-8f33-ec9ef9820016`.
- Files: `https://circabc.europa.eu/sd/a/{nodeId}/{filename}`. No login needed. The December 2026 folder holds 19 files, 115,502,888 B. Monthly folders from 2025-07 to 2026-12, with an archive back to 2018.

This settles the design doc's "UNVERIFIED" note on the monthly file URLs.

| Entity | Count | Basis |
|---|---|---|
| Nomenclature nodes | 25,959 | O |
| Declarable codes | 16,803 | O |
| Import measures, attached ("Duties Import 01-99") | 171,642 (in force 147,193; future-dated 24,427; ended 22) | O |
| Import measures, expanded ("Taric measures 20261201.xlsx") | 1,230,672; per code mean 73.2, median 74, p95 102, max 326 (6907220000) | O |
| Measure types (attached / expanded) | 83 / 109 | O |
| Type 142 (tariff preference) | 93,390 attached rows; 68% of expanded rows | O |
| Measure conditions | 109,147 | O |
| Measure–footnote links | 144,493 | O |
| Geographical exclusions | 34,162 | O |
| Geographical areas / groups | 316 / 62 | O |
| Origins used by import measures | 148 | O |
| Legal acts listed / cited by import measures | 4,472 / 631 | O |
| Additional codes (listed / used) | 3,438 / 2,329 | O |
| Footnotes | 2,705 | O |
| Quota order numbers | 1,557 | O |

Cross-check: 150 random codes through the XI API (`https://www.trade-tariff.service.gov.uk/xi/api/commodities/{code}`) gave 72.5 measures per code (95% CI 67.4–77.6), so ~1.22M expanded (1.13–1.30M). That agrees with the observed 1,230,672. XI is a cross-check only (AGENTS.md; design doc §1.2).

SOAP `goodsMeasForWs` cannot count measures for all origins: `countryCode` is required and must match `[A-Z][A-Z]`; other values return fault 500 (Observed, `https://ec.europa.eu/taxation_customs/dds2/taric/services/goods`).

### 1.2 GB (UK Trade Tariff API)

Base: `https://www.trade-tariff.service.gov.uk/uk/api/...`. Docs: `https://docs.trade-tariff.service.gov.uk/llms-full.txt`, `https://docs.trade-tariff.service.gov.uk/llm-guide.md`.

No public bulk download exists. The CDS daily extract named in `/uk/api/updates/latest` is not public (Observed).

| Entity | Count | Basis |
|---|---|---|
| Declarable codes | 16,794 | O (`/uk/api/goods_nomenclatures/section/{1..21}`) |
| Measures per code | mean 68.7 (import 64.7, export 4.1), sd 13.9, 95% CI 66.8–70.6 | E: 199 random declarable codes via `/uk/api/commodities/{code}` |
| Expanded measures | ~1.15M (1.12–1.19M) | E: mean × 16,794 |
| Attached measures | ~160k | E: 1.15M ÷ EU fan-out 7.2. Assumes GB attaches measures at the same tree depth as TARIC, from which it derives. Not measured |
| Geographical areas / of which groups | 366 / 103 | O (reference list endpoint) |
| Measure types | 245 | O |
| Quota order numbers | 795 | O |
| Legal acts / footnotes / additional codes seen in the sample | 91 / 172 / 160 | O (sample only; totals not measured) |
| API response per commodity | mean 303 KB | O; full pull ~5.1 GB (E) |

Rate limit: anonymous requests got HTTP 429 at about 4 req/s, and later `as_of` calls slowed to 1–5 per minute (Observed). The docs say higher limits need a developer-portal key (750 req/min per key, per design doc Appendix A).

### 1.3 US (USITC HTS)

Source: `https://hts.usitc.gov/reststop/exportList?from=0101&to=9999&format=JSON&styles=false` (2026HTSRev23; 12,642,109 B; sha256 prefix `532e0c00ff4300e1`).

| Entity | Count | Basis |
|---|---|---|
| Export rows | 35,805 | O |
| HTS10 lines (excluding ch. 99) | 19,949 | O |
| Rows with an 8-digit number | 3,747 | O |
| Ch. 99 rows (additional duties) | 3,112 | O |
| Rows with `additionalDuties` text | 810 | O |
| Footnote references | 4,690 | O |
| Rate cells: `general` / `other` (column 2) / `special` split per program | 13,802 / 13,646 / 117,895 | O |
| Rate cells total | 145,343 | O |
| Special-program codes (geo groups) | 27 | O |
| Distinct legal sources in the 2026 Change Records | 35 (proclamations, executive orders, notices, 19 U.S.C. 1484(f)) | O |
| `quotaQuantity` | always empty | O |

AD/CVD is not in the HTS (design doc §1.4).

### 1.4 CA (CBSA Customs Tariff)

Source: `https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/2026/01-99/01-99-2026-3-eng.xlsx` (T2026-3, effective 2026-12-01; 3,921,192 B).

| Entity | Count | Basis |
|---|---|---|
| Rows | 23,023 | O |
| Tariff items with an MFN cell | 7,372 | O |
| Treatment columns (geo groups) | 27 (MFN, GT, 25 preferential) + `CAD`, always empty | O |
| Rate cells | 177,954 | O |
| SIMA measures in force | 194 rows (147 dumping, 44 subsidy, 3 undertakings), 628 distinct HS10 | O (`https://www.cbsa-asfc.gc.ca/sima-lmsi/mif-mev/menu-eng.html`) |
| Surtax orders | not measured (not inventoried) | — |

### 1.5 JP (Japan Customs tariff schedule)

Source: `https://www.customs.go.jp/english/tariff/2026_12_03/index.htm`, chapter pages `data/e_01.htm` … `e_97.htm` (96 files; no chapter 77).

| Entity | Count | Basis |
|---|---|---|
| Table rows | 15,439 | O |
| 9-digit statistical lines | 9,659 | O |
| Rows with at least one rate | 11,072 | O |
| Rate columns (geo groups) | 27 (General, Temporary, WTO, GSP, LDC, 22 EPA) | O |
| Rate cells | 201,334 | O |
| Legal acts | Customs Tariff Act, Act on Temporary Measures, WTO schedule, ≥22 EPA annexes | O (column headers); not counted per cell |
| Quotas | in description text only; not counted | — |

### 1.6 CH (BAZG Tares data)

Source page: `https://www.bazg.admin.ch/de/tares-kostenlose-datenlieferungen-aufgrund-von-kundenwuenschen` ("Letzte Aktualisierung: 26.11.2026").

Files:

- `https://www.bazg.admin.ch/dam/de/sd-web/suXEbuatJI1d/duty_rates_chapter_01_to_30.xlsx`
- `https://www.bazg.admin.ch/dam/de/sd-web/8HOWtwQe30-s/duty_rates_chapter_31_to_63.xlsx`
- `https://www.bazg.admin.ch/dam/de/sd-web/dxAKUBpiFgx2/duty_rates_chapter_64_to_83.xlsx`
- `https://www.bazg.admin.ch/dam/de/sd-web/vCLXp0mDCgBz/duty_rates_chapter_84_to_97.xlsx`
- `https://www.bazg.admin.ch/dam/de/sd-web/F1BV6N4GlA4l/tariff_8_digit.xlsx`
- `https://www.bazg.admin.ch/dam/de/sd-web/pcDe6DdNlvTV/file_description_duty_rates.xlsx`

| Entity | Count | Basis |
|---|---|---|
| TN8 codes in the list / with duty rows | 10,203 / 7,511 | O |
| Duty rows (rate cells) | 250,855 (ch. 01–30: 89,366; 31–63: 67,886; 64–83: 33,743; 84–97: 59,860) | O |
| Normal / preferential rows | 8,204 / 242,651 | O |
| Country groups | 47 | O |
| Relief codes (ZCO) | 9 | O |
| Rows with a rate > 0 | 15,133 (6.0%); ch. 31–97: 52 of 161,489 | O |

### 1.7 SG (List of Dutiable Goods)

Source: `https://isomer-user-content.by.gov.sg/174/fcbe28a5-ec67-4fd9-85b1-e1ed4171d488/List%20Of%20Dutiable%20Goods.pdf` (79,398 B); list page `https://www.customs.gov.sg/doing-business/valuation-duties-and-fees/duties-and-dutiable-goods/list-of-dutiable-goods/` ("Last updated on 9 March 2026"); law `https://sso.agc.gov.sg/SL/CA1960-OR4`.

| Entity | Count | Basis |
|---|---|---|
| Dutiable HS8 lines | 597 | O |
| Rate columns | 2 (customs, excise) | O |
| Rate cells | 1,194 (1,186 parsed; 4 lines wrap badly) | O |
| Geo groups | 0 | O |
| Legal acts | 1 (Customs (Duties) Order, First Schedule) | O |

Codes without a row are unknown, not nil (design doc §1.8).

## 2. Record shape and size

### 2.1 Record sizes

| Jur. | Record | Median | p95 / p99 | Max (worst case) | Basis |
|---|---|---|---|---|---|
| EU | Attached measure, flat JSON row | 227 B | p95 330 B | 1,116 B | O |
| EU | Expanded measure, flat JSON row | 204 B | p95 316 B | 1,106 B | O |
| EU | Measure with components, conditions, footnotes (XI-style) | 628 B | p95 11.8 KB | 64 KB: 0702001007, quota 091104, type 143 (Morocco), 11 entry-price `Cond:` bands | O |
| GB | Measure with components and conditions | 627 B | p95 5.8 KB | 35 KB: 3827610010 (certificate texts) | O (sample) |
| US | Cell `{jur,code,column,geo,expr,type,units,rev}` | 144 B | p99 178 B | 580 B (9801.00.80 general text) | O |
| CA | Cell `{jur,code,column,expr,type,uom,effectiveFrom,edition}` | 147 B | — | 208 B | O |
| JP | Cell `{jur,code,col,expr,type,unit,edition}` | 118 B | — | 350 B | O |
| CH | Cell `{jur,code,relief,kind,geo,amount,currency,basis,validFrom,validTo,directTransport,season,text}` | 250 B | — | 439 B | O |
| SG | Cell | 90 B | — | 113 B | O |

Typical EU record: type 142 (tariff preference), origin TR, `0.000 %`, legal act Decision 0223/98.

These are cells without evidence. Evidence adds ~333 B per item (median of the 91 evidence items in `rules/evidence/claims/AT.json`) plus a capture reference (§4).

### 2.2 Per-code record (all measures for one code)

| Jur. | Cells per code (mean) | Per-code JSON (E: mean × median cell) |
|---|---|---|
| EU | 73.2 expanded measures | ~46 KB (max code 326 measures; with the 64 KB tail, a worst-case code can exceed 1 MB, not measured) |
| GB | 68.7 | ~43 KB |
| US | 7.3 (145,343 / 19,949) | ~1 KB |
| CA | 24.1 | ~3.5 KB |
| JP | 20.8 (per line) | ~2.5 KB |
| CH | 33.4 (per TN8 with rows) | ~8.4 KB |
| SG | 2 | ~0.2 KB |

### 2.3 Duty-expression types

Classifier for US, CA, JP, CH, SG: `scripts/dutyclass.py` in the scratchpad (free = `Free|Nil|0%`; ad valorem = number + `%`; specific = currency, ¢, yen, `per <unit>`; compound = both; min/max = `min|max|not less than|whichever is the less`; conditional = `value|if|subject to|see|entry price|quota`; else unparseable). EU and GB use the TARIC duty string and UK `measure_component` structures respectively.

| Type | EU attached | EU expanded | GB (sample, import) | US | CA | JP | CH | SG |
|---|---|---|---|---|---|---|---|---|
| Free / zero | (in ad valorem: `0.000 %`) | (same) | (same) | 123,330 | 165,509 | 175,385 | 235,722 | 583 |
| Ad valorem | 121,015 (70.5%) | 936,208 (76.1%) | 11,697 | 14,507 | 11,742 | 19,925 | 0 | 480 |
| Specific | 4,994 | 37,243 | 36 | 2,163 | 283 | 854 | 15,133 | 119 |
| Compound | 2,886 | 4,623 | 50 | 1,754 | 85 | 231 | 0 | 0 |
| Min / max | 656 | 524 | 2 | 24 | 291 | 1,059 | 0 | 0 |
| Conditional | 35,555 (20.7%) | 218,921 (17.8%) | 831 | 327 | 0 | 494 | in columns, not text | 0 |
| Agricultural components | 1,269 | 1,958 | — | — | — | — | — | — |
| Empty / unit only | 4,797 | 30,586 | 192 | — | — | — | — | — |
| Unparseable | 470 | 609 | 110 | 3,227 | 44 | 3,386 (2,724 are "(Free)") | 0 | 8 (wrap) |

All O. "Duties Import" in the EU also carries non-duty measures (controls, supplementary units), which is why some rows are empty. US unparseable is mostly "No change" (1,766, ch. 99 column 2), "The duty provided in the applicable subheading" (489) and "See 98xx" cross-references (~600).

### 2.4 Dataset size per jurisdiction

| Jur. | Raw per snapshot | Normalized JSON | Basis |
|---|---|---|---|
| EU | 115.5 MB monthly extract (77.6 MB of it is the expanded file); 29–59 MB per month before 2026-08 | attached measures 42.5 MB (gzip 1.6 MB); conditions 19.4 MB; footnote links 29.8 MB; exclusions 8.3 MB; expanded ~284 MB | O; expanded E |
| GB | none (no bulk file); API pull ~5.1 GB | ~720 MB expanded with conditions (1.15M × 627 B); ~235 MB as flat rows (× 204 B) | E |
| US | 12.6 MB JSON (692,618 B gzip) + 18.8 MB PDF | 21.0 MB | O |
| CA | 3.9 MB XLSX (+ 46–60 MB PDF) | 26.3 MB | O |
| JP | 40.2 MB HTML (828,692 B gzip) | 24.2 MB | O |
| CH | 29.7 MB XLSX | 62.8 MB (~60 MB of it describes zero rates) | O |
| SG | 79 KB PDF | ~106 KB | O |

## 3. Change rate (writes)

### 3.1 Per source

**EU.** Daily delta list: `https://ec.europa.eu/taxation_customs/dds2/taric/daily_publications.jsp?Lang=en` (downloads go through cookie redirects to `downloadcsv?...DDS2-TARIC.zip`; only the latest 30 are listed). 30 publications, Mon–Fri, 2026-10-23 to 2026-12-04 (O):

| Sheet | Total rows | Mean / publication | Median | Max |
|---|---|---|---|---|
| Measures | 47,033 (29,819 insert, 17,112 update, 102 delete) | 1,568 | 578 | 5,936 |
| Measure_Conditions | 89,379 | 2,979 | 883 | 19,231 |
| Measure_Footnotes | 7,839 | 261 | — | — |
| ZIP bytes | 5.37 MB | 179 KB | — | 1.07 MB |

This window is a year-end peak (preferences staged for 2027-01-01, anti-dumping changes).

Monthly extract diffs, Feb–Dec 2026 (11 months, O): 54,623 measures added, 21,463 removed, 23,594 changed. Most months are a few thousand rows. Nov → Dec: 18,394 added, 391 removed, 11,466 changed, most of the changes only adding an end date of 2026-12-31. Monthly diffs miss changes made and undone within a month and count expiry as removal.

**GB.** `/uk/api/updates/latest`: CDS daily extract applied 2026-12-05T05:20Z (O). No history endpoint. `/uk/api/changes/{date}` returns data only from 2026-09-09 (about 3 months retained, O):

- 3,326 commodity-level change events in that window: mean ~38 per day, median 0 (O).
- Spikes: 1,531 on 2026-09-29; 570 on 2026-10-01; 365 on 2026-11-26 (O).
- `as_of` diffs of measures in force: 103 codes now vs 2026-11-05: 5 added of 6,745 (0.07% per month). 30 codes now vs 2025-12-05: 148 added or removed of 1,810 (~8% per year) (O on the sample). Extrapolated: ~94k expanded measures changed per year (E, wide error: the year-ago pass stopped at 30 codes because of throttling).

**US.** `https://hts.usitc.gov/reststop/releaseList` (186 releases) and the Change Record PDF of each revision (`https://hts.usitc.gov/reststop/file?release=<name>&filename=Change%20Record`, 57 fetched for 2025–2026):

| Year | Revisions | Change-record rows | Median / revision | Max |
|---|---|---|---|---|
| 2018–2024 | 19, 21, 29, 17, 14, 12, 11 | not measured | — | — |
| 2025 | 33 | 1,119 | 10 | 348 (Basic edition) |
| 2026 (to 12-05) | 24 | 2,135 | 16 | 811 (Basic edition) |

A cell-level diff of two consecutive revisions was **not measured**: `exportList` ignores `release=` (the Rev22 request returned the Rev23 file, same sha256), and archived releases offer PDF only (`file?...&filename=JSON|CSV` returns 503). Change Records exclude "staged rates", so the 1 January FTA staging is not counted. A change-record row is one item or note, not one cell. Estimated: 10^3–10^4 cells per year, plus an unmeasured January staging step.

**CA.** Edition menus `https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/{2024,2025,2026,2027}/menu-eng.html` (O): 2024: 2 editions; 2025: 1; 2026: 4 (01-01, 08-06, 09-01, 12-01); T2027 (effective 2027-01-01) already published.

- T2026-3 → T2027 (`https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/2027/01-99/01-99-2027-eng.xlsx`): 1,349 of 177,954 cells changed (0.76%) across 1,221 items; IDT 1,132, CPTPT 107, CPUKT 107. 4 rows added, 7 removed (O).
- T2026-3 appears to have added the Indonesia (IDT) column: 6,714 items carry `EFF_DATE_RATE` 2026-12-01, equal to the IDT cell count (E).
- T2026-2 vs T2026-3 not measured: T2026-2 ships only as an MS Access `.accdb` (`.../2026/01-99/01-99-2026-2-eng.zip`), and no reader was available.

**JP.** Edition index `https://www.customs.go.jp/english/tariff/index.htm`: 57 editions since 2007-04. Per year: 2019 3, 2020 4, 2021 4, 2022 5, 2023 3, 2024 3, 2025 2, 2026 7 (O). Diff of chapters 03, 07, 22, 39, 85, 87 (26,006 cells, O):

| Diff | Changed | Added |
|---|---|---|
| 2026-01-01 → 2026-04-01 | 2,145 (8.2%) | 0 |
| 2026-04-01 → 2026-10-31 (3 editions) | 2 | 47 |
| 2026-10-31 → 2026-12-03 | 0 | 0 (bytes differ only) |

Extrapolated: ~16.6k cells in the April edition, ~400 in the rest, ~17k per year (E; 6-chapter sample, bias unknown).

**CH.** BAZG publishes only the current files; no edition archive, so no diff (not measured). From the `validFrom` column (O): rows still current with validFrom in 2024 / 2025 / 2026: 45,663 / 18,188 / 15,618. 2026 by month: Feb 6,254; May 2,807; Oct 6,278; Nov 173; Dec 57; others < 50. File Last-Modified: ch. 01–30 2026-11-26, the other three 2026-09-28. Estimated: ≥15k–18k rows per year (lower bound: superseded rows are dropped from the file).

**SG.** Amending orders cited on `https://sso.agc.gov.sg/SL/CA1960-OR4` (O): 2017 4, 2018 5, 2019 8, 2020 2, 2021 2, 2022 3, 2023 1, 2025 2, 2026 3. Estimated 10–100 cells per order (one product family each). The circulars index returned 404 (not measured).

### 3.2 Records changed per day, month, year

| Jur. | Per year | Per month | Per working day | Shape | Basis |
|---|---|---|---|---|---|
| EU measures | 109k–390k | 9k–33k | 440–1,560 | daily, peaks before 1 Jan | E: low = 11-month diff annualized; high = 30-delta mean × 250 |
| EU conditions | ~745k | ~62k | ~3,000 | daily | E: 30-delta mean × 250 |
| GB (expanded) | ~94k | ~8k | ~380 | daily, spiky | E, wide error |
| US | 10^3–10^4 cells + January staging | — | — | 24–33 revisions | E |
| CA | ~1.3k–8k cells | — | — | 1–4 editions | E |
| JP | ~17k cells | — | — | April step + small | E |
| CH | ≥15k–18k rows | — | — | 3 bursts of ~6k | E |
| SG | 10–800 cells | — | — | 1–8 orders | E |
| **All** | **~0.25M–0.53M measures/cells (+0.75M EU conditions)** | | **~1k–3.5k records** | | E |

### 3.3 Bitemporal growth if every version is kept

Row-level history (a changed record adds one row; the old row gets a `knownTo`):

| Jur. | 1 year | 5 years | Basis |
|---|---|---|---|
| EU attached measures | 0.28–0.56M rows (62–123 MB) | 0.7–2.1M rows (160–470 MB) | E from §3.2 |
| EU expanded (× 7.2) | 2–4M rows | 5–15M rows (1–3 GB) | E |
| EU conditions | +0.75M rows (~0.15 GB) | +3.7M rows (~0.7 GB) | E at ~200 B per row |
| GB expanded | 1.15M + 94k (~0.78 GB) | 1.6M (~1 GB) | E |
| US, CA, JP, CH, SG | +1–6% per year | +5–30% | E from §3.2 |

Whole-record history (each change rewrites the code's whole per-code record, §2.2): an EU code record is ~46 KB. If the median delta (578 attached measures × 7.2 fan-out) touches ~4,000 codes, 250 publications a year write ~1M code versions, ~46 GB a year (E, upper bound: it assumes no two measures in a delta share a code). That is roughly 100–400 times the row-level growth above.

## 4. Evidence volume

### 4.1 Reference sizes from the repo (O)

| Item | Count | Size |
|---|---|---|
| Capture PNGs in `apps/web/public/evidence` | 71 | 2,950,106 B total; min 9,088; median 33,010; mean 41,551; p90 70,478; max 180,208 |
| Gzipped source snapshots in `rules/evidence/snapshots` | 19 | ~540 KB total; 1.9–209 KB each |
| Claims in `rules/evidence/claims/AT.json` | 38 | median 870 B, max 12,301 B |
| Evidence items (quote + pinpoint) in AT.json | 91 | median 333 B each |

### 4.2 Raw archive per snapshot and per year

| Jur. | Per snapshot | Per year | Basis |
|---|---|---|---|
| EU | 115.5 MB monthly; 179 KB mean daily ZIP; 14.2 MB CN PDF | 0.4–1.4 GB monthly + ~45 MB daily + 14 MB CN | O sizes, E per year |
| GB | ~5.1 GB if archived as a full per-code API pull; per-change pulls via `/changes` are much smaller | 61 GB if pulled monthly; not measured for change-only pulls | E |
| US | 12.6 MB JSON + 18.8 MB PDF + ~0.1 MB change record | 0.75–1.0 GB (24–33 revisions) | O sizes, E per year |
| CA | 3.9 MB XLSX + 46–60 MB PDF | 50–240 MB | O / E |
| JP | 40.2 MB HTML (0.83 MB gzip) | 281 MB raw, ~5.8 MB gzip (7 editions) | O / E |
| CH | 29.7 MB XLSX | ~0.36 GB monthly; less if archived only when Last-Modified changes | E |
| SG | 79 KB PDF + ~340 KB SSO HTML | < 1 MB | E |
| **All** | | **~2–4 GB a year without GB; +up to ~61 GB with monthly full GB pulls** | E |

### 4.3 Evidence items and captures

AGENTS.md requires a highlighted capture for every served value. The count depends on whether one capture of a source row may back every cell in that row (a row quote containing all the rates, which AGENTS.md allows when "its quote contains every one of them").

| Jur. | Items, one per cell / measure | Items, one per source row | Basis |
|---|---|---|---|
| EU | 171,642 attached (1.23M if captured per expanded code) | 171,642 (each TARIC measure is its own row) | O |
| GB | ~160k attached / ~1.15M expanded | same | E |
| US | 145,343 | ~26,800 (19,949 HTS10 + 3,747 HTS8 + 3,112 ch. 99) | O |
| CA | 177,954 | 7,372 | O |
| JP | 201,334 | 11,072 | O |
| CH | 250,855 | 250,855 (one row per cell) | O |
| SG | 1,194 | 597 | O |
| **Total** | **~1.11M** (attached level) | **~0.63M** | E |

Capture storage at the observed mean of 41.5 KB per PNG (E):

| | Items | Captures per full snapshot | Per year (recapture changed values only, §3.2) |
|---|---|---|---|
| Per cell | ~1.11M | ~46 GB | ~0.25–0.53M captures, ~10–22 GB |
| Per row | ~0.63M | ~26 GB | lower; not modelled |

Not measured: whether captures can be shared between cells that cite the same source row and the same value. 85–94% of non-EU/GB cells are free, which would cut the count if they could.

## 5. Access patterns

### 5.1 Reads the product needs

Latency targets are from DESIGN.md (API table and "Zero-DB hot path"). Cardinality uses §1.

| # | Read | Key | Records per call | Frequency | Latency need |
|---|---|---|---|---|---|
| R1 | `POST /v1/customs/quote`, per line | (jurisdiction, national code or HS6, origin, effectiveAt, knownAt) | 1 code + ancestors (≤5 nodes), its measures (EU/GB ~70, others 2–33, §2.2), geo-group membership for the origin, legal act + evidence per applied measure (~2–5), FX (1), country VAT rule (1) | every quote; 1–5 lines anonymous, ≤200 internal (`apps/api/src/middleware/caller.ts`) | hot path, single-digit ms (DESIGN.md: "Zero-DB hot path", "Zero outbound fetch()") |
| R2 | Quote with only HS6 | (jurisdiction, HS6) → all declarable descendants | EU: CN8 9,776 / declarable 16,803 over 5,616 HS6, ~3 codes per HS6 on average (E), each with its measures | when the caller lacks a national code | same as R1 |
| R3 | `POST /v1/customs/requirements` | (destination, HS6/national code, origin) | country rule + measures of control types (conditions, certificates) for the code | before checkout and label | `<5 ms` (DESIGN.md) |
| R4 | Planned `/v1/customs/inputs` | (jurisdiction, national code, origin) | the distinct units and condition kinds over the code's measures (`netMassKg`, `grossMassKg`, ABV, documents…; design doc §2.3 table) | per product, cacheable | low; cacheable per code |
| R5 | `GET /v1/customs/tariffs/:jur/:hs` | (jurisdiction, code) | one per-code record | per call | CDN-cached, `<5 ms` |
| R6 | Static tariff pages `/customs/tariffs/:jur/:hs6` | (jurisdiction, code) | one per-code record per page | build time | none at request (static) |
| R7 | Static listing: "all Swiss rates", a chapter, a jurisdiction | (jurisdiction [, chapter]) → all codes | CH 250,855 rows (7,511 codes); EU 171,642 attached; a chapter averages ~1/97 of that | build time, or on demand | build: throughput only; on demand: a page of results |
| R8 | Filter a listing (origin, rate type, non-zero) | (jurisdiction, geo / type / value) | scans a jurisdiction | rare | interactive (~100 ms) if on demand |
| R9 | Country pages `/customs/countries/:iso2` | iso2 | overlays (VAT, de minimis) + claims; small | build time | static |
| R10 | `llms.txt` | none | one summary per jurisdiction | build time | static |
| R11 | Search by description | text | EU 25,959 nodes; GB ~26k; US 35,805 rows; JP 15,439; CA 23,023; CH 10,203 → ~140k descriptions | interactive | ~100 ms |
| R12 | History and "as known at" replays | (code, effectiveAt, knownAt) | same as R1, filtered on validity and `knownFrom/knownTo` | support, audits, `trace[]` reproduction | seconds acceptable |
| R13 | Admin diffs between ingests | (source, sourceVersion A, B) | EU 578 median, 5,936 max measures per delta; editions elsewhere ≤17k cells | per ingest | minutes acceptable |
| R14 | Evidence lookup for a served value | (measure id, field) → locator, quote, capture | 1–5 per applied measure | with R1 `trace[]` and pages | hot path for R1; static for pages |
| R15 | Coverage / freshness | per source | 7 rows | per call | CDN-cached |

### 5.2 Writes

| # | Write | Records | Frequency |
|---|---|---|---|
| W1 | EU daily delta apply | median 578 measures + 883 conditions; max 5,936 + 19,231 (attached). × 7.2 if stored per code | ~250 per year |
| W2 | GB daily update | mean ~380 expanded measures, spikes of 1,531 commodities | daily |
| W3 | US / CA / JP / CH / SG edition | 10–17k cells per edition, usually < 1k | 1–33 per year |
| W4 | Evidence batch (captures) | one per changed value | after each W1–W3 |
| W5 | Full reload (new source, parser change, HS 2028) | whole jurisdiction: up to 1.23M expanded rows | rare |

### 5.3 Quote reads at three scenarios

Assumptions (E): 2.5 lines per quote (anonymous maximum is 5); destination mix weighted to EU and GB; ~60 records read per line (EU/GB ~70 measures + ~5 tree nodes + ~3 geo + ~4 evidence; US ~15; others 5–40), so ~150 records per quote. With a per-code blob store, one line is one key read (plus FX and country rule, often cached in the isolate). Writes: ~2,000 records per day (§3.2 middle).

| Scenario | Quotes / day | Line lookups / day | Records read / day | Per-code key reads / month | Records read / month | Read:write (records) |
|---|---|---|---|---|---|---|
| A | 1,000 | 2,500 | 150k | 75k | 4.5M | ~75 : 1 |
| B | 100,000 | 250k | 15M | 7.5M | 450M | ~7,500 : 1 |
| C | 10,000,000 | 25M | 1.5B | 750M | 45B | ~750,000 : 1 |

Peak rate at C: 10M / 86,400 = ~116 quotes/s average; ~580/s at a 5× peak (E).

Code popularity is not known (pre-launch, no consumers). If it is skewed, an edge cache absorbs most per-code reads; if uniform over ~79k codes, every code is read ~300 times a day at C and ~0.03 times a day at A, so at A almost every KV read would be a cold read.

## 6. Platform limits (Cloudflare)

All pages fetched 2026-12-05 as `index.md`. Copies are in the scratchpad (`workload/cf/`).

| Page | URL | dateModified |
|---|---|---|
| KV limits | https://developers.cloudflare.com/kv/platform/limits/ | 2026-10-30 |
| KV pricing | https://developers.cloudflare.com/kv/platform/pricing/ | 2026-11-24 |
| How KV works | https://developers.cloudflare.com/kv/concepts/how-kv-works/ | 2026-04-21 |
| KV list keys | https://developers.cloudflare.com/kv/api/list-keys/ | 2026-12-01 |
| KV read | https://developers.cloudflare.com/kv/api/read-key-value-pairs/ | — |
| D1 limits | https://developers.cloudflare.com/d1/platform/limits/ | 2026-11-30 |
| D1 pricing | https://developers.cloudflare.com/d1/platform/pricing/ | 2026-10-30 |
| D1 read replication | https://developers.cloudflare.com/d1/best-practices/read-replication/ | 2026-08-10 |
| D1 SQL statements | https://developers.cloudflare.com/d1/sql-api/sql-statements/ | — |
| R2 limits | https://developers.cloudflare.com/r2/platform/limits/ | 2026-12-01 |
| R2 pricing | https://developers.cloudflare.com/r2/pricing/ | 2026-10-30 |
| Workers limits | https://developers.cloudflare.com/workers/platform/limits/ | 2026-11-25 |
| Workers pricing | https://developers.cloudflare.com/workers/platform/pricing/ | 2026-12-03 |
| Static assets billing and limits | https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/ | 2026-11-12 |

### 6.1 Facts

**KV**

- Value 25 MiB; key 512 B; metadata 1,024 B; keys per namespace unlimited.
- Writes to the same key: 1 per second. Writes to different keys: unlimited (Paid).
- Eventually consistent: "changes may take up to 60 seconds or more to be visible in other global network locations". Reads are cached at the edge; cold reads go to central stores and are slower.
- `list()`: up to 1,000 keys per call with a cursor; optional prefix; returns names and metadata, not values.
- Bulk `get`: up to 100 keys in one call, which counts as one of the 1,000 operations allowed per invocation. Billing is per key read.
- Paid pricing: 10M reads/month included, then $0.50 per million; 1M writes, deletes and lists/month included, then $5.00 per million; 1 GB stored included, then $0.50 per GB-month.

**D1**

- Database size 10 GB (Paid), 500 MB (Free); 1 TB per account.
- Row or BLOB 2 MB; SQL statement 100 KB; 100 bound parameters; query result 50 MB; query duration 30 s.
- "Each individual D1 database is inherently single-threaded, and processes queries one at a time." At 1 ms per query, at most 1,000 queries/s. An indexed point `SELECT` "will take less than a millisecond for SQL duration".
- Paid pricing: 25 billion rows read/month included, then $0.001 per million; 50 million rows written included, then $1.00 per million; 5 GB included, then $0.75 per GB-month. Rows read counts rows scanned, not rows returned. An index adds one written row per write.
- Read replication through the Sessions API: replicas in every supported region, asynchronous, sequential consistency within a session, no extra charge.
- FTS5 is supported.
- Large updates "must be run in batches" (~1,000 rows at a time).

**R2**

- Object 5 TiB (5 GiB single-part upload); key 1,024 B; unlimited objects; 1 write per second to the same key.
- Standard: $0.015 per GB-month; Class A $4.50 per million; Class B $0.36 per million; egress free.

**Workers and static assets**

- Worker size 64 MiB uncompressed (no compressed limit); memory 128 MB; startup 1 s; 1,000 KV/D1/R2 operations per invocation (Paid).
- Static assets: 100,000 files per Worker version (Paid; 20,000 Free); 25 MiB per file; requests to assets are free and unlimited; no storage charge.
- Workers Paid: 10M requests/month included, then $0.30 per million.

### 6.2 Fit against the measured workload

Facts only: which pattern each option serves well or badly at the measured sizes.

| Pattern / quantity | Bundled JSON (today) | KV | D1 | R2 | Static assets (build time) |
|---|---|---|---|---|---|
| Size of current data, source level (~0.3 GB) or expanded (~1.2 GB) | Does not fit: EU attached measures alone are 42.5 MB plus 57.5 MB of related rows; Worker limit 64 MiB and memory 128 MB | Fits; ~79k per-code values of ≤46 KB median | Fits within 10 GB per database, with 5-year history (§3.3) | Fits | n/a |
| R1 quote per line | Fastest, but cannot hold the data | 1 key read per code; edge-cached when hot, slower when cold | ~60–150 rows read per line at the indexed point-query rate; single primary unless replicas are used | 1 Class B op per object; not cached at the edge by itself | n/a (API is dynamic) |
| R1 at scenario C (750M per-code reads/month) | — | ~$370/month in key reads (E: (750M − 10M) × $0.50/M) | 45B rows read/month: ~$20/month (E: (45B − 25B) × $0.001/M); throughput bound by single-threaded DB, ~580 quotes/s peak (E) | ~$270/month Class B (E: 750M × $0.36/M) | — |
| R7 listing "all Swiss rates" | — | Needs `list()` in pages of 1,000 keys plus one read per value, or a separate pre-built listing value | One query; 250,855 rows read for CH | One object per listing | Fits if split: CH normalized 62.8 MB exceeds 25 MiB per file, so per chapter (~97 files) or per page |
| R8 filter / R11 search | Must be pre-computed | Must be pre-computed | Indexes and FTS5 | Must be pre-computed | Must be pre-computed (client-side index) |
| R12 "as known at" replay | — | One value per version, or a version list per key; whole-record versioning costs ~46 GB/year for EU (§3.3) | Row-level validity and `knownFrom/knownTo` columns; history 0.2–3 GB over 5 years (§3.3) | Immutable snapshot objects per ingest | Only the versions built |
| W1 EU daily write | — | ~4,000 per-code values per delta (E upper bound), 1M/year, within the 1M writes/month included; 1 write/s per key is no constraint at daily cadence; changes visible within ~60 s | 1.5k–25k rows per delta + index rows; ~1.1M+/year, well within 50M/month included; must batch big reloads | New snapshot objects | Requires a site rebuild and deploy |
| Consistency during an ingest | — | Eventually consistent per key: a quote can read some codes from the new delta and some from the old for up to ~60 s | Transactional on the primary; replicas lag asynchronously | Per object | Atomic per deploy |
| Raw archive (2–4 GB/year, §4.2) and captures (~26–46 GB, §4.3) | — | Possible (25 MiB values) but stored data costs $0.50/GB-month | Not suited: 10 GB per database, 2 MB per row | Suited: $0.015/GB-month, ~$0.70/month for 46 GB | Not suited: 1.1M capture files exceeds 100,000 files per version |
| Per-code static pages (R6) | — | — | — | — | ~79k codes across 7 jurisdictions fits under 100,000 files per version (Paid) but not 20,000 (Free); little room left for captures or other pages |

Workers request cost at scenario C: 300M requests/month, ~$87/month (E: (300M − 10M) × $0.30/M), independent of the store.

## 7. Surprises

- The TARIC monthly extract is public and needs no login, through `spaces/{id}/children?guest=true` listings and `sd/a/{id}/{file}` downloads. The design doc marked it UNVERIFIED.
- Since 2026-08, DG TAXUD publishes a 77.6 MB file of measures already expanded to every declarable code (1,230,672 rows). That is the per-code fan-out a key-per-code layout would store.
- 14% of EU attached measures (24,427) start in the future, so the current extract already holds future validity periods.
- The UK `/changes` history goes back only to 2026-09-09, and anonymous calls are throttled at ~4 req/s. GB has no bulk file, so a full GB snapshot costs ~16.8k API calls.
- The US `exportList` ignores `release=`, and archived HTS revisions are PDF only. A JSON history must come from our own archive from now on.
- CA already published T2027, and T2026-3 seems to have added a whole Indonesia column (~6.7k cells) in one edition.
- In CH, 94% of duty rows are zero; 60 MB of the 63 MB normalized size describes zero rates.
- EU conditions change faster than measures: ~3,000 condition rows per delta against ~1,600 measure rows.

## 8. Not measured

| Item | Reason |
|---|---|
| GB attached measure count, legal acts, footnotes in total | No bulk file; the 199-code sample gives expanded counts only |
| US cell-level diff between two revisions | `exportList` ignores `release=`; archives are PDF only |
| US January staging of FTA rates | Excluded from Change Records |
| CA T2026-2 vs T2026-3 | T2026-2 is published only as MS Access |
| CH previous editions | BAZG publishes only current files |
| JP full-schedule change rate | Diffed 6 of 96 chapters |
| SG circulars | Index returned 404 |
| Code popularity for quotes | Pre-launch; no traffic |
| KV and D1 read latency in ms | Cloudflare docs give no figure beyond "less than a millisecond" SQL duration for indexed D1 reads; not benchmarked here |

## Appendix. Probe scripts and data

Not committed. Under `/private/tmp/claude-501/s/771096144576/scratchpad/workload/`:

- `scripts/`: `dutyclass.py` (classifier), `xlsx.py`, `us_count.py`, `us_cr_count.py`, `ca_count.py`, `ch_count.py`, `jp_count.py`, `jp_diff.py`, and the EU/GB counting and sampling scripts.
- `eu/`: `daily/` (30 delta ZIPs), `circ/monthly/2026-01..12.xlsx`, `circ/dec`, `circ/nov`, `sample_xi/`, stats JSON.
- `gb/`: `sample_uk/`, `asof_*/`, `changes_by_day.json`, `sample_uk_stats.json`, `ref_*.json`.
- `us/`, `ca/`, `jp/`, `ch/`, `sg/`: `dl/` downloads and `findings.md`.
- `cf/`: Cloudflare docs pages as fetched.
