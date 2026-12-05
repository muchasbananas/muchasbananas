# UK low-value consignments (£135): VAT at the point of sale, the duty relief, and carriers

Research for issue #34. All sources were accessed on 2026-12-05. Quotes are copied from the live pages, with whitespace normalised. Legislation is quoted from legislation.gov.uk, which prints amendment markers such as `[F7` and `]` and runs paragraph letters into the text, as in "(a)they". Those markers are kept. "[…]" marks an omission between two quoted passages. SHA-256 hashes are given for legislation.gov.uk pages and the downloaded Reliefs document; a second fetch of the same legislation.gov.uk page gave the same hash. GOV.UK and parliament.uk pages are not hashed: GOV.UK embeds per-request tokens, so two fetches of the same page differ byte for byte (checked on 2026-12-05), and a hash would not let anyone reproduce the check. The scope is goods sent from outside the UK to Great Britain. Northern Ireland follows different rules and is out of scope.

This note does not change the GB country page. The page still shows no VAT relief for GB (`deMinimis.vatRelief` is null). Issue #22 will verify the page and should add the claims listed in [What the GB page will need](#what-the-gb-page-will-need).

## Summary

1. **VAT.** Goods in a consignment with an intrinsic value of £135 or less are treated as supplied in the UK when a business sells them and the sale involves importing them. No VAT is charged on the importation.[^1][^2] The seller charges UK VAT at the point of sale and must register for it. Non-UK sellers have no registration threshold.[^4][^6] If an online marketplace facilitates the sale, the marketplace is the deemed supplier.[^3] If the customer is UK VAT-registered and gives the seller its VAT number, the customer accounts for the VAT under a reverse charge.[^5][^6][^7]
2. **Exclusions.** The rule does not apply in these cases:
   - Consignments that contain any excise goods.[^1]
   - Consignments for which an overseas postal operator has an agreement with HMRC to pay the import VAT.[^1] HMRC names Jersey and Guernsey consignments under the Import VAT Accounting Scheme.[^6]
   - Sales by someone not in business, including gifts.[^1][^7] Gifts worth £39 or less are free of VAT.[^10]
3. **Customs duty.** There is full relief from import duty for consignments with an intrinsic value of £135 or less. It is a relief that the declarant claims on the declaration, not a zero rate. Alcohol, tobacco, and perfumes and toilet waters are excluded.[^11][^12] The government plans to abolish the relief. Clauses 62 to 67 of the Finance Bill (Bill 173, 2026-27) do this. The Bill is in Committee stage and is **not law**. It would take effect on a day that the Treasury appoints by regulations, which HMRC says will be "by October 2028 at the latest".[^14][^15]
4. **Carriers and DDP without a UK VAT registration.** No official source describes a way for a carrier to pay the VAT on a £135-or-less B2C consignment for a seller who is not registered. By statute, no import VAT is chargeable on these goods. HMRC's declaration rules say that "no VAT is due" at the border for business-to-customer goods from outside the UK into GB.[^2][^12] The VAT is supply VAT that the seller owes. The only statutory route back to border VAT is an agreement between HMRC and an *overseas postal operator*.[^1] The sources say nothing about whether a carrier must refuse such a parcel, or what happens to it.
5. **Above £135.** Normal import VAT and customs duty rules apply at importation. The delivery company collects them.[^6][^10] The sources describe the buyer paying the carrier. They do not mention Incoterms or DDP.

## 1. The VAT rule

### 1.1 Where the supply takes place, and no VAT on import

VATA 1994 s 7(5B), in the version in force on 5 December 2026:[^1]

> "(5B)Goods whose place of supply is not determined under any of the preceding provisions of this section shall be treated as supplied in the United Kingdom where— (a)they are supplied by a person in the course or furtherance of a business carried on by that person; (b)the supply involves the goods being imported; (c)the intrinsic value of the consignment of which the goods are part is not more than £135; and (d)the consignment of which the goods are part— (i)does not contain goods of a class or description subject to any duty of excise whether or not those goods are in fact chargeable with that duty, and whether or not that duty has been paid on the goods; and (ii)is not a consignment in relation to which a postal operator established outside the United Kingdom has an obligation under an agreement with the Commissioners to pay any import VAT that is chargeable on the importation of that consignment into the United Kingdom.]"

VATA 1994 s 37(A1):[^2]

> "[F2(A1)No VAT is chargeable on the importation of goods to which section 7(5B) applies.]"

Both provisions were inserted by the Taxation (Post-transition Period) Act 2020, Sch 3, paras 4 and 7. They have been fully in force since 31 December 2020.[^1][^16] S.I. 2020/1642 reg 9 appointed the day for the provisions not already in force:[^17]

> "9. The day appointed for the coming into force of the provisions of the Taxation (Post-transition Period) Act 2020, so far as not already in force, is IP completion day, other than paragraph 7(3) of Schedule 2." HMRC says that the rules apply to sales with a time of supply of 1 January 2021 or later.[^7]

Notes on scope:

- **B2C and B2B.** Section 7(5B) does not depend on who the customer is. It covers any supply "by a person in the course or furtherance of a business". The customer type matters only for who accounts for the VAT (see 1.3).
- **"Consignment" and "intrinsic value".** The VAT provisions use both terms but do not define them. HMRC's guidance defines them as follows:[^6]

  > "The £135 limit applies to the value of a total consignment that is imported, not the separate value of individual items that are in a consignment."

  > "The seller must work out the consignment value of the goods by deciding their ‘intrinsic value’, this is the price the goods were sold for, not including: any transport or insurance costs, unless they are included in the price and not separately shown on the invoice any other identifiable taxes and charges"

  > "Unless sent individually, the seller must add the individual values of all items in a consignment together to get the total value of the consignment."

  > "If a seller makes changes to the value of the consignment so that its total value goes above £135 they may be liable for import VAT and Customs Duty, and have to adjust the VAT already accounted for at the point of sale."

- **Splitting orders.** The VAT provisions contain no anti-splitting rule. The customs duty relief has one. HMRC's declaration guidance says consignments "must not be inappropriately split" (see 2.1). The Reliefs document counts "goods within all consignments that are sent to the recipient within a series".[^11][^12] HMRC applies the VAT test per consignment as shipped: "To determine the correct VAT treatment you will need to know whether the goods are to be packaged and sent singularly to the customer or as part of a consignment with other goods."[^7]

### 1.2 Who accounts for the VAT: the seller

HMRC guidance, "VAT and overseas goods sold directly to customers in the UK":[^6]

> "The seller must charge and account for VAT at the point of sale, unless the consignment is a business to business sale and the customer has given them their UK VAT registration number."

> "To charge and account for VAT the seller will need to: know the precise nature of the goods to find out the correct rate of VAT to charge register for VAT — sellers that are already registered for VAT do not need to re-register"

HMRC guidance, "Charging VAT on goods sold direct to customers in the UK" (last updated 30 January 2026):[^8]

> "If the total value of consignment is £135 or less you must charge and account for VAT."

VAT is charged at the rate that applies to the goods. The HMRC quote above requires the seller to "know the precise nature of the goods to find out the correct rate of VAT to charge".[^6] A non-UK seller is liable to register from its first taxable supply. VATA 1994 Sch 1A para 1:[^4]

> "1(1)A person becomes liable to be registered under this Schedule at any time if conditions A to D are met."

> "(2)Condition A is that— (a)the person makes taxable supplies, or (b)there are reasonable grounds for believing that the person will make taxable supplies in the period of 30 days then beginning. (3)Condition B is that those supplies (or any of them) are or will be made in the course or furtherance of a business carried on by the person. (4)Condition C is that the person has no business establishment, or other fixed establishment, in the United Kingdom in relation to any business carried on by the person. (5)Condition D is that the person is not registered under this Act."

Exception for zero-rated goods. HMRC says that an overseas seller whose sales are all zero-rated "should register by post using a VAT1 form and apply for exemption from registration".[^8]

### 1.3 Online marketplaces and B2B reverse charge

**Online marketplace (deemed supplier).** VATA 1994 s 5A(1)–(3):[^3]

> "(1)This section applies where— (a)a person (“P”) makes a taxable supply of goods in the course or furtherance of a business to another person (“R”), (b)that supply is facilitated by an online marketplace, and [F2(c)one of the following applies— (i)the imported consignment condition is met, or (ii)the supply of goods to R does not involve those goods being imported, but P is established outside the United Kingdom.]"

> "(2)For the purposes of this Act— (a)P is to be treated as having supplied the goods to the operator of the online marketplace, and (b)the operator is to be treated as having supplied the goods to R in the course or furtherance of a business carried on by the operator. (3)The imported consignment condition is met where— (a)the supply of the goods to R involves those goods being imported, (b)the intrinsic value of the consignment of which the goods are part is not more than £135, and (c)the consignment of which the goods are part— (i)does not contain excepted goods, and (ii)is not a consignment in relation to which a postal operator established outside the United Kingdom has an obligation under an agreement with the Commissioners to pay any import VAT that is chargeable on the importation of that consignment into the United Kingdom."

> "(4)For the purposes of subsection (3)(c)(i), “excepted goods” means goods of a class or description subject to any duty of excise whether or not those goods are in fact chargeable with that duty, and whether or not that duty has been paid on the goods."

The quote engine models direct sales only. A sale through a marketplace is outside its scope (see [Uncertain or open](#uncertain-or-open)).

**B2B reverse charge.** VATA 1994 s 7AA(1)–(2):[^5]

> "(1)This section applies where— (a)goods are supplied by a person (“A”) to another person (“B”), (b)B is registered under this Act, (c)the supply involves the goods being imported, (d)the intrinsic value of the consignment of which the goods are part is not more than £135, and (e)the consignment of which the goods are part— (i)does not contain goods of a class or description subject to any duty of excise whether or not those goods are in fact chargeable with that duty, and whether or not that duty has been paid on the goods, and (ii)is not a consignment in relation to which a postal operator established outside the United Kingdom has an obligation under an agreement with the Commissioners to pay any import VAT that is chargeable on the importation of that consignment into the United Kingdom."

The reverse charge therefore carries the same two exclusions as s 7(5B): excise goods and postal-operator agreements. The engine relies on s 7AA(1)(e)(i) to keep a possible excise consignment on import VAT for B2B buyers too.

> "(2)This Act has effect as if, instead of there being a supply of the goods by A to B— (a)there were a supply of the goods by B in the course of furtherance of a business carried on by B, and (b)that supply were a taxable supply."

HMRC makes the reverse charge depend on the customer giving its number:[^6][^7]

> "The seller will not need to charge and account for VAT if the customer gives them their VAT registration number."

> "Sellers do not have to register for VAT if they only sell goods that are outside the UK at the point of sale to UK VAT-registered businesses."

> "If a business recipient of the goods is not VAT registered or does not provide the seller with a valid UK VAT registration number for its business at the time of purchase then the online marketplace or direct seller should treat the supply as a business to consumer, rather than business to business, sale, and account for VAT accordingly."

### 1.4 Exclusions

| Exclusion | Source | Quote |
|---|---|---|
| Excise goods anywhere in the consignment | VATA s 7(5B)(d)(i)[^1] | "(i)does not contain goods of a class or description subject to any duty of excise whether or not those goods are in fact chargeable with that duty, and whether or not that duty has been paid on the goods" |
| Consignments covered by an overseas postal operator's import-VAT agreement | VATA s 7(5B)(d)(ii)[^1]; HMRC[^6] | "These rules will also not apply to consignments of goods from Jersey and Guernsey, if VAT is collected and paid to HMRC under the Import VAT Accounting Scheme." |
| Non-business sales, including gifts | VATA s 7(5B)(a)[^1]; HMRC[^7] | "Sales made by persons who are not in business are outside the scope of these measures. This includes gifts and consignments sent from consumer to consumer." |
| Gifts of £39 or less (no import VAT) | GOV.UK[^10] | "VAT is not charged on goods that are gifts worth £39 or less." |
| B2B where the customer gives a UK VAT number | VATA s 7AA[^5]; HMRC[^6] | see 1.3 |

HMRC's summary of the excluded consignments:[^7]

> "The new arrangements mean that import VAT will no longer be collected on consignments not exceeding £135, except for the following types of consignment, which are outside the scope of the new arrangements: non-commercial consignments, such as gifts (gift relief for consignments valued up to £39 will remain) consignments containing any goods that are subject to an excise duty consignments from Jersey and Guernsey that are covered by the Import VAT Accounting Scheme"

## 2. Customs duty

### 2.1 The low-value relief today

The Treasury grants import duty reliefs by regulations under the Taxation (Cross-border Trade) Act 2018, s 19(1):[^13]

> "(1)The Treasury may by regulations make provision for full or partial relief from a liability to import duty."

The regulations (S.I. 2020/1431) incorporate the "UK Reliefs document".[^16] Section 5 of that document (version 1.8, dated 12 February 2025, in force from 14 February 2025 according to GOV.UK) states:[^11]

> "Full relief from import duty is available in respect of goods of negligible value imported into the United Kingdom within one or more consignments."

> "the intrinsic value of the goods must not exceed £135. For the purposes of this £135 limit, account should be taken of: goods within all consignments that are sent to the recipient within a series consignments addressed to a single person and consignments jointly addressed to that person and one or more other persons"

> "(for commercial goods) the price of the goods themselves when sold for export to the UK, excluding: transport and insurance costs, unless they are included in the price and not separately indicated on the invoice any other taxes and charges identifiable by the customs authorities from any relevant document(s)"

> "The following goods are not eligible for this relief: alcoholic products tobacco or tobacco products perfumes and toilet waters"

**Relief, not "no duty".** The relief is claimed on a customs declaration with Additional Procedure Code C07. Using the code is a formal declaration that the conditions are met. HMRC's CDS guidance:[^12]

> "This Additional Procedure Code only grants relief from customs duty."

> "The total intrinsic value limit of £135 applies to the whole consignment of goods intended for a single recipient. Consignments with an intrinsic value exceeding £135 must not be inappropriately split to fall below this limit."

> "Excise goods are not permitted under this Additional Procedure Code."

Note that the duty relief excludes perfumes and toilet waters, but the VAT rule does not. The VAT rule excludes only excise goods (1.4).

### 2.2 The announced removal (2026 to 2029): not enacted

HMRC policy paper "Reforming the customs treatment of low value imports into the UK" (updated 28 October 2026):[^14]

> "This measure reforms the customs treatment of LVIs by removing relief from import duty for goods valued at £135 or less, as set out in Section 5 of the United Kingdom Customs Tariff: Reliefs from Import Duty document, and allowing HMRC and HM Treasury to introduce a new set of customs arrangements for these goods."

> "At Tax Update Day 2026, the government announced a 6-month acceleration to the low value import reform timetable, from March 2029 to October 2028 at the latest."

> "The measure will come into force on a day appointed by the Treasury in regulations made by October 2028 at the latest."

The clauses are in the Finance Bill (Bill 173, 2026-27, as introduced on 4 November 2026). Clause 66 is headed "Consignments containing goods of negligible value: abolition of relief".[^15]

> "(1) Section 5 of the UK Reliefs document (consignments containing goods of negligible value) ceases to have effect."

> "67 Commencement of sections 62 to 66 (1) Sections 62 to 66 come into force on such day as the Treasury may by regulations made by statutory instrument appoint."

**Status on 5 December 2026.** The Parliament Bills API lists the Finance Bill (bill 4316) at "Committee stage", with `isAct: false` (last updated 2026-12-04). The Bill has not received Royal Assent, and no commencement regulations exist. The £135 duty relief is in force today, and there is no enacted end date. The Bill does not amend the VAT rule in VATA s 7(5B) or s 37(A1). A text search of the Bill for "7(5B)" and "section 7AA" found nothing.

## 3. Carriers and DDP when the seller has no UK VAT registration

What the official sources say:

1. **No import VAT is chargeable on these goods.** This holds whether or not the seller is registered (s 37(A1)).[^2] The VAT liability is supply VAT, and the seller owes it (s 7(5B), Sch 1A).[^1][^4]
2. **HMRC's declaration rules show no VAT at the border for B2C goods from outside the UK into GB of £135 or less.** The C07 table for "Business to Customer" and "RoW - GB" reads:[^12]

   > "Where 1RV is declared in DE 1/11, in addition to C07, no VAT is due"

   HMRC's 2020 policy paper says:[^7]

   > "Although these arrangements will mean that for many consignments not exceeding £135 in value there will no longer be any VAT to collect at the border, customs declarations will still be required for non-fiscal purposes."
3. **The only statutory route back to border VAT is a postal-operator agreement with HMRC.** Section 7(5B)(d)(ii) takes a consignment out of the rule when "a postal operator established outside the United Kingdom has an obligation under an agreement with the Commissioners to pay any import VAT".[^1] HMRC names one such case, the Jersey and Guernsey Import VAT Accounting Scheme.[^6] The seller cannot opt into this. It depends on an agreement between HMRC and the overseas postal operator. No source describes an equivalent for express carriers.
4. **What the sources do not say.** No HMRC guidance found says any of the following:
   - that a carrier may pay or account for the VAT on such a consignment for an unregistered seller
   - that the carrier must refuse or return the parcel
   - what happens at the border when the seller is not registered

   The sources are silent on these points. They state only that the seller "must charge and account for VAT at the point of sale" and must "register for VAT".[^6] The quote engine therefore does not model border collection as a fallback.

## 4. Consignments above £135

HMRC:[^6][^8]

> "Normal VAT and customs rules will apply on importation of the goods into Great Britain from outside the UK or into Northern Ireland from outside the UK and EU."

> "If the total value of the consignment is more than £135, normal import VAT and customs rules will apply."

GOV.UK, "Tax and customs for goods sent from abroad":[^10]

> "You will have to pay VAT to the delivery company either before the goods are delivered or when you collect them."

> "You’ll be contacted by Royal Mail, Parcelforce or the courier company if you need to pay any VAT, duty or delivery charges to receive your goods."

These sources confirm that import VAT and duty are collected at importation, through the delivery company. They describe the recipient paying. They do not mention Incoterms or a seller paying under DDP. That a carrier can collect the charges from the seller under a DDP contract is commercial practice. It is not stated in an official source.

## Uncertain or open

- **Version of the UK Reliefs document.** legislation.gov.uk shows S.I. 2020/1431 reg 2 defining the UK Reliefs document by reference to "1.6, dated 9th November 2023" (an amendment made by S.I. 2023/1202), and lists no outstanding effects. GOV.UK publishes version 1.8, dated 12 February 2025, "entry into force on 14 February 2025". Section 5 is quoted from version 1.8. The amending instrument that would make version 1.8 the legal reference was not found. Section 5 of version 1.6 was not compared.
- **Section number in the CDS guidance.** HMRC's C07 page cites "UK Reliefs Document Section 6". The Reliefs document and the Finance Bill both put the negligible-value relief in Section 5. The C07 reference appears to be wrong.
- **B2B in the C07 table.** For "Business to Business" "RoW-GB", the CDS table says "VAT may be postponed by declaring the importers VAT number in DE 3/40 at header level. Otherwise, VAT payable prior to release". That reads as if import VAT applies to B2B consignments of £135 or less. This conflicts with VATA s 37(A1) and s 7AA, under which no import VAT is chargeable and the business customer reverse-charges. The engine follows the statute and HMRC's VAT guidance.
- **Delivery charges in the VAT base.** The engine charges point-of-sale VAT on the goods plus the shipping charged to the customer, at the rate on the goods. HMRC VAT Notice 700/24 s 2.2 supports this when the contract requires delivery to the customer:[^18] "The important test is whether delivery is included in the contract. You’re making a single supply of delivered goods if, under the contract, you must deliver the goods to a place specified by the customer." and "The position is not affected by whether the charge for delivery is separately itemised or invoiced to the customer. In either case there is a single supply of delivered goods for which the VAT liability is based on the liability of those goods." The request does not say whether the contract requires delivery; the engine assumes it does (true of a DDP or DAP sale to the buyer's address) and says so in the trace. VATA s 19(2)[^9] only sets the value as the consideration; it does not by itself decide whether delivery is part of the supply.
- **Contractual brokerage under DDP.** On the IOSS path, contractual brokerage the seller charges at checkout under DDP is in the sales VAT base (Directive 2006/112/EC, Art. 78(b)). On the GB path the engine includes it too, as part of the consideration the customer pays for the delivered goods (VATA s 19(2) with Notice 700/24 s 2.2). No UK source specific to brokerage charges was found, so this inclusion is unverified and the trace says so.
- **Exchange rate for the £135 test.** The engine converts the consignment value to GBP with the rule pack's FX snapshot (`rules/fx-fallback.json`), not with the rate HMRC prescribes. No source on which rate applies to the point-of-sale VAT test was fetched. HMRC's C07 guidance says CDS converts the declared value "using the exchange rate in place at the time of the declaration" for the duty relief. Near the threshold, a quote in another currency can fall on the other side of £135 from the declaration.
- **Buyer VAT number.** The engine checks only the format of `buyerIdsProvided.vat_number`, against the GB pattern in the rule data. It does not check that the number is registered. HMRC tells the seller to "Confirm it is correct — use the check a VAT number online service."[^8] The GB pattern itself is flagged by the claims audit (it rejects a bare 9-digit number, which HMRC accepts).
- **Excise goods.** The engine has no excise mapping. Like the EU IOSS logic, it treats HS chapters 22 and 24 as possible excise goods. Goods subject to other UK excise duties (for example vaping products) are not detected.
- **Duty relief exclusions in the engine.** The existing duty de minimis step applies the £135 GB threshold to all goods. It does not exclude alcohol, tobacco, or perfumes and toilet waters (Reliefs document s 5.4). This is a separate defect, not fixed here.
- **Marketplace sales, postal-operator agreements, Northern Ireland.** The engine assumes the following, and states each assumption in the trace:
  - the sale is direct (no online marketplace)
  - no overseas postal-operator agreement covers the consignment
  - the destination is Great Britain
- **Carrier behaviour without registration.** Official sources are silent (section 3). The sources support only two statements: the seller must register and charge VAT, and no import VAT is chargeable. Anything beyond that would be speculation.
- **Finance Bill amendments.** Clause numbers are from the Bill as introduced. Committee amendments (papers dated 26 November to 1 December 2026) were not reviewed for changes to clauses 62 to 67.

## What the GB page will need

For #22: the GB data has `deMinimis.vatRelief: null`, which the 2026-12-05 claims audit marks as contradicted. The page will need:

- a claim that no import VAT is charged on consignments of £135 or less (s 37(A1) with s 7(5B)), with VAT due at the point of sale instead
- claims for the exclusions: excise goods (s 7(5B)(d)(i)), postal-operator agreements (s 7(5B)(d)(ii)) and non-business supplies (s 7(5B)(a))
- the B2B reverse charge (s 7AA)
- a correction of the duty relief claim's citation to Reliefs document s 5, and the s 5.4 exclusions (alcohol, tobacco, perfumes and toilet waters)
- a note that the removal of the duty relief has not been enacted (Finance Bill 2026-27 clauses 66 and 67)

## References

[^1]: Value Added Tax Act 1994, s 7(5B) (inserted by Taxation (Post-transition Period) Act 2020, Sch 3 para 4(2)), up to date with all changes known to be in force on or before 5 December 2026 <https://www.legislation.gov.uk/ukpga/1994/23/section/7> accessed 5 December 2026. SHA-256 2f79080acfec3ef7f85936eb3810a36feb03e5a59a1e6f58e1186e8a76447b23.
[^2]: Value Added Tax Act 1994, s 37(A1) (inserted by Taxation (Post-transition Period) Act 2020, Sch 3 para 7(3)), up to date to 2 December 2026 <https://www.legislation.gov.uk/ukpga/1994/23/section/37> accessed 5 December 2026. SHA-256 9eee2a942500dd17dc85d1d614afbb83a43f04fc8cfd5748ebf1515c7fd11d81.
[^3]: Value Added Tax Act 1994, s 5A(1)–(3), up to date to 2 December 2026 <https://www.legislation.gov.uk/ukpga/1994/23/section/5A> accessed 5 December 2026. SHA-256 2879a4fc91c43d9dead539e334decb87c8a397523fb582d8091aa95efcccc478.
[^4]: Value Added Tax Act 1994, Sch 1A para 1, up to date to 1 December 2026 <https://www.legislation.gov.uk/ukpga/1994/23/schedule/1A> accessed 5 December 2026. SHA-256 8e99f27d4c6d4dcf28c8d6aa68aa3b26c02a1e382ae19f8fccf8380dbc193547.
[^5]: Value Added Tax Act 1994, s 7AA(1)–(2), up to date to 2 December 2026 <https://www.legislation.gov.uk/ukpga/1994/23/section/7AA> accessed 5 December 2026. SHA-256 5e9fa15607f37a840386f6cbff519bc1fb3517e9001222b9aaec74e7d405ab88.
[^6]: HM Revenue & Customs, 'VAT and overseas goods sold directly to customers in the UK' (GOV.UK, last updated 13 May 2022), sections "Overview" and "Goods that are outside the UK at the point of sale" <https://www.gov.uk/guidance/vat-and-overseas-goods-sold-directly-to-customers-in-the-uk> accessed 5 December 2026.
[^7]: HM Revenue & Customs, 'Changes to VAT treatment of overseas goods sold to customers from 1 January 2021' (GOV.UK policy paper, last updated 3 December 2020), sections "Outline of the changes", "Business to business sales", "Non-business sales" and "Import VAT liability and exceptions to the new rules" <https://www.gov.uk/government/publications/changes-to-vat-treatment-of-overseas-goods-sold-to-customers-from-1-january-2021/changes-to-vat-treatment-of-overseas-goods-sold-to-customers-from-1-january-2021> accessed 5 December 2026.
[^8]: HM Revenue & Customs, 'Charging VAT on goods sold direct to customers in the UK' (GOV.UK, last updated 30 January 2026), sections "Consignments valued at £135 or less", "Consignments valued more than £135" and "Zero-rated and exempt sales" <https://www.gov.uk/guidance/charging-vat-on-goods-sold-direct-to-customers-in-the-uk> accessed 5 December 2026.
[^9]: Value Added Tax Act 1994, s 19(2), up to date to 5 December 2026 <https://www.legislation.gov.uk/ukpga/1994/23/section/19> accessed 5 December 2026. SHA-256 86a5d5d8a7f4ae6e28a14a3872bf996e5d362085f5dd7916912fac1a962f122b.
[^10]: GOV.UK, 'Tax and customs for goods sent from abroad: Tax and duty' <https://www.gov.uk/goods-sent-from-abroad/tax-and-duty> accessed 5 December 2026.
[^11]: HM Revenue & Customs and HM Treasury, 'United Kingdom Customs Tariff: Reliefs from Import Duty', version 1.8 dated 12 February 2025, s 5.1, 5.3 and 5.4 <https://assets.publishing.service.gov.uk/media/689468bd039176aec5e896a3/Reliefs_main_1.8.docx>, listed at <https://www.gov.uk/government/publications/reference-documents-for-the-customs-reliefs-from-a-liability-to-import-duty-and-miscellaneous-amendments-eu-exit-regulations-2020> accessed 5 December 2026. SHA-256 of the .docx ecb3a1263dfdad807c384f836c2ad77ca37d6762d34ce3937e842c1a2d49ba4c.
[^12]: HM Revenue & Customs, 'Appendix 2A: Additional Procedure Code C-series' (CDS Declaration Completion Instructions), APC C07 <https://www.gov.uk/government/publications/appendix-2-de-111-additional-procedure-codes-of-the-customs-declaration-service-cds/additional-procedure-code-c-series-appendix-2a> accessed 5 December 2026.
[^13]: Taxation (Cross-border Trade) Act 2018, s 19(1), up to date to 4 December 2026 <https://www.legislation.gov.uk/ukpga/2018/22/section/19> accessed 5 December 2026. SHA-256 6be290f25bbc3431bd6e2c017e0ed8bd5b915776561423ea1f42f7c709c364e2.
[^14]: HM Revenue & Customs, 'Reforming the customs treatment of low value imports into the UK' (GOV.UK policy paper, updated 28 October 2026), sections "General description of the measure", "Background to the measure" and "Operative date" <https://www.gov.uk/government/publications/reforming-customs-rules-for-low-value-imports/reforming-the-customs-treatment-of-low-value-imports-into-the-uk> accessed 5 December 2026.
[^15]: Finance Bill HC Bill (2026-27) 173 (as introduced 4 November 2026), cls 66 and 67 <https://publications.parliament.uk/pa/bills/cbill/59-02/0173/260173.html> accessed 5 December 2026 (read in a browser session; the site serves a bot challenge to plain HTTP clients). Bill status: UK Parliament, 'Finance Bill' (bill 4316) <https://bills.parliament.uk/bills/4316> accessed 5 December 2026, via the Bills API (`currentStage`: "Committee stage", `isAct`: false).
[^16]: Taxation (Post-transition Period) Act 2020, Sch 3 paras 4, 5 and 7 <https://www.legislation.gov.uk/ukpga/2020/26/schedule/3> accessed 5 December 2026, SHA-256 0a28692b22098b555c59d2b1edac1c8ea142fc1da1010b4e75a338b592659c9c; Customs (Reliefs from a Liability to Import Duty and Miscellaneous Amendments) (EU Exit) Regulations 2020, SI 2020/1431, reg 2(1) <https://www.legislation.gov.uk/uksi/2020/1431/regulation/2> accessed 5 December 2026, SHA-256 89ed945886c8c0bfa2a0aa4a1b20cb9f4197be1f0b76ba2c2579339110bb08f7.
[^17]: Finance Act 2016, Section 126 (Appointed Day), the Taxation (Cross-border Trade) Act 2018 (Appointed Day No. 8, Transition and Saving Provisions) and the Taxation (Post-transition Period) Act 2020 (Appointed Day No. 1) (EU Exit) Regulations 2020, SI 2020/1642, reg 9 <https://www.legislation.gov.uk/uksi/2020/1642/regulation/9> accessed 5 December 2026. SHA-256 af358031d4ff37fec39815688eeaed33be14c71336cd4a71e04bff558b893d4f.
[^18]: HM Revenue & Customs, 'Postage, delivery and direct marketing (VAT Notice 700/24)' (GOV.UK, last updated 30 September 2022), s 2.2 <https://www.gov.uk/guidance/vat-on-postage-delivery-and-direct-marketing-notice-70024> accessed 5 December 2026.
