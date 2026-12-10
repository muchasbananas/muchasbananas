# Tariff and import-tax source inventory

Initial inventory for muchasbananas/muchasbananas#55. Source identification covers an initial shortlist of 30 globally relevant markets. The only markets eligible for automated processing in the BananaOptics prescription eyewear MVP are US, GB, DE, FR, IT, and AT, including their shared EU sources. The intervals below are proposals. This inventory does not configure jobs.

## Markets with multiple tax jurisdictions

Track the shipment destination, the authority that sets the rule, the type of charge, and when it is collected. A market can link to several authorities. Record separate baseline and announcement sources for each applicable tax regime. Use a single source record when multiple jurisdictions share the same authority or publication.

| US tax layer | Baseline sources to identify | Change sources to identify | MVP treatment |
| --- | --- | --- | --- |
| Federal customs duty and import fees | USITC HTS, CBP rules, and applicable provisions of 19 CFR | Federal Register notices from the competent agencies | Track charges assessed on entry. Record federal VAT as inapplicable. |
| State sales and use tax | State revenue department, current statutes and regulations, official rate and jurisdiction tables, and taxability guidance for prescription eyewear | State legislative updates, revenue department bulletins, and official rate-change feeds | Source identification only. Record taxability, collection triggers, sourcing and effective dates separately for each state. A state without a general sales tax can still require a local coverage check. |
| Local sales and use tax | State-administered lookup or rate files where they cover the locality. For locally administered taxes, identify the competent local authority and its official rate and taxability sources. | State rate-change feed for covered localities, or local ordinances and notices for separately administered taxes | Source identification only. Capture jurisdiction boundaries and exclusions from state coverage. Verify destination lookup against the applicable sourcing rule before any quote integration. |

For the US, retain one market row set for the import workflow and link it to a separate subnational sales-tax inventory. Start that inventory by identifying state authorities and marking local coverage as centralized, separately administered, inapplicable, or unverified, with a source for each decision. Index local authorities by exception where a state feed is incomplete. A national directory or a multistate rate service can help find sources. Confirm applicability with the authority responsible for the charge.

Apply the same model to shared customs territories, regional taxes, and special territories in other markets. Keep border charges and checkout taxes distinct in both the registry and future quotes so the engine can show who collects each charge and when.

## Wave two: Canada

Canada is on the source-discovery shortlist and is in wave two for processing. Keep customs duties, taxes collected on import, and taxes collected at checkout as distinct coverage items.

| Tax layer | Baseline sources to identify | Change sources to identify |
| --- | --- | --- |
| Federal customs duties and import collection | CBSA [Customs Tariff](https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/menu-eng.html) and [courier import guidance](https://www.cbsa-asfc.gc.ca/import/courier/menu-eng.html). Check the relevant customs rules for the shipping channel. | CBSA [Customs Notices](https://www.cbsa-asfc.gc.ca/publications/cn-ad/menu-eng.html) and the [Canada Gazette](https://www.gazette.gc.ca/). |
| Federal GST and participating provinces' HST | The federal [Excise Tax Act](https://laws-lois.justice.gc.ca/eng/acts/E-15/) and CRA [GST/HST rates and place-of-supply guidance](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-which-rate.html). Record whether collection is at import or on sale for the transaction in scope. | Canada Gazette for legislative changes and CRA notices for administration and guidance. Verify the exact CRA notice channel. |
| Separate provincial sales taxes | Provincial legislation and revenue authorities for BC, Manitoba, Saskatchewan, and Québec, including [Revenu Québec](https://www.revenuquebec.ca/en/businesses/consumption-taxes/gsthst-and-qst/) for QST. Verify the taxability of prescription eyewear and the collection rules per province. | Provincial gazettes, legislation updates, and revenue authority notices. Confirm exact endpoints for each authority. |

Use the delivery province or territory to identify the regime, then apply the relevant place-of-supply and collection rules. A province's GST/HST or provincial sales tax regime alone does not establish what a carrier collects at the border. The CRA rates page, CBSA courier guidance, and Revenu Québec page returned HTTP 200 on 2026-12-07. Province-level applicability, precise notice coverage, and processing intervals remain wave-two verification work.

## Initial monitoring cadence

Start source checks with the US, UK, and Germany. For Germany, check the shared EU sources once and track German VAT sources separately. Begin with supervised dry runs after verifying the source and its coverage.

| Market | Daily change check | Weekly reconciliation of tracked tariff lines | Import-tax reconciliation |
| --- | --- | --- | --- |
| US | Federal Register customs and trade notices | USITC HTS eyewear lines and relevant Chapter 99 measures | Monthly for applicable federal customs charges |
| UK | Trade Tariff update marker and HMRC notices | UK Trade Tariff eyewear lines and linked measures | Monthly for VAT legislation and applicable HMRC guidance |
| Germany | EU Official Journal for shared customs and VAT changes, and Bundesgesetzblatt for German VAT changes | EU TARIC eyewear lines and measures | Weekly for German UStG. Review the shared EU VAT Directive monthly. |

- **Daily** means every calendar day. Use a manual official gazette check while a feed remains unverified.
- **Weekly** means every Monday. **Monthly** means the first business day of the month in the market's local calendar.
- **After a relevant notice**, reconcile the affected entries as soon as the notice is reviewed. Record the publication date, the legal effective date, and the date the engine should start applying the change.
- Review the cadence after four weeks of dry runs. Use observed publication frequency, missed changes, and noisy alerts to adjust the intervals before scheduling jobs.

This table records the initial plan. The source rows below contain the exact endpoints and verification gaps.

### Why these intervals

The cadence follows the time a stale rule can affect a shipment quote. For a change that only a periodic check can detect, a successful daily, weekly, or 30-day check limits discovery delay to roughly 1, 7, or 30 days respectively. Average delays of 0.5, 3.5, or 15 days assume changes arrive uniformly between checks. These figures exclude publication lag, failed fetches, review time, and implementation time. For changes announced in advance, the relevant measure is the time remaining before the legal effective date.

| Interval | Reason | When to change it |
| --- | --- | --- |
| **Daily notice polling** | The Federal Register and UK tariff update endpoints can publish or advance between Monday reconciliations. EU and German gazettes also carry new measures and amendments. A daily pass aims to surface a new notice within one day of publication so review can start before it takes effect. It also keeps ingestion lightweight because many notices will never affect the tracked products. | Increase frequency only if observed effective dates or quote exposure require faster action. Use manual review where the automated feed is unverified. |
| **Weekly tariff reconciliation** | A notice may omit the affected commodity lines, fail to match our filters, or be unavailable. Comparing the actual tracked lines is an independent check against that failure. A Monday pass gives the pilot a roughly seven-day upper bound on discovery of a catalogue-only change, assuming successful checks. A monthly pass would leave roughly four weeks of possible misquotes. Monday provides weekday review time. The seven-day window is a provisional pilot choice. | Replay a known change with its notice suppressed and confirm the comparison catches it. Widen the interval only if notice coverage is reliable and the observed or replayed quote exposure is acceptable. Shorten it or flag exposed quotes when corrections arrive too late. |
| **Monthly tax and fee reconciliation, weekly for German VAT during the pilot** | Daily legal notices and notice-triggered reviews provide the first signal for enacted tax changes. Monthly comparison of the law and guidance checks for stale references, consolidation drift, and missed amendments. Keep German VAT weekly initially as a separate check while the national gazette-to-UStG monitoring path is being verified. | Move German VAT to monthly when the notice path has been tested on historical amendments. Increase the cadence for other tax sources if a missed change would leave unacceptable quote exposure. |

For each replay or live change, record when the source published it, when monitoring detected it, when the rule took effect, and when the engine was ready. Estimate exposure using the number of potentially affected quotes and the per-quote error during the interval. An uneventful four-week pilot supplies cost and reliability data. Use historical replays to assess coverage even when no live changes occur.

### First supervised dry run

On 7 December 2026, ran the existing USITC and UK Trade Tariff ingesters with `--dry-run --source=usitc,uk-gt --hs=900140,900150,900311,900410`. No rule files changed.

- Both ingesters ran and reported live differences against evidence-backed entries. Preserve those entries until the differences have been reviewed against official evidence.
- The UK ingester generated code `9001400000`, which returned HTTP 404. A direct request for `9001402000` returned the declarable glass spectacle-lens entry. Reconcile the applicable national-code children before relying on an HS6-level result.
- Both hypothetical diffs proposed removing existing HS6 entries outside the requested subset. Make scoped reconciliation preserve unrequested entries and distinguish omitted inputs, failed fetches, and confirmed deletions before allowing writes.
- The German UStG § 12 endpoint returned legislative content. For EU customs checks, use the official TARIC query and CELLAR notices while the bulk distribution remains unverified.
- The existing duty and UK VAT quote regression suites passed all 50 tests, including the EU low-value duty transition and the start of the GB low-value VAT treatment. These tests exercise rules already in the engine. The source-to-quote monitoring replay still needs to be wired end to end.

Treat warning-level missing tracked inputs as partial coverage even if the ingest command reports success. Review the code and scope findings before any scheduled pilot run.

## Initial ingestion cost estimate

Use one standard two-core Linux GitHub Actions runner for each combined check across the US, UK, and Germany, with shared EU requests made once. The [GitHub Actions runner price](https://docs.github.com/en/billing/reference/actions-runner-pricing) checked on 2026-12-07 was USD 0.006 per standard Linux x64 minute. Included plan minutes may cover the usage. The remaining allowance for this organization has not been checked.

| Work | Assumed runs and billed minutes | Monthly runner cost before allowance |
| --- | --- | --- |
| Daily notice and version-marker polling | 30 runs × 1–3 minutes | USD 0.18–0.54 |
| Monday reconciliation of tracked eyewear lines and their linked measures | 4–5 runs × 2–5 minutes | USD 0.05–0.15 |
| Monthly reconciliation of the selected tax and fee sources | 1 run × 2–5 minutes | USD 0.01–0.03 |
| **Scheduled checks combined** | **40–120 billed minutes** | **USD 0.24–0.72** |

These are planning assumptions and include runner startup and checkout in each runtime range. Retries, notice-triggered rechecks, storage, source fees, and reviewer time are outside the runner estimate. Start with public endpoints and deterministic comparisons. For comparison, 15–30 minutes of review per week at an illustrative USD 50 per hour would cost USD 50–100 over four weeks. Track actual review time separately. The estimate budgets no model calls in the scheduled checks. If we later add model-assisted triage, estimate its usage from changed documents and billed tokens.

Keep Monday checks for the small set of eyewear entries the engine uses. Prefer version markers and conditional requests where supported. Re-check affected entries after a relevant notice. Assess a full catalogue download separately once a verified bulk endpoint, dataset size, and concrete use case are known.

During the four-week trial, record billed runner minutes, request count, response bytes, retry counts, and reviewer minutes per run. Compare the Monday findings with the daily feeds. If weekly checks are costly and the daily feeds reliably surface relevant changes, try monthly baseline reconciliation with notice-triggered checks.

## MVP sources

Endpoint checks on 2026-12-07 used HTTPS GETs from the migration workspace. A successful response confirms reachability. The payload checks below establish what selected endpoints returned. Catalogue completeness, exact legal applicability, and ingestion still require verification before activation.

| Jurisdiction | Role | Authority and endpoint | Format / language | Proposed cadence and rationale | Access and follow-up |
| --- | --- | --- | --- | --- | --- |
| EU → DE, FR, IT, AT | Tariff baseline | European Commission [TARIC](https://taxation-customs.ec.europa.eu/online-services/online-services-and-databases-customs/eu-customs-tariff-taric_en) | HTML / multilingual | Weekly reconciliation of the tracked eyewear lines, plus affected entries after a notice | Landing page reachable. Confirm the official bulk or query endpoint, measure validity dates, and coverage of headings 9001, 9003, and 9004. UK XI is a cross-check. |
| EU → DE, FR, IT, AT | Tariff and VAT announcements | Publications Office [Official Journal](https://eur-lex.europa.eu/oj/direct-access.html) | HTML / multilingual | Daily because publications can add or amend measures between reconciliations | The direct view returned HTTP 202 without content. The CELLAR query below returned dated publications. Review official text as needed to confirm operative dates. |
| EU → DE, FR, IT, AT | Shared VAT law | Publications Office [VAT Directive](https://eur-lex.europa.eu/eli/dir/2006/112/oj) | HTML / multilingual | Monthly full review plus relevant OJ notices | HTTP 202 on automated access. Find the consolidated version and reconcile it against member-state law, including the import/reduced-rate scope. |
| US | Tariff baseline | USITC [HTS](https://hts.usitc.gov/) | HTML and official export / English | Weekly plus targeted review after new HTS revisions or notices | Landing page reachable. Verify the export separately for eyewear and Chapter 99. Track revision number, issue date, and dates on individual measures. |
| US | Tariff and import-charge announcements | Office of the Federal Register [agency directory API](https://www.federalregister.gov/api/v1/agencies.json), [CBP](https://www.federalregister.gov/agencies/u-s-customs-and-border-protection), [USTR](https://www.federalregister.gov/agencies/trade-representative-office-of-united-states), [USITC](https://www.federalregister.gov/agencies/international-trade-commission) | JSON and HTML / English | Daily to catch duty changes, customs notices, and proposed actions | Directory and agency pages reachable. Validate the documents query and date and agency filters, including Commerce and presidential actions when relevant. Record proposal status, publication date, and operative dates from the document. |
| US | Import-charge baseline | OFR/GPO [19 CFR Part 24](https://www.ecfr.gov/current/title-19/chapter-I/part-24) | HTML / English | Monthly plus affected sections after notices | Reachable. Scope applicable customs fees to the shipment and entry method. Federal VAT is inapplicable. State sales tax is a separate coverage decision. |
| GB | Tariff baseline | UK Government [Trade Tariff commodity endpoint](https://www.trade-tariff.service.gov.uk/uk/api/commodities/9001402000) | JSON candidate / English | Weekly full reconciliation plus affected entries after an update | Sample endpoint reachable. Compare with the existing v2 importer, validate the full eyewear set and measure validity dates, and record any rate limits. |
| GB | Tariff announcements | UK Government [latest tariff update](https://www.trade-tariff.service.gov.uk/uk/api/updates/latest) and HMRC [CDS tariff collection](https://www.gov.uk/government/collections/uk-trade-tariff-volume-3-for-cds--2) | JSON and HTML / English | Daily to catch revisions and customs guidance | Both reachable. Check whether the update marker includes enough detail to find affected entries. Add enacted measures from official UK legislation where needed. |
| GB | VAT baseline | UK legislation [VAT Act 1994](https://www.legislation.gov.uk/ukpga/1994/23/contents), HMRC [VAT on direct overseas sales](https://www.gov.uk/guidance/vat-and-overseas-goods-sold-directly-to-customers-in-the-uk) | HTML / English | Monthly full review plus targeted checks after fiscal or legislative changes | Both reachable. Check commencement, amendments and geographic scope. Northern Ireland needs a separate coverage review before activation. |
| GB | VAT announcements | HMRC [Revenue and Customs Briefs](https://www.gov.uk/government/collections/revenue-and-customs-briefs) | HTML / English | Daily to catch HMRC updates between reconciliations | Reachable. Verify the legislation and fiscal-announcement sources needed to catch changes before guidance publishes. |
| DE | VAT baseline and announcements | BMJ/BfJ [UStG](https://www.gesetze-im-internet.de/ustg_1980/) and federal [Bundesgesetzblatt](https://www.recht.bund.de/) | HTML and official publications / German | Weekly baseline, daily gazette for amendments and commencement | Both reachable. Verify § 12, schedules, import provisions, and the structured gazette subscription or manual index. |
| FR | VAT baseline and announcements | DILA/Légifrance [CGI](https://www.legifrance.gouv.fr/codes/texte_lc/LEGITEXT000006069577/), [CIBS](https://www.legifrance.gouv.fr/codes/id/LEGITEXT000044595989/), [JORF](https://www.legifrance.gouv.fr/jorf/jo) | HTML / French | Weekly baseline, daily JORF to capture amendments and recodification | All reached HTTP 200. Verify operative provisions and their dates across any recodification before adding rules. Confirm API access and use the JORF index as a manual fallback. |
| IT | VAT baseline and announcements | Normattiva [DPR 633/1972](https://www.normattiva.it/uri-res/N2Ls?urn:nir:presidente.repubblica:decreto:1972-10-26;633), IPZS [Gazzetta Ufficiale](https://www.gazzettaufficiale.it/) | HTML and gazette publications / Italian | Weekly baseline, daily gazette for amendments and commencement | Both reached HTTP 200. Verify the version in force and applicable schedules, then check archive or feed access. |
| AT | VAT baseline and announcements | RIS [UStG 1994](https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004873), [Bundesgesetzblatt](https://www.ris.bka.gv.at/Bgbl-Auth/) | HTML and official gazette / German | Weekly baseline, daily gazette to catch amendments | Both reachable. Record the version-in-force date and amendment commencement, including §§ 5, 10 and applicable schedules. |

## First validation pass for the 30-market shortlist

The [coverage matrix](priority-market-source-coverage.csv) records the official endpoint or shared source for each of the 120 roles, together with the observed HTTP result, document title when present, check date, and follow-up. On 2026-12-07, 48 roles had enough source evidence for the inventory, 62 returned candidate content needing a scope check, and 10 had an access or endpoint gap accepted for this inventory phase. The EU roles reuse the same checked endpoints across markets. These are role counts, not distinct endpoint counts.

- **Verified** means the response supplied evidence for the stated inventory role. It does not establish every rule or certify a parser. The quote engine still needs the operative text, tariff lines, conditions, and effective dates before using those facts.
- **Candidate** includes agency portals, broad gazettes, and legislative records that need a narrower link or a check that they cover the expected material.
- **Accepted gap** records an unresolved endpoint problem that can be deferred during the initial rollout. Keep its recovery notes and verification status. Revisit it before enabling processing for that market.

The official [EU data catalogue metadata](https://data.europa.eu/api/hub/search/datasets/eu-customs-tariff-taric?locale=en) points to the [Commission TARIC data group in CIRCABC](https://circabc.europa.eu/ui/group/0e5f18c2-4b2f-42e9-aed4-dfe50ae1263b). This identifies the official distribution channel. The CIRCABC group link returned HTTP 404 in this session. Download selection, version markers, and parsing remain open. The direct Official Journal page returned no content to this session. The official CELLAR query below verifies a machine-readable replacement for the shared EU legislative notices.

For the US checkout-tax track, the revenue-authority pages for [California](https://cdtfa.ca.gov/taxes-and-fees/sales-use-tax-rates.htm), [New York](https://www.tax.ny.gov/bus/st/rates.htm), [Washington](https://dor.wa.gov/taxes-rates/sales-use-tax-rates), and [Texas](https://comptroller.texas.gov/taxes/sales/) returned HTTP 200. These are pilot source leads for state and local rate coverage. State notices, product taxability, and separately administered local sources still require research. The [Federation of Tax Administrators directory](https://taxadmin.org/fta-members/) can help find the remaining state authorities.

For Canada wave two, the separate tax authority pages for [British Columbia](https://www2.gov.bc.ca/gov/content/taxes/sales-taxes/pst), [Manitoba](https://www.gov.mb.ca/finance/taxation/taxes/retail.html), [Saskatchewan](https://www.saskatchewan.ca/business/taxes-licensing-and-reporting/provincial-taxes-policies-and-bulletins/provincial-sales-tax), and [Québec](https://www.revenuquebec.ca/en/businesses/consumption-taxes/gsthst-and-qst/) returned their sales tax guidance. Their announcement channels and eyewear treatment remain separate verification items.

### Accepted endpoint gaps

The ten recorded gaps are accepted for the inventory phase and are outside the US, UK, and Germany pilot. Before activating any affected market, try a current link from the issuing authority first. Where a national gazette, legislation register, or customs portal is inaccessible to automated requests, look for the same official publication via a supported feed, dated PDF, or the responsible agency's statutory register. Close an automated gap only after retrieving at least one relevant tariff line, tax provision, or dated notice and identifying its applicable dates. If a source works only for manual review, record the exact official page, the review cadence, and the evidence a reviewer will save.

Indonesia's tariff role can use the Finance Ministry legal register as an official fallback. Australia has a compilation-history backstop and Brazil has a reachable federal tax news index. Both remain candidates until their announcement coverage is verified. The matrix records the recovery route for each remaining gap.

### EU Official Journal via CELLAR

The [Publications Office SPARQL endpoint](https://publications.europa.eu/webapi/rdf/sparql) returned JSON for this test query for 1–7 December 2026. The result included new acts and a corrigendum with their Official Journal publication dates. The limit is for the smoke test. Before scheduling, add pagination or complete bounded windows and verify matching for eyewear-relevant changes.

```sparql
PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT DISTINCT ?id ?published WHERE {
  ?work cdm:resource_legal_id_celex ?id ;
        cdm:official-journal-act_date_publication ?published ;
        cdm:official-journal-act_part_of_collection_document
          <http://publications.europa.eu/resource/authority/document-collection/OJ-L> .
  FILTER (?published >= "2026-12-01"^^xsd:date && ?published < "2026-12-08"^^xsd:date)
}
ORDER BY DESC(?published) ?id
LIMIT 5
```

A separate lookup for CELEX `32026R0382` returned a publication date of 18 February 2026 and two entry-into-force metadata dates, 10 March and 1 July 2026. Preserve all dates and check the operative articles before assigning a date to a specific charge. This check resolves access to the shared legislative-notices role. TARIC measure reconciliation and the bulk distribution still require separate verification.

## MVP payload checks

These read-only checks used one prescription eyewear example. No rates or production rules were changed.

| Source | Payload observed on 2026-12-07 | Tracking decision |
| --- | --- | --- |
| USITC [HTS search](https://hts.usitc.gov/reststop/search?keyword=900140) | JSON returned one row for 9001.40.00.00, “Spectacle lenses of glass.” Fields include `general`, `special`, `effectivePeriod`, and `footnotes`. | Reconcile headings 9001, 9003, and 9004. Process any effective-period metadata and footnotes before assigning dates to rates. |
| USITC [Chapter 99 export](https://hts.usitc.gov/reststop/exportList?from=9903.01&to=9903.02&format=JSON&styles=false) | The response was served as an octet stream and decoded as a 76-row JSON array, starting at 9903.01.01. The row schema differs from HTS search and the sampled row had no `effectivePeriod` field. | Treat the narrow export as a cross-check for its requested range. Use the corresponding enacted notices to verify applicability and dates of additional duties. |
| Federal Register [documents API](https://www.federalregister.gov/api/v1/documents.json?conditions%5Bagencies%5D%5B%5D=u-s-customs-and-border-protection&per_page=1) | The agency-filtered query returned structured fields for document number, publication date, and type. The sample was document 2026-24804, type `Rule`. | Poll with a publication-date window and follow pagination. Use document number for deduplication. Verify the operative date and eyewear relevance in each document before treating it as an engine input. |
| UK Trade Tariff [GB commodity API](https://www.trade-tariff.service.gov.uk/uk/api/commodities/9001402000) and [existing v2 path](https://www.trade-tariff.service.gov.uk/uk/api/v2/commodities/9001402000) | Both returned the same sampled commodity ID. The commodity has validity dates. Included measures carry effective start and end dates and link to duty expressions, conditions, geographical areas, and legal acts. | Reconcile resolved measure data and conditions. Confirm equivalence across the other eyewear lines before changing importer paths. |
| UK Trade Tariff [latest update](https://www.trade-tariff.service.gov.uk/uk/api/updates/latest) | JSON supplied an extract ID, filename, state, and `applied_at` timestamp. The sampled response contained no commodity-level changes. | Use the applied extract ID as a daily change signal. Re-fetch and diff the covered entries to identify changed measures. Keep the extract application date distinct from each measure’s effective date. |
| UK Trade Tariff [XI commodity API](https://www.trade-tariff.service.gov.uk/xi/api/v2/commodities/9001402000) | JSON included measure and effective-date fields for the same sample commodity, with a different set of measures from GB. | Use XI for Northern Ireland review or as a cross-check. Confirm EU measures on the Commission’s TARIC service. |
| Commission [TARIC measure query](https://ec.europa.eu/taxation_customs/dds2/taric/measures.jsp?Lang=en&Taric=9001402000) | Returned the TARIC Measure Information HTML page for the sample code. A stable extraction contract and the bulk download were not verified. | Use the official query for manual reconciliation while verifying the data distribution and measure-date fields. |
| UK [VAT Act 1994, s 7](https://www.legislation.gov.uk/ukpga/1994/23/section/7), Germany [UStG § 12](https://www.gesetze-im-internet.de/ustg_1980/__12.html), Austria [UStG 1994](https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004873) | Returned legislative HTML. RIS identified the consolidated version in force on 7 December 2026. | Use dated legislation and commencement provisions when deciding whether the quote engine needs a change. |
| France [CIBS](https://www.legifrance.gouv.fr/codes/id/LEGITEXT000044595989/) and Italy [DPR 633/1972](https://www.normattiva.it/uri-res/N2Ls?urn:nir:presidente.repubblica:decreto:1972-10-26;633) | The French code linked to the VAT recodification ordinance. The Italian decree included Table A in the document navigation. | Verify operative provisions and transition dates against the official texts. Confirm how to retrieve a specific date’s text before automated reconciliation. |
| EUR-Lex [VAT Directive](https://eur-lex.europa.eu/eli/dir/2006/112/oj) | This session received HTTP 202 with an empty body. | Keep manual review as the fallback until the official subscription or CELLAR retrieval is tested. |

For the first supervised dry run, collect notice IDs and dated snapshots, diff the selected tariff lines and VAT provisions, and record each change’s publication date, effective date, source pinpoint, and affected market. Prove one tariff change and one VAT change against a quote in a test environment before enabling scheduled ingestion.

## Expansion beyond the first 30 markets

Use the WCO [HS nomenclature](https://www.wcoomd.org/en/topics/nomenclature/instrument-and-tools/hs-nomenclature-2022-edition.aspx) and WTO [regional trade agreement database](https://rtais.wto.org/) as discovery references. Both endpoints returned HTTP 200. For each selected market, resolve the customs authority or shared customs territory and separately identify the import-tax jurisdiction. For each, identify both the official change channel and the current baseline. Keep discovery sources separate from authorities that can establish the applicable rule.

Record gaps explicitly, including shared customs arrangements, unavailable feeds, and inapplicable taxes. Record a manual fallback, language, publication cadence, effective-date metadata, and a proposed reconciliation interval per source. For non-MVP markets, record sources for future activation. Before activating any source, confirm reachable content, exact accepted fields, extraction or manual review method, and the relevant legal sections or tariff lines.

### Priority market coverage checklist

[Priority market source coverage](priority-market-source-coverage.csv) lists the 30 agreed initial markets using ISO 3166-1 codes. The shortlist is provisional until we measure its share of merchandise imports and check it against eyewear imports under headings 9001, 9003, and 9004. Each entry has four rows for tariff baseline, tariff announcements, import-tax baseline, and import-tax announcements. Extend the checklist with separate jurisdiction rows wherever an ISO market contains materially different regimes, such as Great Britain and Northern Ireland.

- `unresearched` means the authority and endpoint still need to be identified.
- `candidate` means an endpoint or shared source has been identified. Confirm that the source covers the jurisdiction, purpose, and expected material before promoting it to `verified`.
- `accepted_gap` records an unresolved endpoint gap and its recovery route, such as manual official-gazette review. `not_applicable` requires evidence that the tax or measure is inapplicable.

Source discovery for the shortlist is complete when every row has a verified official source, a justified gap with a fallback, or an evidenced inapplicability decision. Record the verification date, publication cadence, proposed check interval, and supporting notes for each resolved row. Shared sources can satisfy more than one slot when the coverage is documented. A successful HTTP request by itself does not resolve a row.

The MVP processing column describes scope. All scheduled ingestion remains disabled until source-specific testing and review.
