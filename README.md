# Muchas Bananas

Open cross-border commerce APIs — starting with **Customs, Landed Cost & Compliance**, with **Shipping** next — without enterprise gatekeeping or black-box math.

- **Website & Live Playground:** `https://muchasbananas.com`
- **API Base URL:** `https://api.muchasbananas.com/v1`
- **Interactive API Docs:** `https://muchasbananas.com/docs`
- **AI / Agent Index:** `https://muchasbananas.com/llms.txt`

## What It Does

1. **Landed Cost Calculation (`POST /v1/customs/quote`)**
   - Per-line breakdown (`unitNet`, `subtotal`, proportional `discount`, `customsValueNet`, `allocatedShipping`, `duty`, `dutyMethod`, `importTax`, `salesVat`, `unionHandlingFee`, `lineLandedTotal`) and totals (`checkoutTotal`, `dueOnDelivery`, `landedTotal`) using integer minor-unit math.
   - Origin VAT stripping on gross-input exports, MFN vs. preferential FTA rates (for the partner origins stored per tariff entry, only with proof of origin, see below), US Chapter 99 origin surcharges, the EU low-value customs duty and Union handling fee, CIF+Duty import VAT/GST, and 3-way de minimis (duty, VAT, simplified entry).
   - EU low-value duty and Union handling fee: the quote applies them per item when `buyerType` is `B2C` (an approximation of the legal distance-sale test) and takes an optional `euIossImport` flag. Lines charged the low-value duty report `dutyMethod: "eu_low_value_per_item"`; each line reports its share of the fee as `unionHandlingFee`. The rules, their sources, and what the quote does not cover are on the EU guide: https://muchasbananas.com/customs/compliance/eu-2026-low-value-duty.
   - Preferential rates need a proof of origin. With `preferentialOriginProof: true` (the proof travels with the goods, for example the origin declaration on the invoice) the line gets the preferential rate. Unset, the quote charges the MFN rate, returns the range down to the preferential rate in the line's `dutyRange`, and warns `PREFERENCE_PROOF_UNKNOWN`; `false` charges the MFN rate with `PREFERENCE_NOT_CLAIMED`. The flag can also be set per line. `originProof` (per request or per line) names the proof the seller holds: `origin_declaration`, `movement_certificate`, `supplier_declaration` (only the supplier's proof, so no proof travels: MFN with `PREFERENCE_SUPPLIER_PROOF_ONLY`) or `none`; it takes precedence over the flag. Each line whose origin has a preference returns `preference`: whether it applied, under which program, and, where the rule data has it, the origin declaration text with the origin filled in, its conditions, the retrospective route and the citation (all labelled unverified). Questions of origin law no source settles are returned as `ORIGIN_RULE_OPEN_QUESTION`, not decided.
   - Transport costs: `shippingToEntry` is the part of `shipping` up to the place where the goods enter the destination's customs territory. Where the customs value includes transport only up to that place (EU), the duty base uses it; without it the quote charges duty on the whole shipping charge and warns `CUSTOMS_VALUE_TRANSPORT_UNSTATED`. For Switzerland the import VAT base adds the carrier charges stated as `carrierBrokerage.contractual`, or warns `IMPORT_VAT_RELATED_COSTS_UNSTATED`; the rule and its source are on https://muchasbananas.com/customs/calculation/ch.
   - Regional rates: `destination.region` (ISO 3166-2, for example `ON`) selects a regional rate where the destination's rate on import depends on the buyer's region (Canadian HST). Without it the quote charges the federal rate and warns `REGIONAL_RATE_REGION_MISSING`. How the quote applies Canadian GST/HST, including to prescription eyewear (`verticalAttrs.isPrescription`), is on https://muchasbananas.com/customs/countries/ca.
   - Exact duty inputs: duties that depend on weight, volume, alcohol strength, supplementary units or the national code take optional line inputs (`netWeightGrams`, `grossWeightGrams`, `volumeLitres`, `alcoholByVolumePct`, `supplementaryUnits`, `nationalCode`). `GET /v1/customs/inputs?code=…&to=…` lists the ones a code needs. A missing input gives a `dutyRange` or an unknown duty with `INPUT_REQUIRED`; a measure the engine cannot evaluate gives `DUTY_NOT_EVALUATED`.
   - Every response includes `trace[]` naming the rules and source URLs it used, and `unknowns[]` for what it could not determine.
   - For EU imports under IOSS, `importTax` is zero and VAT on the sale is reported as `salesVat`, collected at checkout under DDP and DAP and never due on delivery. Lines the quote cannot treat as IOSS keep import VAT, with a warning; the eligibility rules it applies are on the EU guide (https://muchasbananas.com/customs/compliance/eu-2026-low-value-duty).
   - For GB low-value consignments, `importTax` is zero and UK VAT on the sale is reported as `salesVat` in the same way. The request field `gbSellerVatRegistered` says whether the seller is registered for UK VAT; if it is not, or the request does not say, `unknowns[]` carries `GB_SELLER_VAT_REGISTRATION_REQUIRED`. The research behind it is in `docs/research/uk-low-value-consignments.md`.
   - Every `trace[]` step, and every `unknowns[]` entry that states legal rules, has `verification: "unverified"` until claim-level evidence exists. `collection.assumptions` lists facts the collection split depends on that the request does not establish.
   - A quote that needs an exchange rate missing from the FX table returns HTTP 400 `unsupported_currency`.
   - VAT/GST uses the destination's standard rate unless a cited goods-rate rule (`rules/goods-rates`) covers the line. A reduced rate that applies to every import of the goods is applied; one that depends on a condition the request does not establish is not, and the quote returns a `REDUCED_VAT_RATE_CONDITIONAL` warning. For goods no rule covers, where the destination has reduced rates for imported goods and VAT is charged, it returns a `REDUCED_VAT_RATE_NOT_EVALUATED` warning naming them.

2. **Shipment Requirements & Compliance (`POST /v1/customs/requirements`)**
   - Returns required buyer checkout fields (e.g., KR PCCC, DAP consent, B2B VAT/EORI), carrier/EDI hints, required paperwork (Commercial Invoice, CN23, Origin Declaration vs. EUR.1), and pre-ship blockers.
   - Pluggable `VerticalPack` interface — starting with **`eyewear`** (optical HS classification, openFDA-verified Class 1 codes `HQG`/`HQZ`/`HQY`, US FDA 21 CFR 801.410 Drop Ball checklists, EU MDR Class I checklists).

3. **Normalized Government Tariffs & Country Guides (`GET /v1/customs/tariffs/:jurisdiction/:hs`, `/v1/customs/countries/:iso2`, `/v1/customs/inputs`, `/v1/customs/coverage`)**
   - One JSON schema for tariff data from EU TARIC, UK Global Tariff, USITC HTS, Japan Customs, Canada CBSA, Singapore, and Switzerland, plus 38-country VAT & de minimis metadata.
   - Current tariff coverage is small: each jurisdiction file in `rules/tariffs/` holds 4–6 HS6 entries (mostly eyewear and optical goods, plus a T-shirt and a phone code). For any other HS6 code, `GET /v1/customs/tariffs/:jurisdiction/:hs` returns HTTP 404 with `error: "tariff_not_found"`. In a quote, a line gets a `MISSING_TARIFF_CELL` warning in `unknowns[]` only when all of these hold: the quote is cross-border (origin and destination differ and are not both in the EU), the destination has a loaded tariff schedule, and the line is not in a parcel within the destination's duty de minimis. The line then has `dutyMethod: "unknown"` and zero duty, except a line charged the EU low-value duty, which keeps `dutyMethod: "eu_low_value_per_item"` and its share of that duty. Domestic and intra-EU quotes (`dutyMethod: "domestic"`) and de minimis lines are never checked against the tariff data. A destination without a tariff schedule gets `UNSUPPORTED_TARIFF_JURISDICTION` instead.

4. **Unified Shipping (`POST /v1/shipping/*` — Planned)**
   - Carrier rates, label creation, customs EDI, and tracking under the same API, docs, and `mb_live_...` API key.

## Repository Layout

This repository holds everything: the quote engine behind the API, the website, the rule data and its evidence. Both https://api.muchasbananas.com and https://muchasbananas.com deploy from `main`.

```text
muchasbananas/
├── apps/
│   ├── api/            # Cloudflare Worker: the quote engine, https://api.muchasbananas.com/v1/*
│   ├── ingest-worker/  # Tariff ingest Worker (defined, not deployed yet)
│   └── web/            # Astro site, API docs and evidence viewer: https://muchasbananas.com
├── rules/              # Tariff, VAT, de minimis and goods-rate data, citations and evidence
├── tools/
│   ├── evidence/       # Evidence capture and the evidence viewer checks
│   └── ingest/         # Government feed ingesters
├── scripts/            # Version checks, quote regression, raw archive
├── docs/               # Design, research, analysis and operations notes
└── DESIGN.md           # Architecture, data sources and contracts
```

The website renders the engine's own modules (the warning registry and the evidence modules in `apps/api/src/customs`) and the same `rules/` the API serves, so the site and the API cannot drift apart.

## Development

```sh
bun install --frozen-lockfile
bun run test              # unit tests: API, ingest, scripts
bun run typecheck
bun run lint
bun run check:evidence    # the evidence checks (AGENTS.md)
bun run --cwd apps/web build
bun run test:viewer       # after the build: evidence viewer in a browser
bun run check:versions    # version bumps (VERSIONING.md)
```

## Contributing

Report a wrong fact with the correction issue template, or send a pull request. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[GNU Affero General Public License v3.0 only](./LICENSE) (`AGPL-3.0-only`). If you run a modified version of this software as a network service, the AGPL requires you to offer its users the corresponding source code. The rule data cites government sources; the archived source documents under `rules/evidence/snapshots` remain the publishers' works.
