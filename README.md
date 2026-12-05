# Muchas Bananas

Open cross-border commerce APIs — starting with **Customs, Landed Cost & Compliance**, with **Shipping** next — without enterprise gatekeeping or black-box math.

- **Website & Live Playground:** `https://muchasbananas.com`
- **API Base URL:** `https://api.muchasbananas.com/v1`
- **Interactive API Docs:** `https://muchasbananas.com/docs`
- **AI / Agent Index:** `https://muchasbananas.com/llms.txt`

## What It Does

1. **Landed Cost Calculation (`POST /v1/customs/quote`)**
   - Exact per-line breakdown (`unitNet`, `subtotal`, proportional `discount`, `customsValueNet`, `allocatedShipping`, `duty`, `dutyMethod`, `importTax`, `unionHandlingFee`, `lineLandedTotal`) and totals (`checkoutTotal`, `dueOnDelivery`, `landedTotal`) using integer minor-unit math.
   - Origin VAT stripping on gross-input exports, MFN vs. preferential FTA rates (for the partner origins stored per tariff entry), US Chapter 99 origin surcharges, EU €3-per-item low-value duty (B2C distance sales ≤ €150, 1 July 2026 – 1 July 2028) and €2-per-item Union handling fee (B2C distance sales, from 1 November 2026), CIF+Duty import VAT/GST, and 3-way de minimis (duty, VAT, simplified entry).
   - EU low-value rule as implemented: an item is goods sharing tariff classification, description and origin (Delegated Reg. (EU) 2015/2446 Art. 1(61), added by Delegated Reg. (EU) 2026/1022). Each item in a B2C consignment ≤ €150 pays €3 duty (Council Reg. (EU) 2026/382 Art. 2), except non-IOSS goods that take a preferential rate; pass the optional `euIossImport` boolean to say whether the import uses IOSS. B2B imports pay the normal tariff. The €2 Union handling fee applies per item to B2C distance sales of any value (Reg. (EU) 2026/2108 Art. 20(2); Delegated Reg. (EU) 2026/2152 Art. 1). Lines charged the €3 duty report `dutyMethod: "eu_low_value_per_item"`.
   - Every response includes `trace[]` citing official government source URLs + `readDate`, and explicit `unknowns[]` instead of silently guessing missing rules.

2. **Shipment Requirements & Compliance (`POST /v1/customs/requirements`)**
   - Returns required buyer checkout fields (e.g., KR PCCC, DAP consent, B2B VAT/EORI), carrier/EDI hints, required paperwork (Commercial Invoice, CN23, Origin Declaration vs. EUR.1), and pre-ship blockers.
   - Pluggable `VerticalPack` interface — starting with **`eyewear`** (optical HS classification, openFDA-verified Class 1 codes `HQG`/`HQZ`/`HQY`, US FDA 21 CFR 801.410 Drop Ball checklists, EU MDR Class I checklists).

3. **Normalized Government Tariffs & Country Guides (`GET /v1/customs/tariffs/:jurisdiction/:hs`, `/v1/customs/countries/:iso2`, `/v1/customs/coverage`)**
   - One JSON schema for tariff data from EU TARIC, UK Global Tariff, USITC HTS, Japan Customs, Canada CBSA, Singapore, and Switzerland, plus 38-country VAT & de minimis metadata.
   - Current tariff coverage is small: each jurisdiction file in `rules/tariffs/` holds 4–6 HS6 entries (mostly eyewear and optical goods, plus a T-shirt and a phone code). Any other HS6 code returns an explicit `unknowns[]` entry, not a rate.

4. **Unified Shipping (`POST /v1/shipping/*` — Planned)**
   - Carrier rates, label creation, customs EDI, and tracking under the same API, docs, and `mb_live_...` API key.

## Repository Layout

```text
muchasbananas/
├── apps/
│   ├── api/          # Cloudflare Worker → https://api.muchasbananas.com/v1/*
│   └── web/          # Astro site & Scalar docs → https://muchasbananas.com/*
├── rules/            # Bitemporal tariff, VAT, de minimis & vertical RulePacks
└── tools/ingest/     # Automated government feed ingesters → diff PRs
```

## Architecture & Build Plan

See [DESIGN.md](./DESIGN.md) for the complete architecture, verified government data sources, JSON contracts, legal boundaries, anti-exploitation limits, billing readiness, and 4-phase implementation plan.

## License

MIT — see [LICENSE](./LICENSE).
