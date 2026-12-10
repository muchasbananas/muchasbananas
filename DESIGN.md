# Muchas Bananas — Architecture & Implementation Design (`DESIGN.md`)

> Single source of truth for building `github.com/muchasbananas/muchasbananas` — an open-source (AGPL-3.0), API-first cross-border commerce platform hosted at `https://muchasbananas.com` and `https://api.muchasbananas.com/v1/*`.

---

## 1. Core Product & Architectural Principles

1. **API-First Service (Not a Local Offline Engine)**
   - Both external developers and first-party stores call the hosted Cloudflare Worker API (`https://api.muchasbananas.com/v1/*`).
   - First-party Cloudflare Workers consumers can bind the API via a **Cloudflare Service Binding** (`<1ms` Worker-to-Worker, private lane bypassing public anonymous rate limits) or via HTTPS with an internal key.
   - Never bundle maintained RulePacks into an offline npm calculator. Optional future npm package is only a thin typed HTTP client (`@muchasbananas/sdk`, like Stripe/Resend).
2. **1 Unified API for Customs + Shipping**
   - One base URL (`https://api.muchasbananas.com/v1/*`), one OpenAPI 3.1 spec (`/v1/openapi.json`), one docs site (`https://muchasbananas.com/docs`), one `/llms.txt`, one `mb_live_...` key, and one metered bill.
   - Phase 1–3 ships `/v1/customs/*`; later phases add `/v1/shipping/*` under the exact same gateway.
3. **First-Principles Transparency & Zero Silent Guesses**
   - Every calculation cites its official government URL, `readDate`, `rulesetVersion`, and bitemporal `effectiveAt` / `knownAt`.
   - Missing tariff cells, missing origin countries, or uncalibrated carrier fees are returned explicitly in `unknowns[]` or `blockers[]` — never silently defaulted to `0%`. Known gaps: `MISSING_TARIFF_CELL` is only raised for cross-border lines to a destination with a tariff schedule; domestic and intra-EU quotes and lines in a parcel within a duty de minimis are never checked against the tariff data. VAT uses the standard rate unless a goods-rate rule in `rules/goods-rates/<ISO2>.json` covers the line (HS6 prefix, narrowed by vertical attributes where the code does not decide it). An unconditional reduced rate is applied; a conditional one (prescription, disability) is not, and the line gets a `REDUCED_VAT_RATE_CONDITIONAL` warning naming the condition and the rate. Lines no rule covers, in destinations with reduced rates for imported goods, get a `REDUCED_VAT_RATE_NOT_EVALUATED` warning when VAT is charged.
4. **85% Universal Core + 15% Pluggable Verticals**
   - The core engine is HS6-agnostic: it needs no vertical plugin for a code, only a tariff entry. The tariff files for the Top-7 markets (`EU`, `GB`, `US`, `JP`, `CA`, `SG`, `CH`) currently hold 4–6 HS6 entries each; for any other code, the tariff lookup returns HTTP 404 `tariff_not_found` and a cross-border quote line gets a `MISSING_TARIFF_CELL` warning in `unknowns[]` (see the known gap above). VAT & 3-way de minimis data covers 38 countries.
   - Industry specifics live strictly behind the `VerticalPack` interface (`eyewear` is Pack #1).
   - Jurisdiction specifics live in data. Each calculation mechanism is a rule type, implemented once as pure functions in `apps/api/src/customs/rules/` and configured per jurisdiction in `rules/calculation/<JURISDICTION>.json`: threshold relief (country `deMinimis` data), flat per-item duty replacing ad valorem duty, per-item handling fee, valuation base (an explicit list of components), VAT on the sale instead of on the importation, reverse charge with buyer-ID format check, goods-specific rate (`rules/goods-rates`), origin preference (charged only when the request states, per line, a proof of origin that travels with the goods; otherwise MFN with a warning naming the preference), what an agreement asks of that proof (`origin_proof`: the accepted proofs, the origin declaration text, its conditions, the retrospective route, the conditions for goods shipped through a third country, and open questions of origin law, returned per line as `preference`), origin surcharges (`rules/overlays/us-ch99.json`), a rate by the buyer's region (`regional_rate`, Canadian HST), the transport cost in the duty base only up to the place of entry (`customs_value_transport`, EU, from the request's `shippingToEntry`), and carrier charges in the import VAT base (`import_vat_related_costs`, Switzerland, from `carrierBrokerage.contractual`). A calculation rule parameter that no country or tariff page states carries its claims in `rules/evidence/calculation/<JURISDICTION>.json`. A rule type builds its trace steps around the jurisdiction's text and links the claims bound to the parameters it used. `quote.ts` names no country; a test fails if it does. Adding a country whose mechanisms exist takes data and evidence only. `bun scripts/quote-regression.ts --baseline <checkout>` compares every response of a broad quote matrix between two checkouts; `--causes` groups the differences by the warnings, trace steps and totals that changed.
5. **Legal & Regulatory Boundaries**
   - **CBP Ruling H350722 (`19 USC 1641`)**: Position the public API strictly as **informational landed-cost estimates, normalized public tariff lookups, and merchant-controlled compliance checklists**. Callers pass HS6 codes (or deterministic eyewear attributes) — no AI free-text HS guessing and no third-party US CBP entry filing. Tag every quote `basis: "estimate"`.
   - **EU low-value customs duty and Union handling fee**: the quote applies both per item when `buyerType` is `B2C`, which approximates the legal distance-sale test, and reads the optional `euIossImport` flag. Lines charged the low-value duty report `dutyMethod: "eu_low_value_per_item"`; each line reports its fee share as `unionHandlingFee`. Both policies (amounts, consignment limit, dates, buyer types) are hard-coded as `lowValuePolicy` and `handlingFeePolicy` in the EU ingester (`tools/ingest/src/sources/eu-xi.ts`) and written into `rules/tariffs/eu.json`; they are not read from the XI feed, so a feed refresh cannot update them. The legal rules, sources, and known gaps are on the EU guide (https://muchasbananas.com/customs/compliance/eu-2026-low-value-duty), which is labelled unverified until it carries claim-level evidence.
   - **EU MDR (`MDCG 2025-8`)**: Individual Rx alone does NOT establish Annex XIII custom-made status; standard Rx spectacles are usually ordinary Class I devices requiring Declaration of Conformity, EU Authorised Representative (Art. 11), and Importer (Art. 13).
   - **Commercial Billing Flip**: Pseudonymous/open launch is fine for free anonymous dev usage; before collecting commercial API revenue, attach corporate Impressum, Terms of Service, and Privacy Policy (Swiss `UWG Art. 3`).

---

## 2. Repository & Deployment Layout

```text
muchasbananas/
├── package.json                       # Bun workspace root
├── biome.json                         # Formatting & linting
├── tsconfig.base.json
├── apps/
│   ├── api/                           # Cloudflare Worker → https://api.muchasbananas.com/v1/*
│   │   ├── wrangler.jsonc             # Bindings: FX_KV, RATE_LIMITER, (future: KEYS_KV, ANALYTICS)
│   │   ├── src/
│   │   │   ├── index.ts               # Hono app + Worker fetch/scheduled (daily FX cron)
│   │   │   ├── middleware/
│   │   │   │   ├── caller.ts          # Pluggable resolveCaller(req) + rate/HS6/body limits
│   │   │   │   └── headers.ts         # X-RateLimit-*, X-Ruleset-Version, X-Request-Id
│   │   │   ├── customs/
│   │   │   │   ├── schemas.ts         # Zod 4 request/response & bitemporal RulePack schemas
│   │   │   │   ├── money.ts           # BigInt / integer minor-unit math, FX, shareOut()
│   │   │   │   ├── quote.ts           # quoteLandedCost() pure calculation engine
│   │   │   │   ├── requirements.ts    # evaluateShipmentRequirements()
│   │   │   │   ├── documents.ts       # buildCustomsDocuments() structured payloads
│   │   │   │   ├── rulepack.ts        # Bitemporal loader (effectiveAt / knownAt)
│   │   │   │   ├── routes.ts          # /v1/customs/* Hono routes
│   │   │   │   └── verticals/
│   │   │   │       ├── types.ts       # VerticalPack<TAttrs> interface (3 hooks)
│   │   │   │       └── eyewear.ts     # Pack #1: optical HS, openFDA HQG/HQZ/HQY, Drop Ball, MDR
│   │   │   ├── shipping/              # Reserved Phase 2 namespace (/v1/shipping/*)
│   │   │   └── openapi.ts             # Auto-generates /v1/openapi.json from Zod schemas
│   │   └── test/
│   └── web/                           # Astro static site → https://muchasbananas.com/*
│       ├── wrangler.jsonc             # Cloudflare Workers Static Assets
│       └── src/pages/
│           ├── index.astro            # Home + curl + interactive landed-cost playground
│           ├── customs/
│           │   ├── index.astro        # Customs product page + live coverage matrix
│           │   ├── countries/[iso2].astro     # 38 auto-generated country guides
│           │   ├── tariffs/[jur]/[hs6].astro  # Tariff lookup SEO/AIO pages
│           │   └── compliance/[slug].astro    # EU low-value duty guide + withdrawn-guide notices
│           ├── docs.astro             # Quickstart + Scalar API Reference (/v1/openapi.json)
│           ├── pricing.astro          # Free anonymous tier + upcoming pay-as-you-go plans
│           ├── shipping.astro         # Unified shipping preview / waitlist
│           ├── llms.txt.ts            # Machine-readable AI agent index
│           └── sitemap.xml.ts
├── rules/                             # Versioned, auditable Git JSON RulePacks
│   ├── manifest.json                  # rulesetVersion, knownAt, feedHealth
│   ├── tariffs/                       # Generated by tools/ingest (EU, GB, US, JP, CA, SG, CH)
│   ├── calculation/                   # Calculation rules per jurisdiction (rule types and parameters)
│   ├── overlays/
│   │   ├── us-ch99.json               # Effective-dated US Chapter 99 origin surcharges
│   │   ├── vat-and-deminimis.json     # 38-country VAT, 3-way de minimis, checkout buyer IDs
│   │   └── fda-eyewear.json           # openFDA-verified Class 1 codes (HQG, HQZ, HQY, HOI)
│   └── fx-fallback.json               # Build-time fallback snapshot (overridden live by FX_KV)
└── tools/
    └── ingest/                        # Automated gov-feed ingesters (run weekly in GitHub Actions)
        ├── ingest.ts                  # Orchestrator + Zod validation + diff check
        ├── sources/
        │   ├── eu-xi.ts               # UK XI API v2 (EU TARIC)
        │   ├── uk-gt.ts               # UK Global Tariff API v2
        │   ├── usitc.ts               # USITC base HTS + Chapter 99 exportList JSON
        │   ├── openfda.ts             # openFDA Device Classification API
        │   ├── japan-html.ts          # Japan Customs Chapter HTML parser
        │   ├── canada-cbsa.ts         # Canada CBSA official .xlsx parser
        │   └── fx.ts                  # open.er-api + ECB XML cross-check
        └── health.ts                  # Staleness watchdog
```

**Tech Stack**: Bun, TypeScript, Hono 4, Zod 4, Vitest, Biome, Astro + React islands + Tailwind CSS + **clean, pure shadcn/ui** (installed via `npx shadcn@latest`, neutral palette, crisp borders, minimal visual noise), Scalar API Reference, Cloudflare Workers (`FX_KV`, `RATE_LIMITER`, Static Assets). Zero D1 required on the hot path.

---

## 3. Unified API Contract (`https://api.muchasbananas.com/v1/*`)

### Phase 1 Endpoints (Customs)

| Method | Path | Cache / Latency | Purpose |
|---|---|---|---|
| `POST` | `/v1/customs/quote` | Edge compute (`<8ms`) | Full per-line & total landed cost, origin VAT stripping, FX, MFN/FTA/Ch.99 duty, EU low-value duty and Union handling fee, CIF+Duty VAT, `trace[]`, `unknowns[]` |
| `POST` | `/v1/customs/requirements` | Edge compute (`<5ms`) | Required checkout fields, carrier/EDI hints, required paperwork, pre-ship `blockers[]` |
| `GET` | `/v1/customs/tariffs/:jurisdiction/:hs` | CDN Edge cached (`<5ms`) | Normalized tariff lookup (`EU`, `GB`, `US`, `JP`, `CA`, `SG`, `CH`) with MFN, FTA origins, low-value fees, official source URL |
| `GET` | `/v1/customs/countries/:iso2` | CDN Edge cached (`<3ms`) | VAT/GST rates, valuation base, 3-way de minimis thresholds, required buyer checkout IDs |
| `GET` | `/v1/customs/coverage` | CDN Edge cached (`<3ms`) | `rulesetVersion`, `knownAt`, full-HS jurisdictions, vertical packs, feed freshness health |
| `GET` | `/v1/openapi.json` | CDN Edge cached | Auto-generated OpenAPI 3.1 spec (powers `/docs` Scalar UI) |

### Planned Paid & Shipping Endpoints (Same Gateway & Key)

- `POST /v1/customs/documents` — Commercial Invoice, CN23, Origin Declaration, FDA Drop Ball PDF/JSON
- `POST /v1/customs/reconcile` — Carrier customs-invoice audit & empirical disbursement fee calibration
- `POST /v1/shipping/rates` — Carrier rates + remote-area + landed cost combined
- `POST /v1/shipping/shipments` — Label creation + customs EDI + documents in one call
- `GET  /v1/shipping/tracking/:id` — Unified parcel tracking

### Core Quote Contract (`POST /v1/customs/quote`)

**Request:**
```json
{
  "asOf": "2026-12-05",
  "origin": { "country": "CH", "originVatRate": 8.1 },
  "destination": { "country": "DE", "region": null },
  "incoterms": "DDP",
  "buyerType": "B2C",
  "currency": "EUR",
  "discount": { "amount": 2000, "currency": "EUR" },
  "shipping": { "amount": 1200, "currency": "EUR" },
  "items": [
    {
      "id": "line_1",
      "hs6": "900490",
      "originCountry": "CH",
      "quantity": 1,
      "unitPrice": { "amount": 22000, "currency": "EUR" },
      "taxMode": "net"
    }
  ]
}
```

**Response invariants:**
- All monetary outputs are integer minor units (`decimals: 2`, or `0` for `JPY`/`KRW`).
- Discounts and shipping are allocated across lines via exact remainder-safe `shareOut()` so line totals always sum exactly to cart totals.
- Returns `lines[]` (`unitNet`, `subtotal`, `discount`, `customsValueNet`, `allocatedShipping`, `duty`, `importTax`, `salesVat`, `unionHandlingFee`, `lineLandedTotal`), `totals` (`subtotalBeforeDiscount`, `discount`, `subtotal`, `originVatStripped`, `shipping`, `duty`, `unionHandlingFee`, `importTax`, `salesVat`, `checkoutTotal`, `dueOnDelivery`, `landedTotal`), `collection` (`collectedAtCheckout`, `expectedAtImport`, `payer`), `basis: "estimate"`, `rulesetVersion`, `effectiveAt`, `knownAt`, `trace[]`, and `unknowns[]`.
- Carrier brokerage fees (when modeled) separate 3 certainty tiers: `contractual`, `observedVariable` (range + `n`), and `contingent`.

### Pluggable Vertical Interface

```ts
export interface VerticalPack<TAttrs = unknown> {
  id: string; // e.g. "eyewear"
  classify?(attrs: TAttrs): { hs6: string; nationalHint?: Record<string, string> };
  taxOverride?(item: QuoteItem, dest: Destination): ReducedVatRule | null;
  compliance(shipment: ShipmentContext, item: QuoteItem): {
    carrierHints: CarrierHint[];
    requiredDocuments: RequiredDocument[];
    blockers: Blocker[];
  };
}
```

**Pack #1 (`eyewear`) — Verified Facts:**
- HS classification: tinted sunglasses (`900410`), clear/photochromic Rx eyewear & inserts & goggle sets (`900490`), standalone Rx lenses (`900150`).
- **openFDA-verified Class 1, 510(k)-exempt product codes** (NEVER use `HQJ`/`HQA`, which are Class 2 surgical devices!):
  - `HQG` — `21 CFR 886.5844` (Prescription spectacle lens)
  - `HQZ` — `21 CFR 886.5842` (Spectacle frame)
  - `HQY` — `21 CFR 886.5850` (Sunglasses, non-prescription)
  - `HOI` — `21 CFR 886.5840` (Magnifying spectacles)
- US FDA Drop Ball impact resistance (`21 CFR 801.410`) checklist & statistical batch vs. glass individual testing rules (links lot evidence & merchant FDA Establishment Registration; emits blocker if missing).
- EU MDR Class I checklist (`MDCG 2025-8` warning: DoC + EU Authorised Rep Art. 11 + Importer Art. 13).

---

## 4. Verified Government Data Sources (Live-Probed)

### Automated Feeds (`tools/ingest/`)

| Source | Endpoint / Format | Proven Live Status | Extracted Data |
|---|---|---|---|
| **EU TARIC (via UK XI API v2)** | `https://www.trade-tariff.service.gov.uk/xi/api/v2/commodities/{code10}` (`JSON`) | `200 OK` (~257ms) | MFN, 58 FTA origins (`CH=0%`, `IL` docCode `Y864`). *(No EU state VAT. The EU low-value duty and Union handling fee are not in this feed; the ingester adds them as hard-coded policy records.)* |
| **UK Global Tariff API v2** | `https://www.trade-tariff.service.gov.uk/api/v2/commodities/{code10}` (`JSON`) | `200 OK` (~230ms) | MFN, 56 FTA origins (`CH=0%`), live UK VAT (`20%`) |
| **USITC HTS Base Search** | `https://hts.usitc.gov/reststop/search?keyword={hs4_or_6}` (`JSON`) | `200 OK` (~200–448ms) | Base MFN & Special FTA rates (leaf rows inherit parent `general`/`special`) |
| **USITC Chapter 99 Bulk Export** | `https://hts.usitc.gov/reststop/exportList?from=9903.01&to=9903.02&format=JSON&styles=false` (`JSON`) | `200 OK` (68 KB) | Live Chapter 99 headings for automated weekly diff alerts |
| **openFDA Device Classification** | `https://api.fda.gov/device/classification.json?search=regulation_number:(886.5840+OR+886.5842+OR+886.5844+OR+886.5850)` (`JSON`) | `200 OK` (~1.1s, no key) | Verified Class 1 ophthalmic product codes (`HQG`, `HQZ`, `HQY`, `HOI`) & 510(k) exemptions |
| **Japan Customs Tariff HTML** | `https://www.customs.go.jp/english/tariff/2026_04_01/data/e_{ch2}.htm` (`HTML`) | `200 OK` (~1.2s) | General, WTO MFN, CH EPA (`Free`), RCEP rates |
| **Canada CBSA Tariff XLSX** | `https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/2026/01-99/01-99-2026-3-eng.xlsx` (`XLSX`) | `200 OK` | Full MFN + preferential tariff schedule (2027 menu also published) |
| **FX Rates (Daily Worker Cron)** | `https://open.er-api.com/v6/latest/EUR` (`JSON`, 166 currencies) + `https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml` (`XML`, 29 currencies) | `200 OK` (~100–200ms) | Daily EUR base rates stored in `FX_KV` with ECB cross-check |

### Curated Overlays & Official Broker Bulk Files (Future Expansion)

- **Curated Git JSON (`rules/overlays/`)**:
  - `us-ch99.json`: Effective-dated Chapter 99 duties by origin (`stackMode: "add"` adds to the column 1 rate; `"all_in"` sets the total, as US note 52(k) does for headings such as 9903.05.74), modelled from `modelledFrom`; earlier dates and unloaded origins return unknown. Each value is evidenced in `rules/evidence/tariffs/US.json`.
  - `vat-and-deminimis.json`: 38-country VAT rates, CIF+Duty vs. goods-only valuation base, 3 independent de minimis thresholds (`dutyRelief`, `vatRelief`, `simplifiedEntry`), and checkout buyer IDs (KR PCCC `^P\d{12}$`, DAP consent, B2B VAT/EORI).
- **Do NOT scrape** (verified blocked/dead): Australia ABF web (`403 WAF`), World Bank WITS (`>15s timeout`), legacy EU TEDB HTML form (`404`).
- **Official broker bulk files for Phase 2+**: AU ABF ICS HTTPS files, KR `data.go.kr/en/data/15051179` XLSX, NZ CusMod flat files, NO `toll.no` open data, IL `data.gov.il` customsbook, SG (structurally 0% duty on non-excise goods, GST only).

---

## 5. Security, Anti-Exploitation & Future API Billing

### Day-0 Anonymous Free Tier Protections
- **Zero outbound `fetch()` on request path** — 100% offline RulePack serving + `FX_KV` (immune to upstream amplification/IP bans).
- **Zero-DB hot path** — no D1 reads on `/v1/customs/*` (immune to DB wallet drain).
- **Hard anonymous limits**: `30 req/min` burst, `200 req/day` per IP, `600 req/day` per `/24` IPv4 (`/48` IPv6) subnet, **`20 unique HS6/day` anti-scraping cap**, `16 KB` max body, `5 lines/quote` max, plus a `50,000 req/day` global anonymous circuit breaker.
- **`GET /v1/customs/tariffs/*`, `/countries/*`, `/coverage`**: served from Cloudflare CDN Edge Cache (`Cache-Control: public, s-maxage=3600`).

### Plug-and-Play Billing Boundary (Zero Rewrite Later)
Every route passes through `resolveCaller(req)` in `apps/api/src/middleware/caller.ts`:

```ts
export interface Caller {
  tier: "anonymous" | "internal" | "free_key" | "pro" | "business";
  keyId: string | null;
  customerId: string | null;
  limits: { reqPerMin: number; reqPerDay: number; maxUniqueHs6: number; maxLines: number };
  entitlements: { webhooks: boolean; pdfs: boolean; reconcile: boolean; verticals: string[] };
}
```

- **Day 0**: Recognizes internal Service Binding / `mb_internal_...` (priority lane) and `"anonymous"` (rate-limited pool). Always emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-Ruleset-Version`, `X-Request-Id`.
- **When Enabling Billing**:
  - Callers pass `Authorization: Bearer mb_live_...` on the **exact same URLs**.
  - Validate hashed keys from **Cloudflare KV** (60s Worker isolate cache -> 0ms D1).
  - On `2xx` responses only, `ctx.waitUntil()` writes to **Cloudflare Analytics Engine** + hourly rollup to **Polar.sh / Paddle** (Merchant of Record handling global VAT/GST/US sales tax automatically) or **Stripe Billing Meters**.
  - Same `mb_live_...` key covers both `/v1/customs/*` and future `/v1/shipping/*`.

---

## 6. Storefront Integration

Storefronts configure access to the customs API in their own applications.

1. **Cloudflare Service Binding** (preferred when on the same Cloudflare account) or HTTPS `https://api.muchasbananas.com/v1/customs/*` with an internal key:
   - Bind to service `muchasbananas-api` with entrypoint `CustomsService`. Call `fetch()` on the binding with a fully qualified URL. Cloudflare selects the named entrypoint for binding calls, which use the internal tier.
   - Storefront calls `POST /v1/customs/quote` at cart/checkout (or caches PDP estimates per market/product) and `POST /v1/customs/requirements` before checkout submission & label creation.
2. **Store-side responsibilities**:
   - Save the quote response with the order at checkout so historical orders and refunds can use the original calculation.
   - Populate clean product `originCountry` and net weights on all SKUs (never pass `null` origin for DDP exports).
   - Compare saved quotes with carrier customs invoices in back-office accounting to detect border fee drift (`>2%`).

---

## 7. 4-Phase Build Sequence

- **Phase 1 — Core Engine & Schemas (`apps/api/src/customs/`)**
  - Initialize Bun workspace (`apps/api`, `apps/web`, `rules`, `tools/ingest`), TypeScript, Biome, Vitest.
  - Build Zod 4 schemas (bitemporal RulePack, quote request/response, requirements), integer minor-unit money/FX/`shareOut()`, `quoteLandedCost()`, `evaluateShipmentRequirements()`, `buildCustomsDocuments()`, and `verticals/eyewear.ts`.
  - Seed initial verified `rules/` fixtures (EU, GB, US, JP, CA, SG, CH + 38 VAT/de minimis + openFDA eyewear) and achieve 100% unit test coverage on core math, origin VAT stripping, EU low-value duty and Union handling fee, US Ch.99 stacking, and mixed-origin orders.
- **Phase 2 — Automated Government Ingesters (`tools/ingest/`)**
  - Implement ingesters for EU XI, UKGT, USITC base + Ch.99 `exportList`, openFDA, Japan HTML, Canada CBSA `.xlsx`, and FX/ECB.
  - Add `--dry-run`, Zod schema validation, staleness health check, and GitHub Actions weekly diff-PR workflow.
- **Phase 3 — Unified Cloudflare Worker API + Astro Website (`apps/api` & `apps/web`)**
  - Wire Hono routes (`/v1/customs/*`, `/v1/openapi.json`), `resolveCaller()` middleware + rate/HS6/body limits, CDN edge caching, and daily FX cron (`FX_KV`).
  - Build `apps/web` Astro site with a **clean, pure shadcn/ui** look and feel (Tailwind CSS + React islands + official shadcn/ui components installed via CLI, neutral monochrome palette, hairline borders, crisp typography) for `/`, `/customs`, `/docs` with Scalar, `/pricing`, `/shipping`, `/customs/countries/:iso2`, `/customs/tariffs/:jur/:hs6`, `/customs/compliance/:slug`, `/llms.txt`, `/sitemap.xml`.
  - Deploy to `api.muchasbananas.com` and `muchasbananas.com` with live smoke tests.
- **Phase 4 — Service Binding & API Expansion**
  - Expose the customs API through the `CustomsService` entrypoint for authorized Worker consumers.
  - Add `/v1/shipping/*` and enable Polar/Stripe metered API billing when ready.
