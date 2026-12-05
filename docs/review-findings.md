# Review findings and what catches them

Independent reviews of #2–#44 found some defects more than once. This table maps each finding that recurs, or could recur, to the check that now catches it. One-off typos and one-time rebase work are left out.

When a review finds something new, add a row. If a machine can check it, add a test with a mutation that fails before the fix. If no machine can check it, add an item to the checklist in [AGENTS.md](../AGENTS.md#before-you-open-a-pr-recurring-review-findings) and point the row at it.

**Status:**

- **gated**: a test or build step fails on it. "(#N)" means the check is on that open PR's branch and is not merged yet.
- **checklist**: no machine can check it. The row names the AGENTS.md checklist item.
- **not yet**: a machine could check it, but nothing does yet.

**Reviewers:** Fable and agy are the two independent reviewers. "Issue" is the list in #47.

**Files:** `evidence.test.ts`, `israel.test.ts` and `gb-low-value.test.ts` are in `apps/api/test/`. `viewer.test.ts` is in `tools/evidence/test/`. `review-findings.test.ts` and `versions.test.ts` are new in this PR, in `apps/api/test/` and `scripts/test/`.

## Evidence and claims

| # | Finding (PR, reviewer) | Failure | What catches it | Status |
|---|---|---|---|---|
| 1 | Policy card shown without its policy label (#39 B1, Fable; issue) | A Muchas Bananas policy value reads as law. | `apps/web/scripts/check-claim-marks.ts`, run by the web build on the built pages: every shown claim needs `[P]` or a footnote (`fix-il-evidence`) | gated (#39) |
| 2 | Enum bound as a proven fact when the quote proves only part of its meaning (#39 B2, Fable; issue) | `valuationBase: "cif"` published as verified, but no source says duty is excluded. | Engine side: `evidence.test.ts` "keeps an output unverified when a value it relies on has no fact claim" and `israel.test.ts` "keeps the tax summary unverified: the VAT base is an engine assumption, not a cited fact" (`fix-il-evidence`). The binding itself: checklist item 4 | gated (#39) |
| 3 | Output verified for cases the claim does not cover: B2B, domestic, unknown duty (#39 B2, Fable) | A trace step is labelled verified outside the scope of its quote. | Same tests as row 2 (USD 75.01, USD 500.01, B2B, IL to IL) | gated (#39) |
| 4 | API message presents policy as law (#39 B3, Fable; issue) | "Israel requires buyer Teudat Zehut" for a checkout policy. | `israel.test.ts` "does not present the checkout ID policy as an Israeli legal requirement" (`fix-il-evidence`). This covers buyer-ID messages only. Other messages: checklist item 5 | gated (#39) |
| 5 | Pinpoint resolves to the whole page, so the section is not checked (#39 B4, Fable; #39, agy; issue) | `section "No such section"` and `ch 99` pass. | `evidence.test.ts` "locates quotes in the section their pinpoint names, not anywhere on the page" (main); "resolves gov.il and Israeli tariff pinpoints to the section they name, and rejects wrong ones" (`fix-il-evidence`); "resolves US pinpoints: CFR paragraphs, Federal Register pages and web-page sections" (`fda-eyewear-guide`). New pinpoint forms: checklist item 11 | gated |
| 6 | Amount in a note cell checked without its currency (#39, Fable) | "NIS 75" passes against "75$". | `evidence.test.ts` "catches a displayed value that no quote states with its unit", extended to every ISO 4217 code (`fix-il-evidence`) | gated (#39) |
| 7 | Currency symbols and words slip past the ISO-code check (#39, found after its currency fix) | "₪75" and "75 shekels" pass against "75$". | `review-findings.test.ts` "fails a shekel amount proven only by a dollar amount" and "fails when a published amount is mutated to another currency" | gated |
| 8 | Unit-blind number match (#3, agy) | "€23" passes against "Article 23". | `evidence.test.ts` "rejects the historical €22 exemption displayed as €23 (quotes contain 'Article 23')" | gated |
| 9 | Value omitted from the page but still served from the data (#39, Fable) | Restoring `simplifiedEntry` to USD 1,000 serves an unevidenced value as verified. | `evidence.test.ts` "keeps the rule data null where a page omits a value as null" and "names the omitted value as null in the data when its reason says so" (`fix-il-evidence`) | gated (#39) |
| 10 | Output cites another claim's source (#3, agy) | Non-VAT blockers cite Austria's 20% VAT rate through an overloaded `sourceUrl`. | `evidence.test.ts` "keeps an evidenced country's overlay sourceUrl at the page; outputs link to their own claims" | gated |
| 11 | Guidance "should" shown as a legal requirement (#42 B3, Fable; issue) | A page claim says "must" or "required" while its quotes say only "should". | `review-findings.test.ts` "fails a 'must' or 'required' display whose quotes only say 'should'" and "fails when a published claim is mutated to overstate its quote". Engine messages, notes and docs: checklist item 3 | gated |
| 12 | Dates in display text not checked (#42 B4, Fable; issue) | "July 1, 2026" is shown where the quote says another day. | `evidence.test.ts` "requires every displayed date, in any form, to be the same day in a quote" (`fda-eyewear-guide`) | gated (#42) |
| 13 | Date gate misses some display forms (#42 re-review, Fable) | A wrong date passes as "November 7th, 2026", "Sept. 29, 2025", "Feb 5, 2027", "5-Feb-2027", "late July, 2027", with a non-breaking space, in upper or lower case, or as "5 Februar 2027". A Hebrew month in a quote will not match an English display date. | Nothing yet. Fix in the date gate on `fda-eyewear-guide` (`evidence.test.ts` lines 253–410): normalise whitespace, then fail on any month word, full or abbreviated and in any case, that no date pattern consumed | not yet |
| 14 | Free-text "open" notes state facts without evidence (#42 B5, Fable; issue) | A note asserts that foreign resellers never need to register. | `evidence.test.ts` "states no law in its open questions, and links each to displayed facts" (`fda-eyewear-guide`) | gated (#42) |
| 15 | Note grammar gate lets substantive claims through (#42 re-review, Fable) | These pass: a relative clause ("…whether foreign resellers, who never need to register, must…"), a "so" consequence, "and in practice FDA never checks…", a number in words ("ninety day period"), and `scope[]` text, which is gated for digits only. | Nothing yet. Fix in the note gate on `fda-eyewear-guide` (`evidence.ts` lines 139–158): ban commas, "so", "and", "who", "which" and number words inside the clause, and apply the same check to `scope[]` | not yet |
| 16 | Display goes beyond its quotes (#42 N1 and N2, Fable; #40, agy) | A partial definition is quoted, or the display adds a party or a deadline that no quote names. | Values and numbers: `evidence.test.ts` "`<id>` is proven" (the `mustQuote` phrases) and "catches a displayed value that no quote states with its unit". The words of a text claim: checklist item 1 | checklist |
| 17 | Relief verified although one of its conditions could not be evaluated (#39, Fable) | A missing HS code skips the exclusion check silently. | `israel.test.ts` "warns when a line has no HS code, so the excluded goods could not be checked" (`fix-il-evidence`) | gated (#39) |
| 18 | One country's wording hard-coded in a generic engine message (#39, Fable and agy) | `DE_MINIMIS_EXCLUDED_GOODS` names Israel's goods for any country. | `israel.test.ts` "names the excluded HS codes in its warning, not one country's list of goods" (`fix-il-evidence`). This covers that message only | gated (#39) |
| 19 | Unverified engine output not labelled (#42 N5, Fable; #38, agy) | A blocker reads as verified. | `evidence.test.ts` "links US FDA outputs to the evidenced guide's claims and labels the rest unverified" (`fda-eyewear-guide`); `gb-low-value.test.ts` "cites its source and labels the new trace steps unverified" | gated |
| 20 | Verification labels are per country, not per claim (#39, Fable) | `destVerification` labels every warning by the country, with no claim link. | Nothing yet. #39 skipped it: it needs a mapping from warning codes to data paths | not yet |
| 21 | Buyer ID accepted without a format check (#38 B2, agy) | Any string is taken as a UK VAT number. | `gb-low-value.test.ts` "treats a B2B sale with a malformed or non-GB VAT number as B2C" | gated |
| 22 | New warning codes missing from the OpenAPI description (#39, Fable) | Clients cannot learn a code exists. | Nothing yet. 31 codes on main are not named in `apps/api/src/openapi.ts`, so a gate needs an OpenAPI change first | not yet |

## Reading sources

| # | Finding (PR, reviewer) | Failure | What catches it | Status |
|---|---|---|---|---|
| 23 | A conclusion reads more into a quote than it says (#40 B1, Fable and agy; issue) | "up to 15 percent, net of MFN rates and existing Section 301 tariffs" was read as stacking on the other duties. | Checklist item 1 | checklist |
| 24 | A condition is attached to the wrong part of the rule (#40, Fable and agy) | "no cumulation applied" was applied to EUR.1, but it binds the EUR-MED forms only. | Checklist item 1 | checklist |
| 25 | Conditions omitted from a stated rule (#40 B2, Fable; #38 B1, agy; issue) | The EUR 3 duty and the EUR 2 fee were stated without the EUR 150, IOSS or postal, and distance-sale conditions. Statute quotes were cut before their operative conditions. | Checklist item 2 | checklist |
| 26 | Guidance "should" shown as a requirement outside page claims (#42 B3, Fable) | The engine's drop-ball document called the certificate a requirement. | Checklist item 3. Row 11 gates page claims only | checklist |
| 27 | Author's reading not labelled, or wrong (#40, Fable and agy) | "It does not relieve import VAT" is stated without a source. "Simple assembly is not yet defined" has no source. | Checklist item 6 | checklist |
| 28 | Version in force not checked (#39 and #40, Fable) | A query date is given as the tariff's version. A revoked ruling is cited without the revocation. An original text is quoted where a consolidated version exists. | `evidence.test.ts` "archives every source byte-for-byte, proves its version in force, and is not dated in the future" checks that the `versionQuote` is on the archived page. Whether that quote dates the law: checklist item 7 | checklist |
| 29 | Page and site copy overstate the verification (#39, Fable; #2 B1 and B2, agy) | A header says "each footnoted to a primary source" while two values rest on guidance only. "Verbatim verified" was shown on unevidenced citations. | Checklist item 10 | checklist |

## Research and analysis docs

The gate covers country pages and guides (`rules/evidence/claims`, `rules/evidence/guides`). There, every quote must be found verbatim in its archived HTML copy, inside its pinpoint, so a quote with a spliced page number fails. No gated source is a PDF. Research docs under `docs/research` keep no archived copy of their sources, so nothing checks their quotes.

| # | Finding (PR, reviewer) | Failure | What catches it | Status |
|---|---|---|---|---|
| 30 | PDF page numbers spliced into "verbatim" quotes (#40 B3, Fable and agy; issue) | "the 14 exporting Party" and "the product 100". | Pages: the verbatim check in `evidence.test.ts` "`<id>` is proven". Research docs: checklist item 8. A heuristic (lowercase word, a 1–3 digit number, lowercase word) also matches "within 72 hours", so it is not used | checklist |
| 31 | Quote does not prove the claim in a research doc (#40, agy) | A footnote quote leaves out the words it is cited for. | Checklist item 8 | checklist |
| 32 | Citation details wrong (#40, Fable; #42 N3, Fable) | Three CBP ruling dates were shifted by a UTC conversion, and five Federal Register titles were wrong. | Checklist item 8 | checklist |
| 33 | Dead or unstable source URLs (#40, Fable) | A footnote URL returns 404. Another works only in lower case. | Nothing yet. A link check needs the network, which CI does not use | not yet |
| 34 | Summary contradicts the body (#40, agy) | A summary table says "Proven" where section 5 says "Unclear". | Checklist item 9 | checklist |
| 35 | Derived figures inconsistent (#37 B1–B3, agy) | Totals and per-line figures in an analysis doc did not add up. | Checklist item 8 | checklist |

## Evidence viewer

| # | Finding (PR, reviewer) | Failure | What catches it | Status |
|---|---|---|---|---|
| 36 | Quadratic string building in the viewer, found only in CI (#41; #43; issue) | `markQuote()` took 45 s on the 2.2 MB archive at 4x CPU throttling, so CI timed out. | `viewer.test.ts` "highlights the quote in its archived copy and scrolls to it", one test per quote at 4x CPU throttling with a 20 s limit (`fix-viewer-ci`) | gated (#43) |
| 37 | Viewer test covers one country only (#41 N2, Fable) | Quotes on other pages are never opened in the viewer. | `viewer.test.ts` "links every served quote from a page, and serves every linked quote" (`fix-viewer-ci`) | gated (#43) |
| 38 | Gate and viewer use different text extractors (#41 N6, Fable) | A quote passes the gate but cannot be highlighted. | The per-quote viewer test in row 36 fails on any divergence in the current data | gated (#43) |
| 39 | Viewer highlights the first occurrence, not the one in the pinpoint (#41 N5, Fable; #41, agy) | A short quote that also appears earlier, for example in a table of contents, is highlighted in the wrong place. | Nothing yet. The check needs `pinpointSpans`, which #39 and #42 both change. Add it once they merge | not yet |
| 40 | Sanitiser and CSP gaps (#41 N3 and N4, Fable) | SVG `xlink:href`, `formaction` and `ping` survive cleaning. The CSP lacks `form-action` and `base-uri`. | `viewer.test.ts` "runs no script from the archived copy" and "blocks scripts by the frame's sandbox alone, without the viewer's cleaning" (`fix-viewer-ci`) | gated (#43) |

## Versions

| # | Finding (PR, reviewer) | Failure | What catches it | Status |
|---|---|---|---|---|
| 41 | Version collisions between parallel PRs (#39 B5, Fable; #42 B2, Fable; issue) | #39, #43 and #44 all claimed `1.0.0-rc.4`. #39 and #44 both claimed data `2026.12.05.1`. An identical change on both sides merges without a conflict. | `versions.test.ts` "fails a version another PR already took on main (parallel PR collision)" and "fails on main when a merge carried a colliding version unchanged". `bun run check:versions` runs these rules against git: locally against main, and in the deploy workflow against the previous main commit, before deploying. Collisions with PRs that are still open: checklist item 12 | gated |
| 42 | Data changed without a `rulesetVersion` bump (VERSIONING.md; #1, #3 and #5 changed `rules/` before the rule existed) | Changed facts are served under an old data version. | `versions.test.ts` "requires a data bump when a file under rules/ changes", run by `check:versions` as in row 41 | gated |
| 43 | Served code changed without a release bump (VERSIONING.md) | A behaviour change ships under the previous release. | `versions.test.ts` "requires a release bump when served code changes, and none for tests and docs", run by `check:versions` | gated |
| 44 | Release version changed in one package.json only (VERSIONING.md) | The API, the site and the root report different releases. | `versions.test.ts` "keeps the root, apps/api and apps/web package.json on one release version" and "fails when one package.json drifts from the others" | gated |

## What `check:versions` can and cannot see

CI runs only on pushes to main, so it can't block a PR before merge. It runs `check:versions --base HEAD^1 --main HEAD^1` after the tests and before deploying. A merge that changed served code or `rules/` without moving the version past the previous main commit stops the deploy.

On a branch, `bun run check:versions` compares the working tree with its merge base. It also checks that the new versions are later than main's. It cannot see other open PRs, so checklist item 12 still applies.

The weekly ingest PR changes `rules/` and does not bump `rulesetVersion`. Bump it in that PR before merging, or the deploy stops.

## Counts

| Status | Rows |
|---|---|
| gated | 25: 11 on main or in this PR, 14 on open branches (#39: 8, #42: 2, #43: 4) |
| checklist | 13 |
| not yet | 6 |
