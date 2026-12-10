# Proof of preferential origin for spectacles shipped from Switzerland

Research for engine release 0.6.0 (per-line `originProof` and the `preference` line output). Access date for every source: 2026-12-10. This document is not gated (AGENTS.md checklist item 8): its quotes were copied from fetched copies of the sources, and the key quotes (App I art 6(1)(p) and its footnote, the ex Chapter 90 row, arts 7(7), 18(1)(b) and 18(6)) were checked again against those copies; no archived copy is kept in the repository. The engine output built on it is labelled `verification: "unverified"`.

Facts assumed: a seller in Switzerland ships prescription spectacles (CN 9004 90) and sunglasses (CN 9004 10). **Case A**: spectacles assembled in Switzerland from edged lenses (9001 50) made in an EU member state (EU origin) and frames (9003) from China, Italy or elsewhere. **Case B**: complete spectacles made in an EU member state (EU origin), imported into Switzerland (released for free circulation there) and sold unaltered from Switzerland.

Sections A to C below are the full research notes, with verbatim quotes, pinpoints, URLs and versions. This summary cites them by section.

## Summary

| Route | Duty if the proof travels | Proof and who makes it out | What decides it | Engine |
|---|---|---|---|---|
| A to EU | 0 % (MFN 2.9 %) | Origin declaration on the invoice by the Swiss exporter ("… of CH preferential origin"), or EUR.1 | List rule for ex Chapter 90 is met (heading change, or materials ≤ 50 % of ex-works price), but origin fails if the work is only "simple assembly" (art 6(1)(p)), which no source defines | `eu-ch-origin-proof`; `ORIGIN_RULE_OPEN_QUESTION` |
| A to GB | 0 % (MFN 2 %) | Same declaration under the UK–CH protocol; EU lenses count as originating (art 7(1), Annex VIII), no cumulation statement needed | Same list rule and the same open question | `gb-ch-origin-proof`; `ORIGIN_RULE_OPEN_QUESTION` |
| B to EU | 0 % (TARIC measure SWITZ 1007, MFN 2.9 %) | Origin declaration by the Swiss exporter stating **EU** origin, based on the supplier's proof (BAZG R-30 para 4.1); returned goods relief (UCC art 203) is another route | Goods unaltered in Switzerland (art 14(1)); they retain EU origin (art 7(7)) | `eu-reimport-from-ch-origin-proof` |
| B to GB | MFN 2 % (author's reading) | None available: TCA statement needs an exporter located in a Party (TCA art 38(c)); UK–CH proofs cover products originating in a Party | Release for free circulation in Switzerland ends customs supervision (TCA art 52) | `gb-eu-via-ch`: MFN, `dutyRange` to 0 %, conditions named |
| A to US | 12.5 % all-in (9903.05.74) | n/a | US origin is non-preferential (substantial transformation); Swiss assembly may leave EU origin under US rules | uses `originCountry` |
| B to US | 10 % all-in (9903.05.39) | n/a | Origin, not the country shipped from (note 52(a)) | uses `originCountry`; tested |
| B to CA | MFN 5 % (author's reading) | CETA declaration by an EU exporter only | Goods must stay under customs control in a third country (CETA Protocol art 14(1)) | `ca-eu-via-ch`; CETA rate now keyed by `EU` (was DE and IT only) |
| A to CA | Free (SLT) if 90.04 rule met | Canada–EFTA declaration | Change of chapter, or of heading within Chapter 90 with non-originating Chapter 90 materials ≤ 50 % | not modelled beyond the tariff rate |

### Which EU–CH rules apply in 2026

Only the revised rules of Appendix I to the PEM Convention (Decision No 1/2023, OJ L 2024/390). Protocol 3 (Decision No 2/2021 of the EU–CH Joint Committee, OJ L 404/1) applies the Convention "as last amended"; the transitional rules applied until the amended Convention entered into force on 1 January 2025; the old Appendix I applied in parallel until 31 December 2025 (Decision No 2/2024, art 42(1)); the Swiss customs authority states that from 1 January 2026 only the revised rules apply (section A, Q1). Section C, open question 2, notes that consolidated Protocol 3 art 2(1) still names the transitional rules as an alternative; art 2(2) of Decision No 2/2021 limits them to the period until the amended Convention entered into force, so this summary follows section A.

### Proof

- Origin declaration text (Annex III): "The exporter of the products covered by this document (customs authorisation No …) declares that, except where otherwise clearly indicated, these products are of … preferential origin." Footnote: "Origin of products to be indicated." The engine fills in `CH` or `EU`; the indication format is the author's choice.
- Any exporter up to EUR 6,000 per consignment of originating products (art 18(1)(b); CHF 10,300 for Swiss exporters per BAZG); above that an approved exporter (art 19(1)). Valid ten months (art 23(1)).
- Retrospective declaration: allowed "on condition that it is presented in the importing Contracting Party within two years after the importation" (art 18(6)); same rule in the UK–CH protocol (art 18(6)). Repayment: EU UCC arts 116(1)(a), 117(1), within three years (art 121(1)(a)); UK SI 2018/1248 regs 50, 55, within three years (reg 59(1)(a)), CDS or form C285. The two-year window for the proof is the binding limit.

### Open questions (returned as unknowns, never decided)

1. Whether fitting lenses into frames is "simple assembly of parts of articles to constitute a complete article" (PEM App I art 6(1)(p); UK–CH art 6(1)(p)). The Convention says "Explanatory notes including a definition of “simple assembly” will be established by the Contracting Parties"; none were found. If it is simple assembly, art 7(2) gives the origin of the party with the highest value of originating materials. How non-originating frames count under art 7(2) is also unclear.
2. Whether the EU waives the "CUMULATION APPLIED WITH" statement for imports from Switzerland: stated only by the Swiss customs authority (section A, Q4c). The engine names the waiver for GB only, where the protocol footnote states it.
3. For the US, whether Swiss assembly changes non-preferential origin. Not modelled; the request's `originCountry` decides.

### Engine mapping

- Request: `originProof` per line and per request (`origin_declaration`, `movement_certificate`, `supplier_declaration`, `none`). `preferentialOriginProof` keeps working (`true` = a proof of unnamed kind).
- Response: `lines[].preference` with status, reason, program, origin, rate, the proof stated, and from `rules/calculation/<JUR>.json` (`origin_proof` rules): the declaration text with the origin filled in, conditions (goods-specific ones only for those goods), the retrospective route, citation and source URL, and open questions.
- New warnings: `PREFERENCE_SUPPLIER_PROOF_ONLY`, `PREFERENCE_PROOF_NOT_ACCEPTED`, `ORIGIN_RULE_OPEN_QUESTION`, and the `PREFERENCE_INDIRECT_SHIPMENT` variant that states the agreement's conditions.

---

## A. EU–Switzerland (PEM Convention)


Research date / access date for every source below: **2026-12-10**.
Method: primary sources only. EUR-Lex HTML fetched with curl and converted to text. BAZG PDFs fetched and converted with pdftotext. Every quote was copied from the fetched text and checked against PDF page boundaries (no quote crosses a page break). Where a source could not be fetched, this file says so.

Not fetched: **fedlex.admin.ch** (SR 0.632.401 and SR 0.946.31). The site is rendered with JavaScript, and WebFetch returned only the notice "site requires a JavaScript-capable browser". The Swiss text of Protocol 3 is therefore quoted from the BAZG R-30 reproduction ("Protokoll Nr. 3 Schweiz-EU", Stand 1.1.2025).

Abbreviations:
- **App. I** = Appendix I to the PEM Convention as replaced by Decision No 1/2023 (the "revised rules" or "2023 rules").
- **DEC 1/2023** = Decision No 1/2023 of the PEM Joint Committee, OJ L, 2024/390, 19.2.2024. URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:22024D0390 (ELI http://data.europa.eu/eli/dec/2024/390/oj). This is the original OJ text. I found no later amendment to the list rules quoted here, apart from the Article 42 and Article 8(1a) insertions made by Decision 2/2024 (below).

---

### Q1. Which origin rules apply EU–CH in 2026?

**Answer.** From 1 January 2026 only the **revised PEM rules** apply in EU–CH trade (App. I and the relevant parts of App. II of the Convention as amended by DEC 1/2023). Protocol 3 brings them in through its dynamic reference.
- The bilateral "Transitional rules" (Appendix A to Protocol 3) stopped applying when the Convention amendment entered into force on **1 Jan 2025**.
- The old (2013) App. I could be applied in parallel only **until 31 Dec 2025** (new App. I Art. 42(1), inserted by PEM JC Decision 2/2024).
- Permeability (diagonal cumulation with materials that obtained origin under the old rules) continues in limited form. BAZG reports that the parties agreed to continue it retroactively from 1.1.2026. For CN 9004 assembled from EU lenses this is irrelevant, because the lenses would carry revised-rules EU origin.

### 1a. The EU–CH Joint Committee decision that replaced Protocol 3
- Source: Decision No 2/2021 of the EU-Switzerland Joint Committee of 12 August 2021 amending the Agreement ... by replacing Protocol 3 [2021/1859], **OJ L 404, 15.11.2021, p. 1**. URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:22021D1859. Language: EN.
- Art. 2 of the Decision: "This Decision shall enter into force on the date of its adoption. / It shall apply from 1 September 2021." (The signature line reads "Done at Brussels, 31 August 2021", while the title gives 12 August 2021. Both appear in the OJ text.)
- Protocol 3 (Annex), **Art. 1(1)**: "For the purpose of implementing the Agreement, Appendix I and the relevant provisions of Appendix II to the Regional Convention on pan-Euro-Mediterranean preferential rules of origin (1) ('the Convention'), as last amended and published in the Official Journal of the European Union, shall apply."
- Protocol 3 **Art. 1(3)**: "Notwithstanding Articles 16(5) and 21(3) of Appendix I to the Convention, where cumulation involves only EFTA States, the Faroe Islands, the European Union, the Republic of Turkey, the participants in the Stabilisation and Association Process, the Republic of Moldova, Georgia and Ukraine, the proof of origin may be a movement certificate EUR.1 or an origin declaration."
- Protocol 3 **Art. 2(1)**: "Notwithstanding Article 1 of this Protocol, for the purpose of implementing the Agreement, products which acquire preferential origin in accordance with the alternative applicable rules of origin set out in Appendix A to this Protocol ('Transitional rules') shall also be considered as originating in the European Union or in Switzerland."
- Protocol 3 **Art. 2(2)**: "The Transitional rules shall apply until the amendment of the Convention on which the Transitional rules are based enters into force."
- Recital (7): "the new protocol should include a dynamic reference to the Convention, so as to refer always to the latest version of the Convention in force,"
- Version: the BAZG reproduction of Protocol 3 (see 1d) carries "Stand: 1.1.2025" and has the same Articles 1–5. I found **no later EU–CH Joint Committee decision** amending Protocol 3 that was published in the OJ.
  - Council Decision (EU) 2024/2957 of 21 November 2024 (OJ L, 2024/2957, 29.11.2024) set the EU position for a draft JC decision on "permeability between the ... Convention and the Transitional rules of origin" (amending Art. 8 of Appendix A). URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32024D2957. Its Art. 2: "This Decision shall enter into force on the date of its adoption and shall expire on 31 December 2025."
  - I could not verify whether the JC adopted that decision or under what OJ reference. In any case it concerned Appendix A (Transitional rules), which no longer applies in 2026.

### 1b. The Convention amendment and its entry into force
- DEC 1/2023 (OJ L, 2024/390, 19.2.2024), **Art. 1(2)**: "The amendments to the Convention shall enter into force on 1 January 2025." (URL above.)
- Council Decision 2024/2957 recital (8), describing the EU–CH position: "As regards the Swiss Confederation (‘Switzerland’), Protocol 3 to the Agreement was replaced by a new Protocol 3 by Decision No 2/2021 of the EU-Switzerland Joint Committee (5). The Transitional rules are set out in Appendix A to that new Protocol 3."

### 1c. The 2025 parallel period and its end
- Source: Decision No 2/2024 of the PEM Joint Committee of 12 December 2024 amending Decision No 1/2023 ... [2025/17], **OJ L, 2025/17, 9.1.2025**. URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:22025D0017. Its Art. 1(2): "The amendments to Decision No 1/2023 shall enter into force on 1 January 2025."
- New **App. I Art. 42(1)**: "Appendix I to the Convention as published in OJ L 54, 26.2.2013, p. 4, shall be applicable between the Contracting Parties to the Convention until 31 December 2025 in parallel with this Appendix."
- **Art. 42(2)**: "Proofs of origin issued or made out before 1 January 2025 in accordance with the rules for optional application to the Convention pending the conclusion and entry into force of the amendment of the Convention (the “Transitional rules of origin”) and submitted after that date, within their validity period, shall be accepted for preferential treatment at importation for goods which, on 1 January 2025, are either in transit or placed under a special procedure under customs control. Those goods may be used for cumulation as provided for in Article 7."
- **Art. 42(5)**: "Proofs of origin issued or made out before 1 January 2026 in accordance with paragraph 1 or in accordance with the rules of origin contained in the protocols preceding the Convention and submitted after that date, within their validity period, shall be accepted for preferential treatment at importation for goods which, on 1 January 2026, are either in transit or placed under a special procedure under customs control. In cases of belated presentation of such proofs, Article 23(2) and (3) shall apply."
- **Art. 42(9)**: "The movement certificates EUR.1 issued in accordance with this Appendix shall include the statement in English “REVISED RULES” in box 7. That statement shall also be added at the end of the text of the origin declaration made out in accordance with this Appendix. That statement shall be included in the proofs of origin until 31 December 2025."
- New **App. I Art. 8(1a)** (permeability, same Decision): "The cumulation provided for in Article 7 may be applied for goods classified under Chapters 1, 3, 16 (for processed fishery products) and 25 to 97 of the Harmonised System that have obtained originating status by the application of the rules of origin under Article 42(1) and the relevant provisions of Appendix II as well as by the application of the rules of origin included in the protocols ... preceding the Convention provided that materials and products are originating in the Contracting Parties for which cumulation is possible, as notified in the “Commission notice ...”, as last published in the Official Journal of the European Union. / This paragraph shall apply for the period provided in Article 31(1) to goods covered by the proofs of origin mentioned in Article 42(4) and (5)." (The two "..." mark omissions of the notice's long title and part of the protocol title. Everything else is verbatim.)

### 1d. Swiss official confirmation (BAZG)
- BAZG web page "Ursprungsregeln revidiertes PEM-Übereinkommen", https://www.bazg.admin.ch/de/revidiertes-pem-uebereinkommen (DE):
  - "Das revidierte PEM-Übereinkommen trat am 1. Januar 2025 in Kraft und fand automatisch in allen Freihandelsabkommen (FHA) Anwendung, welche eine sog. «dynamische Referenz» auf das PEM-Übereinkommen enthalten"
  - "Gleichzeitig konnten in einer Übergangsphase vom 1.1.2025 bis am 31.12.2025 die alten Ursprungsregeln alternativ angewendet werden. Ab dem 1.1.2026 sind ausschliesslich die Ursprungsregeln des revidierten PEM-Übereinkommens anwendbar, wenn ein FHA eine dynamische Referenz auf das PEM-Übereinkommen enthält." The list that follows includes "Schweiz – EU (1.1.2026)".
  - (Author's translation) "The revised PEM Convention entered into force on 1 January 2025 and applied automatically in all FTAs containing a so-called 'dynamic reference' to the PEM Convention ... At the same time, during a transitional phase from 1.1.2025 to 31.12.2025, the old rules of origin could be applied as an alternative. From 1.1.2026 only the rules of origin of the revised PEM Convention apply where an FTA contains a dynamic reference ... Switzerland – EU (1.1.2026)".
- BAZG Zirkular R-30 No. 071-16.1 Euromed, "Revidiertes PEM-Übereinkommen – Definitive Anwendung ab 1.1.2026" (Bern, 5.12.2025; amended 27.1.2026, 9.2.2026, 13.5.2026, 29.6.2026). URL: https://www.bazg.admin.ch/dam/de/sd-web/XF7b9GP5AvQu/zirkular%20rpem%C3%BC_ab%201.1.2026_de_final.pdf. Page 1 note: "Auf Initiative der EU hin haben sich die Vertragsparteien deshalb darauf geei-nigt, die unter Ziffer 2.2 erwähnte Durchlässigkeit rückwirkend auf den 1.1.2026 wei-terzuführen." (Author's translation: "At the EU's initiative the Contracting Parties therefore agreed to continue the permeability mentioned in point 2.2 retroactively to 1.1.2026.") Caution: the PDF still shows tracked-change residues (old and new wording run together in 2.2–2.2.2). Read that section with care.
- BAZG "Protokoll Nr. 3 Schweiz-EU" (R-30, Stand 1.1.2025), https://www.bazg.admin.ch/dam/de/sd-web/fqLQFJpoM87D/4_4_eu_revpem_de.pdf, p. 1, Art. 1 Ziff. 1: "Für die Zwecke des Abkommens sind Anlage I und die einschlägigen Bestimmungen der Anlage II zum Regionalen Übereinkommen über Pan-Europa-Mittelmeer-Präferenzursprungsregeln1 (im Folgenden "Übereinkommen") in ihrer neuesten und im Amtsblatt der Europäischen Union veröffentlichten Fassung anwendbar." (Same content as EN Art. 1(1) above.)

---

### Q2. List rule for 9004 (with 9001 and 9003 for context) and Case A

### 2a. The list rule (Annex II to App. I, DEC 1/2023)
There is **no specific row for 9001 (except 9001 50), 9003 or 9004**. They fall under the residual "ex Chapter 90" row. Verbatim from the EUR-Lex HTML (column (1) | (2) | (3)):

> **ex Chapter 90** | Optical, photographic, cinematographic, measuring, checking, precision, medical or surgical instruments and apparatus; parts and accessories thereof; except for: | Manufacture from materials of any heading, except that of the product
> or
> Manufacture in which the value of all the materials used does not exceed 50 % of the ex-works price of the product

> **9001 50** | Spectacle lenses of other materials than glass | Manufacture from materials of any heading, except that of the product
> or
> Manufacture in which one of the following operations is made:
> — surfacing of the semi-finished lens into a finished ophthalmic lens with optical corrective power meant to be mounted on a pair of spectacles
> — coating of the lens through appropriate treatments to improve vision and ensure protection of the wearer
> or
> Manufacture in which the value of all the materials used does not exceed 50 % of the ex-works price of the product

Pinpoint: DEC 1/2023, Annex, Appendix I, Annex II ("List of working or processing required to be carried out on non-originating materials in order that the product manufactured can obtain originating status"), rows "ex Chapter 90" and "9001 50". URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:22024D0390.

Interpretive provisions (same source):
- Annex I, **Note 2.4**: "Where two alternative rules are set out in column (3), separated by “or”, it is at the choice of the exporter which one to use."
- Annex I, **Note 3.2**: "Pursuant to Article 6 of Title II of Appendix I, the working or processing carried out must go beyond the list of operations mentioned in that Article. If it does not, the goods shall not qualify for the granting of the benefit of preferential tariff treatment, even if the conditions set out in the list below are met."
- **App. I Art. 1(o)**: "“value of materials” means the customs value at the time of importation of the non-originating materials used, or, if this is not known and cannot be ascertained, the first ascertainable price paid for the materials in the exporting Contracting Party. Where the value of the originating materials used needs to be established, this point shall be applied mutatis mutandis."
- **App. I Art. 1(k)**: "“maximum content of non-originating materials” means the maximum content of non-originating materials which is permitted in order to consider a manufacture as working or processing sufficient to confer originating status on the product. ..."
- **App. I Art. 1(f)**: "“ex-works price” means the price paid for the product ex works to the manufacturer in the Contracting Party in whose undertaking the last working or processing is carried out, provided that the price includes the value of all the materials used and all other costs related to its production, minus any internal taxes which are, or may be, repaid when the product obtained is exported. ..."
- **App. I Art. 4(2)**: "If a product which has acquired originating status in a Contracting Party in accordance with paragraph 1 is used as a material in the manufacture of another product, no account shall be taken of the non-originating materials which may have been used in its manufacture."

### 2b. Tolerance (App. I Art. 5)
- **Art. 5(1)**: "By way of derogation from Article 4 and subject to paragraphs 2 and 3 of this Article, non-originating materials which, according to the conditions set out in the list in Annex II, are not to be used in the manufacture of a given product may nevertheless be used, provided that their total net weight or value assessed for the product does not exceed: ... (b) 15 % of the ex-works price of the product for products other than those covered by point (a)."
- **Art. 5(2)**: "Paragraph 1 of this Article shall not allow to exceed any of the percentages for the maximum content of non-originating materials as specified in the rules laid down in the list in Annex II."

### 2c. Cumulation (App. I Art. 7(1), 8(1))
- **Art. 7(1)**: "Without prejudice to Article 2, products shall be considered as originating in the exporting Contracting Party when exported to another Contracting Party if they are obtained there, incorporating materials originating in any other Contracting Party provided that the working or processing carried out in the exporting Contracting Party goes beyond the operations referred to in Article 6. It shall not be necessary for such materials to have undergone sufficient working or processing."
- **Art. 8(1)**: "The cumulation provided for in Article 7 may be applied only provided that: (a) a preferential trade agreement in accordance with Article XXIV of the General Agreement on Tariffs and Trade 1994 (GATT) is applicable between the Contracting Parties involved in the acquisition of the originating status and the Contracting Party of destination; and (b) goods have acquired originating status by the application of rules of origin identical to those given in this Convention."

### 2d. Case A as written in the law (author's reading, labelled)
- **Classification**: complete glasses go to 9004. Materials are edged lenses (9001 50) and frames (9003 11/19). Both headings differ from 9004.
- **CTH option**: "Manufacture from materials of any heading, except that of the product". On its face this is met whatever the origin of the frames (China, Italy, other), because no 9004 material is used. Author's reading: the CTH test does not need cumulation, the tolerance or a MaxNOM calculation.
- **MaxNOM 50 % option** (alternative): only *non-originating* materials count (Art. 1(o)). EU-originating lenses count as originating under Art. 7(1). The EU is a Contracting Party, and the EU–CH FTA satisfies Art. 8(1)(a) when the destination is the EU. Italian frames count as originating only if the Swiss assembler holds a proof of EU preferential origin for them. Chinese frames are non-originating, at customs value (or first ascertainable price).
- **The real constraint is Art. 6** (insufficient operations, see Q3). Under Art. 6(1) and Note 3.2 the list rule is irrelevant if the operation counts as "simple assembly". Art. 7(1) cumulation likewise requires processing "beyond the operations referred to in Article 6".
- **Tolerance (Art. 5)**: not needed for the CTH route. It would matter only if some material of heading 9004 itself were used.

---

### Q3. Insufficient working or processing; Art. 7(2) fallback

### 3a. The list (App. I Art. 6, DEC 1/2023)
- **Art. 6(1)** (chapeau): "Without prejudice to paragraph 2 of this Article, the following operations shall be considered as insufficient working or processing to confer the status of originating products, whether or not the requirements of Article 4 are satisfied:"
- Selected points, verbatim:
  - "(e) simple painting and polishing operations;"
  - "(i) sharpening, simple grinding or simple cutting;"
  - "(j) sifting, screening, sorting, classifying, grading, matching (including the making-up of sets of articles);"
  - "(k) simple placing in bottles, cans, flasks, bags, cases, boxes, fixing on cards or boards and all other simple packaging operations;"
  - "(l) affixing or printing marks, labels, logos and other like distinguishing signs on products or their packaging;"
  - "(p) simple assembly (1) of parts of articles to constitute a complete article or disassembly of products into parts;"
  - "(r) a combination of two or more operations specified in points (a) to (q)."
- **Art. 6(2)**: "All the operations carried out in the exporting Contracting Party on a given product shall be taken into account when determining whether the working or processing undergone by that product is to be regarded as insufficient within the meaning of paragraph 1."
- **Footnote (1) to Art. 6(1)(p)**: "Explanatory notes including a definition of “simple assembly” will be established by the Contracting Parties."
  - Swiss version (BAZG Protokoll Nr. 3 PDF, footnote 2), DE: "Die Vertragsparteien erstellen Erläuterungen, die eine Bestimmung des Begriffs „einfaches Zusammenfügen“ umfas-". The sentence continues past the line break, so it is quoted only up to there.
- **Result of my search**: I found **no** PEM explanatory note defining "simple assembly" on EUR-Lex, the TAXUD PEM page or BAZG. The Convention therefore contains **no binding definition of "simple"** today.
  - The DG TAXUD "Guidance – Revised PEM rules of origin" (V1.0, 26 March 2025) says nothing on "simple". URL: https://taxation-customs.ec.europa.eu/document/download/720d8a85-52a8-4d7c-8b0b-751d92153a1d_en?filename=Guidance-Revised-PEM-rules-of-origin.pdf
  - The transitional rules (Appendix A, Decision 2/2021) Art. 6(1)(p) also read only "simple assembly of parts of articles to constitute a complete article or disassembly of products into parts;" with no definition.
- **Context only, not applicable to PEM**: a definition from a *different* agreement (EU–UK TCA). DG TAXUD, "EU-UK Trade and Cooperation Agreement – Guidance on 'Insufficient production'", Brussels, 19 July 2021. URL: https://taxation-customs.ec.europa.eu/document/download/7181686a-10d5-4673-b3f4-90e08d5beb6d_en
  - TCA Art. ORIG.7(2) as reproduced on p. 2: "2. For the purposes of paragraph 1, operations shall be considered simple if neither special skills nor machines, apparatus or equipment especially produced or installed are needed for carrying out those operations."
  - p. 12: "It is important to note that, using special skills, machines, apparatus or tools are in themselves not enough for the operation to go beyond “simple” operations." and "These special skills, machines, apparatus or tools are “needed” to obtain the product as it is, i.e. for the product to obtain its characteristics or properties."
  - This wording is **not** in the PEM Convention. Cite it only as an indication of how DG TAXUD reads "simple" in other EU agreements.

### 3b. What happens if only Art. 6 operations are performed (App. I Art. 7(2))
- **Art. 7(2)** (verbatim, DEC 1/2023): "Where the working or processing carried out in the exporting Contracting Party does not go beyond the operations referred to in Article 6, the product obtained by incorporating materials originating in any other Contracting Party, shall be considered as originating in the exporting Contracting Party only where the value added there is greater than the value of the materials used originating in more than one other Contracting Party. If this is not so, the product obtained shall be considered as originating in the Contracting Party which accounts for the highest value of originating materials used in the manufacture in the exporting Contracting Party."
- **Art. 1(n)**: "“value added” shall be taken to be the ex-works price of the product minus the customs value of each of the materials incorporated which originate in the other Contracting Parties with which cumulation is applicable or, where the customs value is not known or cannot be ascertained, the first ascertainable price paid for the materials in the exporting Contracting Party;"
- **Wording discrepancy.** DG TAXUD's paraphrase (Guidance V1.0, p. 10) reads differently: "shall be considered as originating in the exporting party only where the value added there, is greater than the value of the materials used originating in any of the other Contracting Parties. If this is not so, the product obtained shall be considered as originating in the Contracting Party which accounts for the highest value of originating materials used in the manufacture in the exporting party (Article 7(2))."
- **Art. 7(6)**: "For the purposes of cumulation within the meaning of paragraphs 3 to 5 of this Article, the originating products shall be considered as originating in the exporting Contracting Party only if the working or processing undergone there goes beyond the operations referred to in Article 6."

### 3c. Is fitting edged lenses into frames "simple assembly"? (ambiguity stated, not resolved)
- **Not defined in the PEM law.** Footnote (1) defers the definition to explanatory notes that the Contracting Parties "will" establish. I found none in force.
- What the text supports (author's reading, labelled): fitting includes centring and axis alignment to a prescription, and may need edging or bevel adjustment and frame heating. Whether that is "simple" turns on facts the law leaves undefined. Lens edging/surfacing is *not* in the Case A facts, because the lenses arrive already edged.
- If the operation **is** simple assembly:
  - (i) Case A glasses get no CH origin through the CTH rule (Art. 6(1) "whether or not the requirements of Article 4 are satisfied").
  - (ii) Under Art. 7(2), CH origin is possible only if CH value added exceeds the value of materials originating in other Contracting Parties. Otherwise origin goes to the Party with the highest value of originating materials, which is likely the EU if the lenses are EU-originating.
  - (iii) Art. 7(2) speaks of "the product obtained by incorporating materials originating in any other Contracting Party". It does not say how non-originating (Chinese) frames are treated within that calculation. Whether a product that also contains non-originating parts can get "EU origin" under the second sentence is **not addressed** in the text.
  - (iv) If EU origin results, the export from CH to the EU raises the Case B question (EU-originating goods entering the EU from CH; see Q5).

---

### Q4. Proof of origin

### 4a. Who may make out an origin declaration (App. I Art. 17–19, DEC 1/2023)
- **Art. 17(1)**: "Products originating in one of the Contracting Parties shall, on importation into other Contracting Parties, benefit from the provisions of the relevant Agreements upon submission of one of the following proofs of origin: (a) a movement certificate EUR.1, a specimen of which appears in Annex IV to this Appendix; (b) in the cases specified in Article 18(1), a declaration, subsequently referred to as the “origin declaration” given by the exporter on an invoice, a delivery note or any other commercial document which describes the products concerned in sufficient detail to enable them to be identified; the text of the origin declaration appears in Annex III to this Appendix."
- **Art. 18(1)**: "An origin declaration as referred to in Article 17(1) (b) may be made out: (a) by an approved exporter within the meaning of Article 19, or (b) by any exporter for any consignment consisting of one or more packages containing originating products the total value of which does not exceed EUR 6 000."
- **Art. 18(4)**: "An origin declaration shall be made out by the exporter by typing, stamping or printing on the invoice, the delivery note or another commercial document, the declaration, the text of which appears in Annex III to this Appendix, using one of the linguistic versions set out in that Annex and in accordance with the national law of the exporting Contracting Party. If the declaration is handwritten, it shall be written in ink in printed characters."
- **Art. 18(5)**: "Origin declarations shall bear the original signature of the exporter in manuscript. However, an approved exporter within the meaning of Article 19 shall not be required to sign such declarations, provided that he gives the customs authorities of the exporting Contracting Party a written undertaking that he accepts full responsibility for any origin declaration which identifies him as if it had been signed in manuscript by him."
- **Art. 19(1)**: "The customs authorities of the exporting Contracting Party may, subject to national requirements, authorise any exporter established in that Contracting Party (the “approved exporter”), to make out origin declarations irrespective of the value of the products concerned."
- **Art. 30(1)**: "For the purposes of application of Article 18(1) (b) and Article 27(3) in cases where products are invoiced in a currency other than euro, amounts in the national currencies of the Contracting Parties equivalent to the amounts expressed in euro shall be fixed annually by each of the Contracting Parties concerned."
- **CHF equivalent (BAZG)**: "Ausfuhr – Erläuterungen und Verfahrensbestimmungen" (R-30, Stand 27.4.2026), Ziff. 2.2.1, p. 10. URL: https://bazg.admin.ch/dam/bazg/de/dokumente/verfahren-betrieb/grundlagen-und-wirtschaftsmassnahmen/ursprung-und-fha/r-30/1_4_ausfuhr.pdf
  - Verbatim (the PDF line breaks and the stray full stop are reproduced as printed): "Anstelle der WVB kann eine Ursprungserklärung ausgefertigt werden, sofern der Gesamtwert (Preis ab Werk) der in der betreffenden Sendung enthaltenen Ur-sprungserzeugnisse. Fr. 10'300.-- nicht überschreitet."
  - (Author's translation) "Instead of the EUR.1, an origin declaration may be made out provided the total value (ex-works price) of the originating products in the consignment does not exceed CHF 10,300."
  - The BAZG "Wertgrenzen in Fremdwährung und CHF in den Präferenzregelungen" (01.10.2026) shows "EU / UE EUR 6.000 6.000 6.000" for 2024/2025/2026. URL: https://www.bazg.admin.ch/dam/en/sd-web/dg6DP6t3xr5b/Wertgrenzen%201.1.2026%20viersprachig.pdf
  - Art. 30(2) (verbatim): "A consignment shall benefit from Article 18(1) (b) or Article 27(3) by reference to the currency in which the invoice is drawn up, according to the amount fixed by the Contracting Party concerned."

### 4b. Declaration text (Annex III to App. I, English version)
"The exporter of the products covered by this document (customs authorisation No … (3 7 11 16 20 26 30 36 40 46 50 56 60)) declares that, except where otherwise clearly indicated, these products are of … (4 8 12 17 21 27 31 37 41 47 51 57 61) preferential origin."
"… (Place and date) …"
"(Signature of the exporter, in addition the name of the person signing the declaration has to be indicated in clear script)"

The bracketed numbers are footnote references as rendered in the EUR-Lex HTML. The corresponding footnotes, verbatim:
- "When the origin declaration is made out by an approved exporter, the authorisation number of the approved exporter must be entered in this space. When the origin declaration is not made out by an approved exporter, the words in brackets shall be omitted or the space left blank."
- "Origin of products to be indicated. When the origin declaration relates in whole or in part, to products originating in Ceuta and Melilla, the exporter must clearly indicate them in the document on which the declaration is made out, by means of the symbol “CM”."
- "Those indications may be omitted if the information is contained in the document itself."
- "In cases where the exporter is not required to sign, the exemption of signature also implies the exemption of the name of the signatory."

BAZG also publishes the German text "ab 1.1.2026": Ursprungsnachweise – Gemeinsame Bestimmungen (Stand 1.10.2026), Ziff. 2.3, p. 12. URL: https://bazg.admin.ch/dam/bazg/de/dokumente/verfahren-betrieb/grundlagen-und-wirtschaftsmassnahmen/ursprung-und-fha/r-30/1_6_2.pdf. The "REVISED RULES" suffix was required only until 31.12.2025 (Art. 42(9), quoted in Q1).

### 4c. Cumulation wording
- **App. I Art. 8(3)**: "The proof of origin should include the statement in English “CUMULATION APPLIED WITH (name of the country/countries in English)” when products obtained the originating status in the exporting Contracting Party by application of cumulation of origin in accordance with Article 7."
- **Art. 8(4)**: "Contracting Parties may decide, for the products exported to them that obtained the originating status in the exporting Contracting Party by application of cumulation of origin in accordance with Article 7, to waive the obligation of including on the proof of origin the statement referred to in paragraph 3 of this Article."
- BAZG Zirkular (above), Ziff. 2.2.3, p. 4: "Die Schweiz verlangt keine Kumulationsangaben im Ursprungsnachweis. Nach aktuellem Stand verlangt dies auch keine andere Vertragspartei der Zone 1." (Author's translation: "Switzerland does not require cumulation statements in the proof of origin. As things stand, no other Contracting Party of Zone 1 requires it either.")
- I did not open the EU OJ cumulation-matrix notice. Whether the **EU** has waived Art. 8(3) for imports from CH is stated only in that BAZG sentence. Unverified against an EU source.

### 4d. Validity
- **App. I Art. 23(1)**: "A proof of origin shall be valid for ten months from the date of issue or making out in the exporting Contracting Party, and shall be submitted within that period to the customs authorities of the importing Contracting Party."

### 4e. Supporting documents (EU lenses)
- **Art. 18(3)**: "The exporter making out an origin declaration shall be prepared to submit at any time, at the request of the customs authorities of the exporting Contracting Party, all appropriate documents proving the originating status of the products concerned as well as the fulfilment of the other requirements of this Convention."
- **Art. 31(1)**: "An exporter who has made out an origin declaration or has applied for a movement certificate EUR.1 shall keep a hard copy or an electronic version of those proofs of origin and all documents supporting the originating status of the product, for at least three years from the date of issuance or making out of the origin declaration."
- **Art. 31(3)(d)**: "origin declarations or movement certificates EUR.1 proving the originating status of materials used, made out or issued in the Contracting Parties in accordance with this Convention;"
- **Art. 29(1)** (scope of supplier's declarations): "When a movement certificate EUR.1 is issued or an origin declaration is made out in a Contracting Party for originating products, in the manufacture of which goods coming from a Contracting Party which have undergone working or processing in those Contracting Parties without having obtained preferential originating status have been used in accordance with Article 7(3) or Article 7(4) account shall be taken of the supplier’s declaration given for those goods in accordance with this Article."
- **Art. 29(4)** (long-term): "... A long-term supplier’s declaration may normally be valid for a period of up to two years from the date of making out the declaration. ..."
- Author's reading: in the PEM system an EU supplier's *supplier's declaration* (Annex VI/VII) covers goods **without** preferential origin (Art. 7(3) full cumulation). Lenses delivered from the EU to CH with **EU preferential origin** are evidenced by an EUR.1 or origin declaration issued at their export (Art. 31(3)(d)).
  - Domestic Swiss supplier's declarations ("Lieferantenerklärungen im Inland") are a separate Swiss instrument. BAZG lists a note "Lieferantenerklärungen im Inland – Änderungen per 16.02.2026", which I did not open.

### 4f. EUR.1 / EUR-MED
- EUR.1 is issued by customs on application (Art. 20(1)) and "shall be issued by the customs authorities and made available to the exporter as soon as actual exportation has been effected or ensured" (Art. 20(7)).
- **EUR-MED no longer exists** under the revised rules. DG TAXUD Guidance V1.0, p. 14 (§2.9): "The 2023 rules introduce a single type of proof of origin (EUR.1 or origin declaration), instead of the double approach EUR.1 and EUR.MED under the 2012 rules, which substantially simplifies the system of documentation."
- The TAXUD PEM page notes "16 March 2026 – Switzerland starts issuing electronic movement certificates EUR. 1". URL: https://taxation-customs.ec.europa.eu/customs/international-affairs/pan-euro-mediterranean-cumulation-and-pem-convention_en (accessed 2026-12-10).

---

### Q5. Case B: EU-origin glasses re-exported unaltered from CH to the EU

### 5a. Treaty provisions
- **FTA Art. 2**: "The Agreement shall apply to products originating in the Community or Switzerland: (i) which fall within Chapters 25 to 99 of the Brussels Nomenclature excluding the products listed in Annex I; ..." URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:21972A0722(03) (OJ L 300, 31.12.1972, p. 189; original text).
- **App. I Art. 2** (chapeau): "For the purpose of implementing the relevant Agreement, the following products shall be considered as originating in a Contracting Party when exported to another Contracting Party:"
- **App. I Art. 7(7)**: "Products originating in one of the Contracting Parties referred to in paragraph 1 which do not undergo any working or processing in the exporting Contracting Party shall retain their origin if exported into one of the other Contracting Parties."
- **App. I Art. 14(1)** (non-alteration): "The preferential treatment provided for under the relevant Agreement shall apply only to products satisfying the requirements of this Convention and declared for importation in a Contracting Party, provided that those products are the same as those exported from the exporting Contracting Party. They shall not have been altered, transformed in any way or subjected to operations other than to preserve them in good condition or than adding or affixing marks, labels, seals or any documentation to ensure compliance with specific domestic requirements of the importing Contracting Party carried out under customs supervision in the third country(ies) of transit or splitting prior to being declared for home use."
- **App. I Art. 13(2)** (goods returned from a third country; context): "If originating products exported from a Contracting Party to another country are returned, they shall be considered as non-originating, unless it can be demonstrated to the satisfaction of the customs authorities that: (a) the products returned are the same as those which were exported; and (b) they have not undergone any operations beyond that necessary to preserve them in good condition while in that country or while being exported."
- **No "replacement proof" article.** The revised App. I has no article on issuing a new proof "on the basis of a proof of origin issued or made out previously". A search of the full DEC 1/2023 text for "previously" and "replac" found only amending-instruction hits. The Swiss proof is made out under the ordinary Art. 17–19 conditions, supported by the EU proof received (Art. 18(3), Art. 31(3)(d)).
- **Art. 8(1)(a)** (quoted in Q2). Its condition for "cumulation provided for in Article 7" (which includes 7(7)) refers to an agreement "between the Contracting Parties involved in the acquisition of the originating status and the Contracting Party of destination". In Case B both are the EU (see ambiguities).

### 5b. Swiss official guidance on re-export of other-Party-origin goods
- BAZG "Ursprungsbestimmungen – Erläuterungen und Verfahrensbestimmungen" (R-30, Stand 1.3.2026), **Ziff. 4.1 "Bilateral"**, p. 13. URL: https://www.bazg.admin.ch/dam/de/sd-web/1CYT0E5xR8-D/1_3_ursprungsbestimmungen_de.pdf
  - Verbatim: "Ursprungserzeugnisse einer Vertragspartei, welche mit gültigem Ursprungsnachweis aus einer Partei importiert und hier nicht bearbeitet wurden, können mit Ursprungsnachweis in diese Partei reexportiert werden. Dies ist als eine Form von Kumulation zu sehen."
  - (Author's translation) "Originating products of a Contracting Party which were imported from a Party with a valid proof of origin and were not processed here may be re-exported with a proof of origin into that Party. This is to be regarded as a form of cumulation."
- Same document, Ziff. 6.3.2 (used goods), example, p. 16:
  - Verbatim: "Ein Erzeugnis mit EU-Ursprung wurde 2002 aus Italien importiert und wird jetzt nach Deutsch-land geliefert. Sofern der Ursprung nachgewiesen wird oder obiger zweiter Absatz anwendbar ist, kann bei der Ausfuhr ein Ursprungsnachweis ausgestellt werden."
  - (Author's translation) "A product of EU origin was imported from Italy in 2002 and is now delivered to Germany. Provided the origin is proven or the second paragraph above applies, a proof of origin may be issued on exportation."
- BAZG "Ausfuhr – Erläuterungen ..." (Stand 27.4.2026), p. 7, example for the description of origin criteria in an EUR.1 application:
  - Verbatim: "Wiederausfuhr von in der Schweiz nicht bearbeiteten, aus der EU mit Ur-sprungsnachweis importierten Kleiderbügeln mit Ursprung EU: "in unverändertem Zustand wieder ausgeführt“"
  - Also: "Es versteht sich von selbst, dass die Angaben nicht widersprüchlich sein dürfen (z.B.: „in unverändertem Zustand wieder ausgeführt“ und Ursprungsland „Schweiz“)."
  - (Author's translation) "Re-export of coat hangers of EU origin, not processed in Switzerland and imported from the EU with a proof of origin: 're-exported in unaltered state'. ... the entries must not be contradictory (e.g. 're-exported in unaltered state' with country of origin 'Switzerland')."
  - The example does not state the destination.
- Consequence for the declaration (author's reading): the Swiss exporter states EU origin. In the Annex III text the "…" is completed with the origin, i.e. "... these products are of EU preferential origin" or similar. This must not be "Swiss".

### 5c. Does the EU grant the FTA rate to EU-origin goods imported from CH?
- **TARIC** shows the measure "Switzerland (CH) / Tariff preference (20-12-1972 - ) : 0 %" (legal base R2840/72) for 9004 10 10 00, 9004 10 91 00, 9004 10 99 00, 9004 90 10 00 and 9004 90 90 00. Reference date 10-12-2026; page header "Last TARIC update: 09-12-2026". URL: https://ec.europa.eu/taxation_customs/dds2/taric/measures.jsp?Lang=en&SimDate=20261210&Area=CH&Taric=9004109100&LangDescr=en&Domain=TARIC&search_text=goods&Offset=0
- **I found no EU primary source (OJ text or TAXUD guidance) that expressly addresses EU-origin goods imported into the EU under the EU–CH FTA preference.** The legal text (Art. 7(7) "retain their origin if exported into one of the other Contracting Parties") and BAZG Ziff. 4.1 ("in diese Partei reexportiert") support it. Nothing EU-side confirms how EU customs record the claim, for example with country of preferential origin "EU" in combination with the CH preference measure. **Open.**
- **EU-law alternative: returned goods relief.** Regulation (EU) No 952/2013 (Union Customs Code), Art. 203. URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32013R0952 (original OJ text fetched, not the consolidated version; the recent customs reform ("nUCC") may renumber this, which I did not verify).
  - Art. 203(1): "Non-Union goods which, having originally been exported as Union goods from the customs territory of the Union, are returned to that territory within a period of three years and declared for release for free circulation shall, upon application by the person concerned, be granted relief from import duty."
  - Art. 203(5): "The relief from import duty shall be granted only if goods are returned in the state in which they were exported."
  - Art. 203(6): "The relief from import duty shall be supported by information establishing that the conditions for the relief are fulfilled."

---

### Q6. EU duty rates

### 6a. CN 2026 (conventional rate)
- Commission Implementing Regulation (EU) 2025/1926 of 22 September 2025 amending Annex I to Council Regulation (EEC) No 2658/87, **OJ L, 2025/1926, 31.10.2025**. Recital: "With effect from 1 January 2026, Annex I to Regulation (EEC) No 2658/87 should be replaced by a complete and up-to-date version of the CN ..." and "Article 1, point (2) shall apply from 1 January 2026."
- The EUR-Lex HTML says "cannot be displayed due to its size". The full annex was fetched from the Publications Office cellar link it points to: http://publications.europa.eu/resource/cellar/c3c0d050-b5fa-11f0-b37f-01aa75ed71a1.0006.03/DOC_1. Landing page: https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32025R1926
- Rows (CN code | description | conventional rate % | supplementary unit), verbatim:
  - "9004 | Spectacles, goggles and the like, corrective, protective or other:"
  - "9004 10 | – Sunglasses:"
  - "9004 10 10 | – – With lenses optically worked | 2,9 | p/st"
  - "– – Other:"
  - "9004 10 91 | – – – With lenses of plastics | 2,9 | p/st"
  - "9004 10 99 | – – – Other | 2,9 | p/st"
  - "9004 90 | – Other:"
  - "9004 90 10 | – – With lenses of plastics | 2,9 | —"
  - "9004 90 90 | – – Other | 2,9 | —"
  - Context: "9003 11 00 | – – Of plastics | 2,2 | p/st"; "9003 19 00 | – – Of other materials | 2,2 | p/st"; "9001 50 41 | – – – – Single focal | 2,9 | p/st".
- The regulation also states: "The conventional rates of duty reproduced in column 3 are applicable from 1 January 2026."
- Forward note: Commission Implementing Regulation (EU) 2026/2163 of 17 September 2026 replaces Annex I with effect from 1 January 2027. I did not check the 9004 rows in it.

### 6b. Preferential rate for CH origin = 0 %
- TARIC (above): "Third country duty (01-01-1999 - ) : 2.90 %" and "Switzerland (CH) Tariff preference (20-12-1972 - ) : 0 %" (R2840/72).
- FTA Art. 3 (original 1972 text): "1. No new customs duty on imports shall be introduced in trade between the Community and Switzerland. 2. Customs duties on imports shall be progressively abolished in accordance with the following timetable: (a) on 1 April 1973 each duty shall be reduced to 80 % of the basic duty; (b) four further reductions of 20 % each shall be made on: 1 January 1974, 1 January 1975, 1 January 1976, 1 July 1977."
- **Additional finding relevant to B2C shipping (not asked).** TARIC also lists for 9004 10 91 00:
  - "Low-value consignment customs duty (01-11-2026 - ) : 3.00 EUR" (R0382/26)
  - "Union handling fee (01-11-2026 - ) : 2.00 EUR" (R2108/26)
  - DG TAXUD "The temporary EUR 3 customs duty and the Union handling fee – Guidance for Member States and Trade" (version of 5 October 2026), p. 17, lists among the exclusions: "goods which benefit from preferential measures, including those provided for in customs union agreement." URL: https://taxation-customs.ec.europa.eu/document/download/053e5b4e-f0be-4f20-9a23-3e3b659a6676_en?filename=Customs+Guidance+on+EUR+3+customs+duty.pdf
  - p. 18 (§5.4): "Declaring a preference is possible as long as the IOSS has not been used to collect the VAT, as Council Regulation (EU) 2026/382 imposes the temporary duty on all IOSS transactions. The goods benefitting from preferential tariff treatment sold in transactions qualifying as distance sales are subject to the UHF."
  - The OJ text of Reg. 2026/382 could not be fetched (EUR-Lex returned empty responses at that point).

---

### Q7 (added). Retrospective proofs, validity, belated presentation, later claims

- **Retrospective origin declaration**, App. I **Art. 18(6)**: "An origin declaration may be made out by the exporter when the products to which it relates are exported, or after exportation (the “retrospective origin declaration”) on condition that it is presented in the importing Contracting Party within two years after the importation of the products to which it relates."
  - Second subparagraph: "Where the splitting of a consignment takes place in accordance with Article 14(3) and provided that the same two-year deadline is respected, the retrospective origin declaration shall be made out by the approved exporter of the Contracting Party of exportation of the products."
  - BAZG (Ausfuhr, Ziff. 2.2.7, p. 12): "Die Ursprungserklärung kann auch nach der Ausfuhr der Waren ausgefertigt wer-den. Wird sie ausgefertigt, nachdem die betreffenden Waren den Zollbehörden des Einfuhrlandes zur Zollbehandlung angemeldet worden sind, muss die Ursprungser-klärung diesen Zollbehörden in den meisten Abkommen innert zweier Jahre nach der Einfuhr vorgelegt werden." (Author's translation: "The origin declaration may also be made out after export of the goods. If it is made out after the goods have been declared to the customs of the importing country, in most agreements it must be presented to those authorities within two years after importation.")
- **EUR.1 issued retrospectively**, App. I **Art. 21(1)**: "Notwithstanding Article 20(7), a movement certificate EUR.1 may be issued after exportation of the products to which it relates if: (a) it was not issued at the time of exportation because of errors or involuntary omissions or special circumstances; (b) it is demonstrated to the satisfaction of the customs authorities that a movement certificate EUR.1 was issued but was not accepted at importation for technical reasons; (c) the final destination of the products concerned was not known at the time of exportation and was determined during their transportation or storage and after a possible splitting of consignments in accordance with Article 14(3); or (d) a movement certificate EUR.1 was issued on the basis of Article 8(4) and the application of Article 8(3) is required at importation in another Contracting Party."
  - **Art. 21(3)**: "The customs authorities may issue a movement certificate EUR.1 retrospectively within two years from the date of exportation and only after verifying that the information supplied in the exporter’s application complies with that in the corresponding file."
  - **Art. 21(4)**: "Movement certificates EUR.1 issued retrospectively shall be endorsed with the following phrase in English: “ISSUED RETROSPECTIVELY”."
- **Validity and belated presentation**, App. I **Art. 23**:
  - "1. A proof of origin shall be valid for ten months from the date of issue or making out in the exporting Contracting Party, and shall be submitted within that period to the customs authorities of the importing Contracting Party."
  - "2. Proofs of origin which are submitted to the customs authorities of the importing Contracting Party after the period of validity mentioned in paragraph 1 may be accepted for the purpose of applying the tariff preferences, where failure to submit those documents by the final date set is due to exceptional circumstances."
  - "3. In other cases of belated presentation, the customs authorities of the importing Contracting Party may accept the proofs of origin where the products have been presented to customs before the said final date."
- **Importation procedure**, App. I **Art. 25**: "Proofs of origin shall be submitted to the customs authorities of the importing Contracting Party in accordance with the procedures applicable in that Party."
- **EU repayment after release** (Union Customs Code, original text, URL above):
  - **Art. 117(1)**: "An amount of import or export duty shall be repaid or remitted insofar as the amount corresponding to the customs debt initially notified exceeds the amount payable, or the customs debt was notified to the debtor contrary to points (c) or (d) of Article 102(1)."
  - **Art. 121(1)(a)**: "in the case of overcharged, amounts of import or export duty, error by the competent authorities or equity, within three years of the date of notification of the customs debt;"
  - Author's reading: the PEM 2-year limit (Art. 18(6) and Art. 21(3)) and the UCC 3-year repayment window both apply. The PEM limit is the binding one for the proof. I found no EU OJ text applying UCC Art. 117 specifically to retrospective PEM proofs. The UCC Delegated and Implementing Regulations were not checked.
- **Exemption for small consignments between private persons**, App. I **Art. 27(1)** and **27(3)**:
  - Art. 27(1): "Products sent as small packages from private persons to private persons or forming part of travellers’ personal luggage shall be admitted as originating products without requiring the submission of a proof of origin, provided that such products are not imported by way of trade ..."
  - Art. 27(3): "The total value of those products shall not exceed EUR 500 in the case of small packages or EUR 1 200 in the case of products forming part of travellers’ personal luggage."
  - This does not apply to B2C sales by a business seller (the sender is not a private person).

---

### Open ambiguities (unresolved in the law; not resolved here)
1. **"Simple assembly" is undefined in the PEM Convention.** Footnote (1) to App. I Art. 6(1)(p) promises explanatory notes, and I found none. Whether fitting edged lenses into frames is "simple" cannot be settled from the PEM text. The EU–UK TCA definition ("neither special skills nor machines, apparatus or equipment especially produced or installed") belongs to another agreement and is cited only as context.
2. **Wording of Art. 7(2)**: the OJ text says "value of the materials used originating in more than one other Contracting Party", while DG TAXUD's guidance paraphrase says "in any of the other Contracting Parties". The text also does not say how non-originating (e.g. Chinese) materials affect the second-sentence attribution ("highest value of originating materials").
3. **Case B, EU origin imported into the EU from CH.** Art. 7(7) and BAZG R-30 Ziff. 4.1 support a CH-made proof showing EU origin. However:
   - Art. 8(1)(a) speaks of an agreement "between the Contracting Parties involved in the acquisition of the originating status and the Contracting Party of destination" (here both are the EU).
   - Art. 2 App. I speaks of origin "in a Contracting Party when exported to another Contracting Party".
   - No EU-side primary source found expressly confirms preference for EU-origin goods under the EU–CH FTA, or how to declare them in the EU.
   - Returned goods relief (UCC Art. 203: 3 years, same state, "originally been exported as Union goods") is an EU-law alternative, and its conditions are fact-dependent.
4. **Permeability JC decision EU–CH** (Council Decision 2024/2957 draft): adoption and OJ reference not verified. It is likely irrelevant in 2026 because Appendix A no longer applies.
5. **EU waiver of the Art. 8(3) "CUMULATION APPLIED WITH" statement**: asserted for Zone 1 only by BAZG. The EU OJ matrix notice was not checked.
6. **fedlex not accessible** (JavaScript-only). The Swiss texts are cited via BAZG reproductions.
7. **Reg. (EU) 2026/382 (EUR 3 duty)**: the OJ text was not fetched. The exclusion for preferential goods is quoted from DG TAXUD guidance only.
8. **UCC citations** are from the original 2013 OJ text. Any renumbering by the 2026 customs reform was not verified.

---

## B. United Kingdom (UK–Switzerland agreement, TCA, repayment)


Access date for every source: **2026-12-10**. Every quote is copied from the fetched page or PDF text, and no quote is spliced across a PDF page break. "p." means the printed page number of the PDF. Anything marked **NOT FETCHED** is not quoted. Comments marked "Author's reading" are interpretation, not source text.

### Sources fetched (with version)

| # | Source | URL | Version / date |
|---|---|---|---|
| S1 | GOV.UK guidance "Trade with Switzerland" | https://www.gov.uk/guidance/summary-of-the-uk-switzerland-trade-agreement | Updated 2026-12-07 (content API public_updated_at 2026-12-07T11:00:01Z) |
| S2 | Trade Agreement UK–Switzerland [CS Switzerland No.4/2019] | https://assets.publishing.service.gov.uk/media/5c6d3e93e5274a72bbe5fd88/CS_Swiss_4.2019_FTA.pdf | Signed 11 Feb 2019. The gov.uk page says "The Agreement entered into force on 31 December 2020" |
| S3 | Decision No 2/2021 of the UK–Switzerland Trade Joint Committee of 16 July 2021 [CS Switzerland No.1/2022]: replaces the Appendix to Annex 1 (= Protocol 3, rules of origin) | https://assets.publishing.service.gov.uk/media/62a8a9bae90e07039ae3ed33/CS_Switzerland_1_2022_UK_Swiss_Decision_2_2021_Joint_Committee.pdf | Provisionally applied from 1 Sep 2021 |
| S3a | Same Decision, Treaty Series No. 21 (2025) | https://assets.publishing.service.gov.uk/media/67f78e848b9b26024aef2fd7/TS_21.2025_Decision_Switzerland_Trade_Joint_Committee.pdf | Cover: "[The Decision entered into force 1 October 2022]" |
| S4 | GOV.UK "UK-Switzerland committee documents" | https://www.gov.uk/government/publications/uk-switzerland-committee-documents | Last updated 2024-03-18. It lists no trade Joint Committee decision on origin after 2/2021 |
| S5 | "Notice of fulfilment from the United Kingdom on cumulation with trading partners: 31 December 2020" | https://www.gov.uk/government/publications/notice-of-fulfilment-from-the-united-kingdom-on-cumulation-with-trading-partners-december-2020/notice-of-fulfilment-from-the-united-kingdom-on-cumulation-with-trading-partners-31-december-2020 | Last updated 2022-10-13 |
| S6 | New (enhanced) UK–Switzerland FTA, Chapter 2 publication page | https://www.gov.uk/government/publications/uk-switzerland-fta-chapter-2-trade-in-goods | First published 2026-12-07 |
| S7 | UK Trade Tariff API, commodities 9004101000, 9004109100, 9004109900, 9004901000, 9004909000 | https://www.trade-tariff.service.gov.uk/api/v2/commodities/9004901000 (etc.) | Live data on 2026-12-10 |
| S7a | UK Trade Tariff API, rules of origin 900490/CH | https://www.trade-tariff.service.gov.uk/api/v2/rules_of_origin_schemes/900490/CH | Live data on 2026-12-10 |
| S8 | TCA, OJ L 149, 30.4.2021, p. 10 (CELEX 22021A0430(01)), definitive EUR-Lex text | https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:22021A0430(01) | OJ L 149 text with final article numbering (Arts 37–67 = origin chapter; Annex 7 = statement on origin) |
| S9 | HMRC "Proving originating status and claiming a reduced rate of Customs Duty for trade between the UK and EU" | https://www.gov.uk/guidance/proving-originating-status-and-claiming-a-reduced-rate-of-customs-duty-for-trade-between-the-uk-and-eu | Updated 2022-12-20 |
| S10 | Customs (Import Duty) (EU Exit) Regulations 2018 (SI 2018/1248), Part 7 | https://www.legislation.gov.uk/uksi/2018/1248/part/7 | Revised version on legislation.gov.uk as at 2026-12-10 (reg 59(3A) inserted by SI 2023/1202 from 4.12.2023) |
| S11 | Taxation (Cross-border Trade) Act 2018, Sch 6 para 10 | https://www.legislation.gov.uk/ukpga/2018/22/schedule/6/crossheading/repayment-of-import-duty | Revised, as at 2026-12-10 |
| S12 | HMRC "How to claim a repayment of import duty and VAT if you've overpaid" | https://www.gov.uk/guidance/how-to-claim-a-repayment-of-import-duty-and-vat-if-youve-overpaid | Updated 2026-09-01 |
| S13 | HMRC "Pay less Customs Duty on goods from a country with a UK trade agreement" | https://www.gov.uk/guidance/import-and-export-goods-using-preference-agreements | Updated 2025-02-03 |

**NOT FETCHED:**
- fedlex.admin.ch (the Swiss publication of Decision 2/2021 and any Swiss cumulation notice).
- The EUR-Lex provisional TCA text, OJ L 444 of 31.12.2020, which uses the "ORIG.x" numbering. EUR-Lex returned HTTP 202 with an empty body.
- The legislation.gov.uk Origin Reference Document for Switzerland.

**Article numbering:** the question uses "ORIG.1 / ORIG.18 / Annex ORIG-4". The definitive OJ L 149 text that I fetched numbers these as Article 38 (Definitions), Article 52 (Non-alteration), Articles 54–58 (claim, time of claim, statement on origin, importer's knowledge) and Annex 7 (Text of the statement on origin). I did not verify the mapping between the ORIG labels and these numbers, because the L 444 text was not fetched. Cite these provisions by title or by L 149 number.

---

### Q1. Which origin rules apply in UK–CH trade in 2026?

### 1.1 Base agreement: EU–CH agreements incorporated mutatis mutandis
S2, CS Switzerland No.4/2019, Article 1(1) ("Incorporation of the Switzerland-EU Trade Agreements"):
> "The provisions of the following agreements (“Switzerland-EU Trade Agreements”) in effect immediately before they cease to apply to the United Kingdom are incorporated into and made part of this Agreement and shall apply, mutatis mutandis, subject to the provisions of this Instrument:"

S2, Annex 1, para 3:
> "Protocol 3 concerning the definition of the concept of ‘originating products’ and methods of administrative cooperation shall be replaced by the text in the Appendix."

S2, Article 3 (Objective):
> "The overriding objective of this Agreement is to preserve the existing trading relationship between the Parties under the Switzerland-EU Trade Agreements and to provide a platform for further trade liberalisation and development of the trade relations between them."

### 1.2 Current rules: Decision No 2/2021 replaced the Appendix (Protocol 3) with revised-PEM-style rules
S3, recital:
> "CONSIDERING that the United Kingdom is not a contracting party to the Regional Convention on pan-Euro-Mediterranean preferential rules of origin (“the PEM Convention”) but that Protocol 3 to the incorporated Free Trade Agreement, as set out in Appendix to Annex 1 to the Trade Agreement reflects the provisions of the PEM Convention in a bilateral context;"

S3, recital:
> "DESIRING to implement the revised PEM rules into the Trade Agreement, thereby ensuring the greatest possible harmonisation of rules of origin between the Parties and other PEM countries;"

S3, operative part, Article 1:
> "The Appendix to Annex 1 to the Trade Agreement shall be replaced by the text in the Annex to this Decision."

S3, operative part, Article 3:
> "Pending its entry into force, the Parties shall, in accordance with their respective internal requirements and procedures, provisionally apply this Decision. Such provisional application shall take effect on 1 September 2021 provided that the Parties have exchanged notification of the completion of their internal requirements and procedures for provisional application by that date."

S3a, TS No.21 (2025), cover page:
> "[The Decision entered into force 1 October 2022]"

S1 (HMRC/DBT guidance), "Rules of origin":
> "From 1 September 2021, revised rules of origin between the UK and Switzerland came into effect."

S1 also says:
> "The declaration on origin can be found in Annex III to the amended Protocol 3 to the UK-Switzerland FTA which is set out in Decision 2/2001 of the Joint Committee."

"2/2001" appears to be a typo for 2/2021. The guidance is dated 2026-12-07.

**Later decisions:** S4 (committee documents page, last updated 18 Mar 2024) lists no trade Joint Committee origin decision after 2/2021. A gov.uk search (2026-12-10) found only agriculture-committee decisions after it, such as Decision 1/2024 of the Agriculture Committee (TS No.2/2025). I found no UK–CH decision that moves to the 2023 revised PEM Convention text or to a new protocol.

### 1.3 Enhanced UK–CH FTA: signed, not in force
S1, opening text:
> "The UK has signed an enhanced Free Trade Agreement ( FTA ) with Switzerland on 7 December 2026 which is not yet in force. This page relates to the existing FTA which will remain in force until it is superseded by the enhanced UK-Switzerland FTA ."

S6 (Chapter 2 of the new FTA, first published 2026-12-07):
> "The chapter simplifies origin requirements by allowing exporters to self-certify origin and UK importers to use their own documentation. It supports established supply chains involving EU and mutual Pan-Euro-Mediterranean Convention partners."

The new rules of origin are in Annex 2-A: https://assets.publishing.service.gov.uk/media/6b08114144b16eb36a9dbf7d/uk-switzerland-fta-annex-2a-rules-of-origin.pdf. **NOT FETCHED.** It is not relevant to December 2026 shipments because the agreement is not in force.

### 1.4 Product-specific rule for 9004 (S3, Annex II, row "ex Chapter 90", p. 100)
> "ex Chapter 90 Optical, photographic, cinematographic, measuring, checking, precision, medical or surgical instruments and apparatus; parts and accessories thereof; except for:" | "Manufacture from materials of any heading, except that of the product or Manufacture in which the value of all the materials used does not exceed 50 % of the ex-works price of the product"

The only exception listed is 9001 50 (spectacle lenses), so heading 9004 falls under the general ex-Chapter-90 row.

For lenses, S3 Annex II, row "9001 50" (p. 101):
> "Spectacle lenses of other materials than glass" | "Manufacture from materials of any heading, except that of the product or Manufacture in which one of the following operations is made: – surfacing of the semi-finished lens into a finished ophthalmic lens with optical corrective power meant to be mounted on a pair of spectacles – coating of the lens through appropriated treatments to improve vision and ensure protection of the wearer or Manufacture in which the value of all the materials used does not exceed 50 % of the ex-works price of the product"

S7a (UK Tariff RoO API, scheme "switzerland-liechtenstein") shows the same v2 rule: "Manufacture from materials of any heading, except that of the product." / "Manufacture in which the value of all the materials used does not exceed **50%** of the ex-works price of the product." The same API's legacy v1 rule for heading 9004 reads: "Manufacture in which the value of all the materials used does not exceed 40% of the ex-works price of the product". This is the pre-2021 rule and is out of date. The treaty text (S3) governs.

S1 on the HS version:
> "The PSRs for this agreement use the 2017 version of the Harmonised System ( HS ) nomenclature."

### 1.5 Tolerance (S3, Article 5(1)–(2), p. 13)
> "1. By way of derogation from Article 4 and subject to paragraphs 2 and 3, non-originating materials which, according to the conditions set out in the list in Annex II, are not to be used in the manufacture of a given product may nevertheless be used, provided that their total net weight or value assessed for the product does not exceed:"
> "(b) 15 % of the ex-works price of the product for products other than those covered by subparagraph (a)."
> "2. Paragraph 1 shall not allow to exceed any of the percentages for the maximum content of non-originating materials as specified in the rules laid down in the list in Annex II."

### 1.6 Insufficient operations (S3, Article 6). This is the main risk for Case A.
Article 6(1), opening words (p. 13):
> "Without prejudice to paragraph 2, the following operations shall be considered to be insufficient working or processing to confer the status of an originating product, whether or not the requirements of Article 4 are satisfied:"

Article 6(1)(p) and 6(2) (p. 14):
> "(p) simple assembly of parts of articles to constitute a complete article or disassembly of products into parts;"
> "2. All the operations carried out in the exporting Party on a given product shall be taken into account when determining whether the working or processing undergone by that product is to be regarded as insufficient within the meaning of paragraph 1."

I found no definition of "simple" for the purposes of Article 6 in the fetched Annex I notes. The Note 8 definitions concern specific processes for particular chemical headings only.

Author's reading (Case A): 9001 lenses and 9003 frames are both of a different heading from 9004, so the change-of-heading rule is met on paper. Origin then depends on whether the Swiss operations go beyond "simple assembly" (Art 6(1)(p)). Edging, glazing or prescription fitting that needs specialised equipment and skill supports origin. Merely clipping pre-edged lenses into frames is exposed to Art 6.

---

### Q2. Cumulation with EU materials under UK–CH

S3, Article 7(1) (p. 14):
> "Without prejudice to Article 2, products shall be considered as originating in the exporting Party when exported to the other Party if they are obtained there, incorporating materials originating in that other Party or any country referred to in Annex VIII, provided that the working or processing carried out in the exporting Party goes beyond the operations referred to in Article 6. It shall not be necessary for such materials to have undergone sufficient working or processing."

S3, Article 7(2), first part (p. 14; the sentence continues on p. 15 and is not spliced here):
> "Where the working or processing carried out in the exporting Party does not go beyond the operations referred to in Article 6, the product obtained by incorporating materials originating in the other Party or any country referred to in Annex VIII, shall be considered as originating in the"

S3, Article 7(2), continuation (p. 15):
> "exporting Party only where the value added there is greater than the value of the materials used originating in that other Party or any country referred to in Annex VIII. If this is not so, the product obtained shall be considered as originating in the Party or any country referred to in Annex VIII, which accounts for the highest value of originating materials used in the manufacture in the exporting Party."

S3, Article 7(3) (p. 15):
> "Without prejudice to Article 2, and with the exclusion of products falling within Chapters 50 to 63, working or processing carried out in the Party other than the exporting Party or any of the countries referred to in Annex VIII shall be considered as having been carried out in the exporting Party when the products obtained undergo subsequent working or processing in this exporting Party."

S3, Article 7(7) (p. 15):
> "Products originating in either Party, or any country referred to in Annex VIII, which do not undergo any working or processing in the exporting Party shall retain their origin if exported into the other Party."

S3, Article 1(m), "value added" (p. 10):
> "“value added” shall be taken to be the ex-works price of the product minus the customs value of each of the materials incorporated which originate in the other Party or any country referred to in Annex VIII with which cumulation is applicable or, where the customs value is not known or cannot be ascertained, the first ascertainable price paid for the materials in the exporting Party;"

S3, Annex VIII, item 3 (p. 119):
> "3. The European Union"

S3, Article 8 (conditions; all on p. 16):
> "1. The cumulation provided for in Article 7 may be applied only provided that:
> (a) a preferential trade agreement in accordance with Article XXIV of the General Agreement on Tariffs and Trade 1994 (GATT) is applicable between any country referred to in Annex VIII involved in the acquisition of the originating status and each Party; and
> (b) goods have obtained originating status by the application of rules of origin identical to those given in this Protocol.
> 2. Notwithstanding subparagraph 1(b), the cumulation provided for in Article 7 may be applied for goods that have obtained originating status by the application of rules of origin according to Appendix I and the relevant provisions of Appendix II to the Regional Convention on pan-Euro-Mediterranean preferential rules of origin or other rules of origin as may subsequently be agreed by the Parties.1
> 3. Notices indicating the fulfilment of the necessary requirements to apply cumulation shall be published in an official publication of each Party, in accordance with its own procedures.
> The cumulation provided for in Article 7 shall apply from the date indicated in those notices.
> 4. The proof of origin should include the statement in English “CUMULATION APPLIED WITH (name of the relevant Party or country referred to in Annex VIII in English)” when products obtained the originating status by application of cumulation of origin in accordance with Article 7.
> [...]
> 5. The Parties may agree to waive the obligation to include in the proof of origin the statement referred to in paragraph 4.2"

Footnote 1:
> "The Parties agree that this paragraph applies to the Trade and Cooperation Agreement between the European Union and the European Atomic Energy Community, of the one part, and the United Kingdom of Great Britain and Northern Ireland, of the other part, of 24 December 2020, and to the Free Trade Agreement between the United Kingdom of Great Britain and Northern Ireland and the Republic of Turkey, of 29 December 2020, from the provisional application of Decision 2/2021 of the UK-Switzerland Trade Joint Committee."

Footnote 2:
> "The Parties agree to waive the obligation to include in the proof of origin the statement referred to in Article 8(4)."

So the "CUMULATION APPLIED WITH EU" wording is **waived**.

S3, Article 17(4) (exporter's responsibility where the wording is waived; p. 23):
> "For the purpose of Article 7, if Article 8(5) applies, the exporter established in a Party who issues a proof of origin on the basis of another proof of origin which benefits from a waiver from the obligation to include the statement as otherwise required by Article 8(4) shall take all necessary steps to ensure that the conditions for applying cumulation are fulfilled and shall be prepared to submit all relevant documents to the customs authorities."

**UK notice (S5):**
> "This Notice of fulfilment is to indicate that the necessary requirements under each of the relevant Arrangements for cumulation of origin to apply have been fulfilled."
> "Cumulation may therefore apply under each of the Arrangements as from the later of the date of this Notice, or the date of entry into effect of the relevant Arrangement. This includes application of provisions allowing for the cumulation of content from a country which is party to a separate Arrangement."

The Annex to the notice lists both:
> "Trade Agreement between the United Kingdom of Great Britain and Northern Ireland and the Swiss Confederation, signed on 11 February 2019."
> "Agreement on Trade and Co-operation between the European Union and the European Atomic Energy Community on the one part, and the United Kingdom of Great Britain and Northern Ireland on the other part, signed on 30 December 2020."

**HMRC/DBT guidance (S1):**
> "You can use EU materials or processing in your exports to Switzerland. The UK and Switzerland must have fulfilled the necessary requirements set out in the Annex on Rules of Origin to the FTA . You must also ensure the working or processing you do in the UK goes beyond the minimal operations listed in the FTA and that the other relevant conditions are met."
> "For example, you cannot simply package or label a product from the EU and export it to Switzerland as a good originating in the UK."

The guidance is written for UK exports. The protocol itself is reciprocal ("the exporting Party").

The UK Tariff API (S7a) lists cumulation "extended" countries including "EU" for scheme switzerland-liechtenstein.

**In force in 2026?** Yes on the UK side: Decision 2/2021 has been in force since 1 Oct 2022, the UK notice is in place, and the S1 guidance is current at 7 Dec 2026. The Swiss-side notice under Art 8(3) was NOT FETCHED (fedlex).

---

### Q3. Proof of origin under UK–CH (S3)

Article 17(1) (p. 23):
> "Products originating in one of the Parties shall, on importation into the other Party, benefit from the provisions of this Agreement upon submission of one of the following proofs of origin:"
> "(a) a movement certificate EUR.1, a specimen of which appears in Annex IV to this Protocol;"
> "(b) in the cases specified in Article 18(1), a declaration, subsequently referred to as the “origin declaration” given by the exporter on an invoice, a delivery note or any other commercial document which describes the products concerned in sufficient detail to enable them to be identified; the text of the origin declaration appears in Annex III to this Protocol."

Article 18(1)(b), 18(2) and 18(6) (p. 24):
> "(b) by any exporter for any consignment consisting of one or more packages containing originating products the total value of which does not exceed EUR 6 000."
> "2. An origin declaration may be made out if the products can be considered as originating in a Party and fulfil the other requirements of this Protocol."
> "6. An origin declaration may be made out by the exporter when the products to which it relates are exported, or after exportation (the “retrospective origin declaration”) on condition that it is presented in the importing country within two years after the importation of the products to which it relates."

Article 18(1)(a) (p. 23):
> "(a) by an approved exporter within the meaning of Article 19; or"

Article 19(1) (p. 24):
> "The customs authorities of the exporting Party may, subject to national requirements, authorise any exporter established in that Party (the “approved exporter”), to make out origin declarations irrespective of the value of the products concerned."

Article 18(5), signature (p. 24):
> "Origin declarations shall bear the signature of the exporter in manuscript. However, an approved exporter within the meaning of Article 19 shall not be required to sign such declarations provided that he gives the customs authorities of the exporting Party a written undertaking that he accepts full responsibility for any origin declaration which identifies him as if it had been signed in manuscript by him."

Annex III, English version (p. 103):
> "The exporter of the products covered by this document (customs authorisation No………(1)) declares that, except where otherwise clearly indicated, these products are of ……………..(2) preferential origin."

Annex III, German version (p. 104):
> "Der Ausführer (Ermächtigter Ausführer; Bewilligungs-Nr. ………(1)) der Waren, auf die sich dieses Handelspapier bezieht, erklärt, dass diese Waren, soweit nicht anders angegeben, präferenzbegünstigte ……………..(2) Ursprungswaren sind."

Annex III, footnote 1 (p. 105):
> "When the origin declaration is made out by an approved exporter, the authorisation number of the approved exporter must be entered in this space. When the origin declaration is not made out by an approved exporter, the words in brackets shall be omitted or the space left blank."

Article 23 (validity; p. 27):
> "1. A proof of origin shall be valid for ten months from the date of issue or making out in the exporting Party, and shall be submitted within that period to the customs authorities of the importing Party."
> "2. Proofs of origin which are submitted to the customs authorities of the importing Party after the period of validity referred to in paragraph 1 may be accepted for the purpose of applying the tariff preferences, where failure to submit those documents by the final date set is due to exceptional circumstances."
> "3. In other cases of belated presentation, the customs authorities of the importing Party may accept the proofs of origin where the products have been presented to customs before the said final date."

Article 27(1) and 27(3), small packages (pp. 28–29). This exemption covers private-to-private shipments only, so B2C sales by the seller do not qualify:
> "Products sent as small packages from private persons to private persons or forming part of travellers' personal luggage shall be admitted as originating products without requiring the submission of a proof of origin, provided that such products are not imported by way of trade [...]"

Article 27(3):
> "The total value of those products shall not exceed EUR 500 in the case of small packages or EUR 1 200 in the case of products forming part of travellers' personal luggage."

Note on the Article 27(1) quote: the "[...]" marks my truncation. The rest of the sentence is "and have been declared as meeting the requirements of this Protocol and where there is no doubt as to the veracity of such a declaration."

S1:
> "The EUR-MED has now been discontinued as a proof of origin for trade with Switzerland."

---

### Q4. Case B (EU-made spectacles, released for free circulation in CH, resold from CH to GB)

### 4.1 TCA (S8, OJ L 149)
Article 38(c), definition of "exporter":
> "\"exporter\" means a person, located in a Party, who, in accordance with the requirements laid down in the laws and regulations of that Party, exports or produces the originating product and makes out a statement on origin;"

Article 52, Non-alteration, in full:
> "1. An originating product declared for home use in the importing Party shall not, after exportation and prior to being declared for home use, have been altered, transformed in any way or subjected to operations other than to preserve it in good condition or than adding or affixing marks, labels, seals or any other documentation to ensure compliance with specific domestic requirements of the importing Party.
> 2. The storage or exhibition of a product may take place in a third country, provided that the product remains under customs supervision in that third country.
> 3. The splitting of consignments may take place in a third country if it is carried out by the exporter or under the responsibility of the exporter, provided that the consignments remain under customs supervision in that third country.
> 4. In the case of doubt as to whether the requirements provided for in paragraphs 1 to 3 are complied with, the customs authority of the importing Party may request the importer to provide evidence of compliance with those requirements, which may be given by any means, including contractual transport documents such as bills of lading or factual or concrete evidence based on the marking or numbering of packages or any evidence related to the product itself."

Article 54(1)–(2), claim:
> "1. The importing Party, on importation, shall grant preferential tariff treatment to a product originating in the other Party within the meaning of this Chapter on the basis of a claim by the importer for preferential tariff treatment. The importer shall be responsible for the correctness of the claim for preferential tariff treatment and for compliance with the requirements provided for in this Chapter.
> 2. A claim for preferential tariff treatment shall be based on:
> (a) a statement on origin that the product is originating made out by the exporter; or
> (b) the importer's knowledge that the product is originating."

Article 56(1), statement on origin:
> "A statement on origin shall be made out by an exporter of a product on the basis of information demonstrating that the product is originating, including, information on the originating status of materials used in the production of the product. The exporter shall be responsible for the correctness of the statement on origin and the information provided."

Article 56(3):
> "A statement on origin shall be valid for 12 months from the date it was made out or for such longer period as provided by the Party of import up to a maximum of 24 months."

Article 57, Discrepancies:
> "The customs authority of the importing Party shall not reject a claim for preferential tariff treatment due to minor errors or discrepancies in the statement on origin, or for the sole reason that an invoice was issued in a third country."

Article 58(1), importer's knowledge:
> "For the purposes of a claim for preferential tariff treatment that is made under point (b) of Article 54(2), the importer's knowledge that a product is originating in the exporting Party shall be based on information demonstrating that the product is originating and satisfies the requirements provided for in this Chapter."

Annex 7, English text:
> "(Period: from … to … (1))
> The exporter of the products covered by this document (Exporter Reference No ...(2)) declares that, except where otherwise clearly indicated, these products are of ...(3) preferential origin.
> …(4)
> (Place and date)
> …
> (Name of the exporter)"

Annex 7, footnote 3:
> "Indicate the origin of the product: the United Kingdom or the Union."

HMRC (S9), "Exporter requirements":
> "The exporter:
> must be located in the UK to export to the EU
> must be located in the EU to export to the UK
> can be any person (such as a producer or a trading company) as long as they fulfil the obligations under the Trade and Cooperation Agreement, [...]"

HMRC (S9), change note dated 2021-10-28:
> "The 'Exporter requirements' section has been updated to clarify that an exporter must be located in the UK to export to the EU, or must be located in the EU to export to the UK."

HMRC (S9), on what the importer may be asked for:
> "the information relating to the compliance with the provision on non-alteration (if applicable), for example a certificate of non-manipulation from the Customs Authority in the country of transit"

**Author's reading (TCA, Case B):**
1. The Swiss seller is not "located in a Party" (Art 38(c); S9), so it cannot make out a TCA statement on origin.
2. Under the Art 52(2) and (3) conditions, storage or splitting in Switzerland must stay "under customs supervision". Release for free circulation in CH ends customs supervision. Art 52 is therefore breached whoever makes out the proof (for example, the EU producer as "producer" under Art 38(c)), and also for an importer's-knowledge claim (Art 58(1) requires that the product "satisfies the requirements provided for in this Chapter").
3. The TCA 0% rate is therefore **not available** for Case B as described.
4. The TCA would be open only if the goods were kept under Swiss customs supervision (for example a bonded warehouse or transit, never released for free circulation in CH), and an EU-located exporter or producer made out the statement on origin, or the importer had the required knowledge. A Swiss invoice alone does not bar the claim (Art 57).

### 4.2 UK–CH for Case B: unaltered EU-origin goods re-exported from CH
- Art 7(7) (quoted in Q2): EU-origin products that undergo no working in CH "shall retain their origin" (here, EU origin). They do not become Swiss-originating.
- Art 17(1) grants preference to "Products originating in one of the Parties", and Art 18(2) and 20(4) allow a proof only "if the products can be considered as originating in a Party".

S3, Art 20(4) (p. 25):
> "A movement certificate EUR.1 shall be issued by the customs authorities of the exporting Party if the products concerned can be considered as products originating in a Party and fulfil the other requirements of this Protocol."

Art 7(2), the value-added test, applies only where some working takes place in CH that does "not go beyond the operations referred to in Article 6". If the value added in CH is not greater than the value of the EU materials, the product takes the origin of the Annex VIII country (EU) "which accounts for the highest value of originating materials".

S1 (guidance, UK-export direction):
> "For example, you cannot simply package or label a product from the EU and export it to Switzerland as a good originating in the UK."

**Author's reading (UK–CH, Case B):** goods that are not processed in CH keep EU origin (Art 7(7)). A Swiss origin declaration declaring "Swiss" origin would be incorrect. A Swiss declaration declaring "EU" origin does not fit Art 18(2) ("originating in a Party"). In my reading, Case B gets **no UK–CH preference**, and it gets no TCA preference after release for free circulation in CH. MFN applies (2%).

---

### Q5. UK duty rates (S7, live API on 2026-12-10; legal acts as shown by the API)

| Commodity | Description (API) | 103 Third country duty, ERGA OMNES (1011) | 142 Tariff preference, Switzerland (CH) | 142 Tariff preference, European Union (1013) |
|---|---|---|---|---|
| 9004101000 | "With lenses optically worked" | "2.00 %" from 2021-01-01 | "0.00 %" from 2021-01-01 | "0.00 %" from 2021-01-01 |
| 9004109100 | "With lenses of plastics" | "2.00 %" from 2021-01-01 | "0.00 %" | "0.00 %" |
| 9004109900 | "Other" | "2.00 %" from 2021-01-01 | "0.00 %" | "0.00 %" |
| 9004901000 | "With lenses of plastics" | "2.00 %" from 2023-01-01 | "0.00 %" from 2021-01-01 | "0.00 %" from 2021-01-01 |
| 9004909000 | "Other" | "2.00 %" from 2023-01-01 | "0.00 %" | "0.00 %" |

Legal acts shown by the API:
- MFN rows (103): "S.I. 2020/1430" "The Customs Tariff (Establishment) (EU Exit) Regulations 2020".
- CH and EU preference rows (142): "S.I. 2020/1457" "The Customs Tariff (Preferential Trade Arrangements) (EU Exit) Regulations 2020".

Caution: 9004901000 and 9004909000 also carry measure 112 "Autonomous tariff suspension", ERGA OMNES, 0.00 %, from 2025-07-18 to 2028-12-31, legal act "2020 No. 1435" (Customs Tariff (Suspension of Import Duty Rates) (EU Exit) Regulations 2020). Its footnote PI030 reads:
> "This suspension only applies to protective spectacles and goggles falling under this code"

and its condition reads:
> "Goods that are COVID-19 critical. Check PI footnote for coverage."

The suspension therefore does **not** cover prescription spectacles or sunglasses.

---

### Q6. UK refund route and retrospective proofs

### 6.1 Legal basis for repayment
S11, TCBTA 2018 Sch 6 para 10(1):
> "HMRC Commissioners must make regulations about—
> (a) the repayment of import duty, and
> (b) the repayment of interest paid in respect of import duty,
> in specified cases if a claim for the purpose is made and other specified conditions are met."

S10, SI 2018/1248, reg 50, "Lower rate of import duty available":
> "(1) Paragraph (2) applies where a notification of liability to pay import duty states an amount of duty in respect of goods which is greater than the amount correctly due because by mistake an incorrect rate of import duty was applied.
> (2) The difference between the correct and incorrect amount of duty is the amount which may be remitted or repaid."

Reg 55(1)–(2):
> "(1) Paragraph (2) applies in relation to a liability to import duty in respect of which a payment has been made.
> (2) An application may be made to HMRC to repay (in whole or part) the payment by virtue that a reduced duty case applies."

Reg 57(2):
> "An application for repayment of duty may be made by a person who has paid some or all of the payment to which the application relates."

Reg 59(1) and 59(4):
> "(1) Subject to paragraphs (2) to (4), an application for remission or repayment of duty must be made by no later than the end of the following periods beginning with the day after the date of the notification of liability to pay import duty in respect of the goods—
> (a) except where sub-paragraph (b) applies, three years;"
> "(4) Where by virtue of force majeure or unforeseeable circumstances it would be unreasonable to expect a person to make an application in time, HMRC may, on written request by the person which gives reasons for the request, allow the person to make the application out of time."

### 6.2 HMRC procedure (S12)
> "The time limit for submitting a claim for repayment of overpaid duty and VAT is:
> 3 years for overpayments"
> "in the Customs Declaration service — if you have an EORI number and this is where the declaration was made"
> "You must claim using online form C285:
> if you do not have an EORI number registered to you
> if you're a private individual"
> "If you're VAT registered, you cannot reclaim overpaid import VAT using the C285 form or the online services."
> "Repayments of import duty and VAT can only be made to a UK bank account."

S12 also says private individuals can claim if "the goods were not delivered by Parcelforce or Royal Mail" and "For goods delivered by Parcelforce or Royal Mail, complete form BOR286."

S13:
> "You may be able to claim back some or all of the Customs Duty if you paid it but later get a valid proof of origin."

### 6.3 Retrospective preference: TCA
S8, Article 55(2):
> "By way of derogation from paragraph 1 of this Article, if the importer did not make a claim for preferential tariff treatment at the time of importation, the importing Party shall grant preferential tariff treatment and repay or remit any excess customs duty paid provided that:
> (a) the claim for preferential tariff treatment is made no later than three years after the date of importation, or such longer time period as specified in the laws and regulations of the importing Party;
> (b) the importer provides the basis for the claim as referred to in Article 54(2); and
> (c) the product would have been considered originating and would have satisfied all other applicable requirements within the meaning of Section 1 of this Chapter if it had been claimed by the importer at the time of importation."

S9 (HMRC):
> "However, a claim can also be made after importation as long as it is made within 3 years of the importation date and accompanied with a valid proof of origin. In those circumstances any duties would be repaid to the importer."
> "A statement on origin may be made out before, at the same time as, or after the products that it relates to are exported. For imports to the UK it will be valid for 2 years from the date it was made out. For exports to the EU it will be valid for 12 months."
> "The statement on origin must be valid when the claim for preferential tariff treatment is made. This might be either the time when:
> the import declaration in respect of the originating products is accepted by the customs authorities
> an application for repayment or remission of customs duties is submitted"

Condition (c) of Art 55(2) includes the non-alteration rule (Art 52), which sits in Section 1. A retrospective TCA claim therefore cannot cure Case B.

### 6.4 Retrospective preference: UK–CH (S3)
- Art 18(6) (quoted in Q3): a retrospective origin declaration is allowed "on condition that it is presented in the importing country within two years after the importation of the products to which it relates."
- Article 21(1)(a) and 21(3) cover retrospective EUR.1 certificates.

Art 21(1)(a) (p. 26):
> "it was not issued at the time of exportation because of errors or involuntary omissions or special circumstances;"

Art 21(3) (p. 27):
> "The customs authorities may issue a movement certificate EUR.1 retrospectively within two years from the date of exportation and only after verifying that the information supplied in the exporter’s application complies with that in the corresponding file."

Art 21(4) (p. 27):
> "In addition to the requirement under Article 20(3), movement certificates EUR.1 issued retrospectively shall be endorsed with the following phrase: “ISSUED RETROSPECTIVELY”."

Art 23(1) (10-month validity from making out) is quoted in Q3.

**Author's reading:** a UK–CH preference can be claimed after import only if both of these hold:
- the UK repayment claim is made within 3 years of the notification of liability (reg 59(1)(a)), and
- the UK–CH proof is presented within the protocol limits: a retrospective origin declaration within 2 years after importation (Art 18(6)), or a retrospective EUR.1 issued within 2 years of exportation (Art 21(3)). In either case the proof must be submitted within 10 months of being made out or issued (Art 23(1)).

The binding limit for UK–CH is therefore the 2 years. For the TCA it is 3 years (Art 55(2)(a)).

---

### Open ambiguities
1. **"Simple assembly" (UK–CH Art 6(1)(p))**: the fetched text has no definition. Whether fitting EU-made edged lenses into frames in Switzerland is "simple" is a question of fact and is decisive for Case A. If it is simple, Art 7(2) applies a value-added test. The Art 1(m) definition of value added deducts only the materials originating in the Party or Annex VIII country, so it is unclear how non-originating Chinese frames are treated under Art 7(2) compared with Art 2/Art 6.
2. **Article 8 cumulation conditions for the EU-made lenses**: Art 8(1)(b) requires EU origin under "identical" rules. Art 8(2) admits PEM Appendix I/II rules, "or other rules ... subsequently agreed", and its footnote admits TCA rules. Whether lenses that are EU-originating under the EU–CH Protocol 3 as now amended (revised PEM / transitional rules) satisfy Art 8 was not confirmed. Neither the EU–CH Protocol 3 text nor the Swiss notice (fedlex) was fetched.
3. **Art 7(7) for Case B**: Art 7(7) says EU-origin goods "retain their origin" when re-exported unaltered, but the proof provisions (Arts 17(1), 18(2), 20(4)) refer to products "originating in a Party". Whether a Swiss exporter may give a UK–CH proof declaring EU origin for the UK–CH 0% rate is not settled in the fetched sources. I read it as no.
4. **TCA article numbering**: the ORIG.x labels were not verified against the OJ L 444 provisional text (not fetched). Quotes use the OJ L 149 numbering (Arts 38, 52, 54–58, Annex 7).
5. **Which reduced duty case applies to a late preference claim**: reg 50 ("by mistake an incorrect rate of import duty was applied") is the natural fit. I found no HMRC text in the fetched sources expressly mapping late preference claims to reg 50.
6. **Swiss-side sources**: the Swiss approved-exporter procedure (BAZG) and the Swiss publication of Decision 2/2021 were NOT FETCHED.
7. **Tariff RoO tool**: it still shows a legacy 40% rule for 9004 next to the current CTH-or-50% rule. The treaty text (S3) governs.
8. **Small consignments**: the TCA Art 60(1)(c) UK "low value consignments" waiver depends on UK domestic limits, which were not fetched.

---

## C. EU repayment and returned goods, Canada, United States


Access date for every source below: 2026-12-10. Quotes are copied verbatim from the fetched text (HTML converted to text, or `pdftotext -layout` for PDFs). Line breaks within a single PDF page were joined; no quote spans a PDF page break. Text marked "Author's reading" is my interpretation, not a quote.

Facts assumed: a seller in Switzerland ships (a) glasses made in an EU member state (EU origin), imported into CH, then sent unaltered to EU and Canadian buyers; (b) glasses assembled in CH (Swiss origin assumed).

---

### Q1. EU repayment of import duty not legally owed (UCC Arts 116, 117, 121) and proof of preference presented after release

### Sources
- Regulation (EU) No 952/2013 (UCC), consolidated text **CELEX 02013R0952-20221212**. This is the latest consolidation listed on the EUR-Lex "ALL" page (versions found: 20131030, 20161224, 20190515, 20200101, 20221212).
  URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02013R0952-20221212
  Version header on the page: "Consolidated TEXT: 32013R0952 — EN — 12.12.2022"
- EU–Switzerland FTA 1972, consolidated **CELEX 01972A0722(03)-20260201**, Protocol 3.
  URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:01972A0722(03)-20260201
- PEM Convention as amended: Decision No 1/2023 of the PEM Joint Committee of 7 December 2023, OJ L 2024/390. Its amendments apply from 1 January 2025.
  URL: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=OJ:L_202400390

### UCC Art 116(1): grounds for repayment
> "Subject to the conditions laid down in this Section, amounts of import or export duty shall be repaid or remitted on any of the following grounds: (a) overcharged amounts of import or export duty; (b) defective goods or goods not complying with the terms of the contract; (c) error by the competent authorities; (d) equity."

Art 116(2):
> "The customs authorities shall repay or remit the amount of import or export duty referred to in paragraph 1 where it is EUR 10 or more, except where the person concerned requests the repayment or remission of a lower amount."

Art 116(4), repayment on the authorities' own initiative:
> "Subject to the rules of competence for a decision, where the customs authorities themselves discover within the periods referred to in Article 121(1) that an amount of import or export duty is repayable or remissible pursuant to Articles 117, 119 or 120 they shall repay or remit on their own initiative."

Art 116(6), no interest as a rule:
> "Repayment shall not give rise to the payment of interest by the customs authorities concerned."

### UCC Art 117: overcharged amounts
Art 117(1):
> "An amount of import or export duty shall be repaid or remitted insofar as the amount corresponding to the customs debt initially notified exceeds the amount payable, or the customs debt was notified to the debtor contrary to point (c) or (d) of the second subparagraph of Article 102(1)."

Art 117(2), favourable tariff measures:
> "Where the application for repayment or remission is based on the existence, at the time when the declaration for release for free circulation was accepted, of a reduced or zero rate of import duty on the goods under a tariff quota, a tariff ceiling or other favourable tariff measures, repayment or remission shall be granted provided that, at the time of lodging the application accompanied by the necessary documents, either of the following conditions are fulfilled: (a) in the case of a tariff quota, its volume has not been exhausted; (b) in other cases, the rate of duty normally due has not been re-established."

### UCC Art 121(1): the 3-year time limit
> "Applications for repayment or remission in accordance with Article 116 shall be submitted to the customs authorities within the following periods: (a) in the case of overcharged, amounts of import or export duty, error by the competent authorities or equity, within three years of the date of notification of the customs debt;"

The second subparagraph (extension):
> "The period specified in points (a) and (b) of the first subparagraph shall be extended where the applicant provides evidence that he or she was prevented from submitting an application within the prescribed period as a result of unforeseeable circumstances or force majeure."

### UCC Art 173(3): amending the declaration after release (alternative route)
> "Upon application by the declarant, within three years of the date of acceptance of the customs declaration, the amendment of the customs declaration may be permitted after release of the goods in order for the declarant to comply with his or her obligations relating to the placing of the goods under the customs procedure concerned."

### UCC Art 119(2)–(3): error by the authorities (only where Art 117(2) fails)
> "Where the conditions laid down in Article 117(2) are not fulfilled, repayment or remission shall be granted where failure to apply the reduced or zero rate of duty was as a result of an error on the part of the customs authorities and the customs declaration for release for free circulation contained all the particulars and was accompanied by all the documents necessary for application of the reduced or zero rate."

### EU–CH: which origin rules apply (Protocol 3)
Protocol 3, Art 1(1), consolidated 01.02.2026:
> "For the purpose of implementing the Agreement, Appendix I and the relevant provisions of Appendix II to the Regional Convention on pan-Euro-Mediterranean preferential rules of origin ( 1 ) ('the Convention'), as last amended and published in the Official Journal of the European Union, shall apply."

(The "( 1 )" is the footnote marker as rendered.) Art 2(1) also allows the alternative "Transitional rules" in Appendix A: "products which acquire preferential origin in accordance with the alternative applicable rules of origin set out in Appendix A to this Protocol ('Transitional rules') shall also be considered as originating in the European Union or in Switzerland."

**Author's reading:** because of the dynamic reference "as last amended", the PEM Convention as amended by Decision 1/2023 (in force 1 Jan 2025) applies. The article numbers below come from that amended Appendix A text (OJ L 2024/390). The Transitional rules use different article numbers. Check which set the proof was issued under.

### PEM (as amended): proof of origin presented after export or importation
Art 18(6), retrospective origin declaration:
> "An origin declaration may be made out by the exporter when the products to which it relates are exported, or after exportation (the “retrospective origin declaration”) on condition that it is presented in the importing Contracting Party within two years after the importation of the products to which it relates."

Art 21(3), EUR.1 issued retrospectively:
> "The customs authorities may issue a movement certificate EUR.1 retrospectively within two years from the date of exportation and only after verifying that the information supplied in the exporter’s application complies with that in the corresponding file."

Art 23, validity and belated presentation:
> "1.   A proof of origin shall be valid for ten months from the date of issue or making out in the exporting Contracting Party, and shall be submitted within that period to the customs authorities of the importing Contracting Party."
> "2.   Proofs of origin which are submitted to the customs authorities of the importing Contracting Party after the period of validity mentioned in paragraph 1 may be accepted for the purpose of applying the tariff preferences, where failure to submit those documents by the final date set is due to exceptional circumstances."
> "3.   In other cases of belated presentation, the customs authorities of the importing Contracting Party may accept the proofs of origin where the products have been presented to customs before the said final date."

Art 25, importation requirements:
> "Proofs of origin shall be submitted to the customs authorities of the importing Contracting Party in accordance with the procedures applicable in that Party."

Art 18(1)(b), who may make out an origin declaration without approved-exporter status:
> "by any exporter for any consignment consisting of one or more packages containing originating products the total value of which does not exceed EUR 6 000."

Art 7(7), EU-origin goods passing unaltered through CH:
> "Products originating in one of the Contracting Parties referred to in paragraph 1 which do not undergo any working or processing in the exporting Contracting Party shall retain their origin if exported into one of the other Contracting Parties."

Art 27(1), small consignments between private persons:
> "Products sent as small packages from private persons to private persons or forming part of travellers’ personal luggage shall be admitted as originating products without requiring the submission of a proof of origin, provided that such products are not imported by way of trade [...]"
(The [...] marks an omission. This exemption does not cover B2C sales "by way of trade".)

### Q1 answer (author's reading)
- The UCC has no article that literally says "the proof of origin may be submitted after importation". Preference claimed after release runs through repayment for **overcharged amounts, Art 116(1)(a) + Art 117(1)**, within **3 years of notification of the customs debt (Art 121(1)(a))**. Art 117(2) adds conditions where the claim rests on a "favourable tariff measure". The declarant can also seek **amendment of the declaration after release, Art 173(3)**, within 3 years of acceptance. If neither works because of an authority error, Art 119(2) applies.
- The binding limit on late proof comes from the origin protocol, not from the UCC. Under the amended PEM rules applied by EU–CH Protocol 3:
  - a retrospective origin declaration must be presented within **2 years after importation** (Art 18(6));
  - a retrospective EUR.1 must be issued within **2 years from exportation** (Art 21(3));
  - proof is valid for 10 months. Belated proofs are accepted for exceptional circumstances, or where the goods were presented before the final date (Art 23).
  In practice, then, the UCC's 3-year repayment window is limited by the protocol's 2-year window for retrospective proof.
- Who issues the proof:
  - **Swiss-origin glasses:** the Swiss exporter (approved exporter, or any exporter for consignments up to EUR 6 000) issues the proof.
  - **EU-made glasses re-sent from CH unaltered:** under PEM Art 7(7) they "retain their origin" (EU). Whether the EU grants EU–CH preference to goods of EU origin coming back from CH under a Swiss proof stating EU origin was not confirmed from a primary source. See the open items. Returned goods relief (Q2) is the cleaner route for them.
- I did not find any provision in Delegated Reg 2015/2446 or Implementing Reg 2015/2447 that governs late presentation of proof for the EU–CH/PEM agreements. The "retrospective" hits in IA 2015/2447 concern the GSP and autonomous arrangements.

---

### Q2. Returned goods relief: UCC Art 203, DA Art 158–159, IA Art 253

### Sources
- UCC consolidated 02013R0952-20221212 (URL above).
- Delegated Reg (EU) 2015/2446, consolidated **02015R2446-20261101** (latest listed; "02015R2446 — EN — 01.11.2026 — 014.001").
  URL: https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX:02015R2446-20261101
- Implementing Reg (EU) 2015/2447, consolidated **02015R2447-20260701** (latest listed; "02015R2447 — EN — 01.07.2026 — 016.001").
  URL: https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX:02015R2447-20260701

### UCC Art 203
Art 203(1):
> "Non-Union goods which, having originally been exported as Union goods from the customs territory of the Union, are returned to that territory within a period of three years and declared for release for free circulation shall, upon application by the person concerned, be granted relief from import duty."

> "The first subparagraph shall apply even where the returned goods represent only a part of the goods previously exported from the customs territory of the Union."

Art 203(2):
> "The three-year period referred to in paragraph 1 may be exceeded in order to take account of special circumstances."

Art 203(5):
> "The relief from import duty shall be granted only if goods are returned in the state in which they were exported."

Art 203(6):
> "The relief from import duty shall be supported by information establishing that the conditions for the relief are fulfilled."

Art 204 (CAP goods; not relevant to eyewear):
> "Relief from import duty provided for in Article 203 shall not be granted to goods which have benefited from measures laid down under the common agricultural policy involving their export out of the customs territory of the Union, except where otherwise provided in specific cases."

### DA 2015/2446 Art 158 ("same state", Art 203(5) UCC)
Art 158(1):
> "Goods shall be considered to be returned in the state in which they were exported where, after having been exported from the customs territory of the Union, they have not received a treatment or handling other than that altering their appearance or necessary to repair them, restore them to good condition or maintain them in good condition."

Art 158(3):
> "Where the goods referred to in paragraph 1 or 2 have undergone treatment or handling that would have rendered them liable to import duty if they had been placed under the outward processing procedure, those goods shall be considered to be returned in the state in which they were exported only on the condition that that treatment or handling, including the incorporation of spare parts, does not exceed what is strictly necessary to enable the goods to be used in the same way as at the time of export from the customs territory of the Union."

DA Art 159 covers only goods that benefited from CAP measures on export ("Goods which on export benefited from measures laid down under the common agricultural policy (Article 204 of the Code)"). It does not apply here.

### IA 2015/2447 Art 253 (information required; INF3)
Art 253(1):
> "The declarant shall make the information establishing that the conditions for relief from import duty have been fulfilled available to the customs office where the customs declaration for release for free circulation is lodged."

Art 253(2):
> "The information referred to in paragraph 1 may be provided by any of the following means: (a) access to the relevant particulars of the customs or re-export declaration on the basis of which the returned goods were originally exported or re-exported from the customs territory of the Union; (b) a print out, authenticated by the competent customs office, of the customs or re-export declaration on the basis of which the returned goods were originally exported or re-exported from the customs territory of the Union; (c) a document issued by the competent customs office, with the relevant particulars of that customs declaration or re-export declaration; (d) a document issued by the customs authorities certifying that the conditions for the relief from import duty have been fulfilled (information sheet INF3)."

Art 253(3):
> "Where information available to the competent customs authorities establishes that the goods declared for release for free circulation were originally exported from the customs territory of the Union and at that time fulfilled the conditions for being granted relief from import duty as returned goods, the information referred to in paragraph 2 shall not be required."

### Q2 answer (author's reading)
- **On the text, yes, in principle.** Glasses made in the EU and exported to CH as Union goods are "Non-Union goods which, having originally been exported as Union goods", once they leave the Union. If they come back unaltered within 3 years of that export and are declared for release for free circulation, they can get import duty relief "upon application by the person concerned".
- **Who may apply.** Art 203 says "the person concerned". It does not require the returning importer or declarant to be the original exporter, and it contains no ownership-continuity test. Art 203(1) second subparagraph covers partial returns. A sale to a different EU buyer is not excluded by the text. Some Member State practice is said to be stricter; I did not verify this.
- **Practical hurdle: the evidence.**
  - The declarant must show the original EU export, i.e. the EU manufacturer's export declaration (MRN) or an INF3 (IA Art 253(2)). The Swiss seller needs the EU manufacturer to provide the export particulars for each unit or batch.
  - For B2C parcels this is probably impractical at item level unless units are traceable to specific export MRNs.
  - The 3-year clock runs from the EU manufacturer's export, not from the Swiss sale.
- **Same state.** Glasses that are unaltered, or only relabelled or repackaged, fall within DA Art 158(1). Fitting prescription lenses in CH into EU-made frames would likely not be "the state in which they were exported" (Art 203(5)). In that case the product is the assembled Rx glasses, and the relief at most covers nothing or only a part, which needs case-specific analysis.
- **Scope.** The relief is from **import duty** only. Import VAT relief for returned goods falls under separate VAT rules that I did not research. See the open items.
- **Alternative.** For EU-made goods, PEM preference with an origin statement showing EU origin (PEM Art 7(7)) is a possible alternative. Its availability on EU import was not confirmed (see Q1).

---

### Q3. Canada

### Q3(a). Rates: MFN is **not** Free (5%); CEUT and SLT are Free
Source: CBSA, Departmental Consolidation of the Customs Tariff 2026, **T2026-3 (Effective date: 2026-12-01)**, complete PDF. Page header: "Revised December 01, 2026 / Issued December 01, 2026", chapter 90 page "90 - 06" for 9004.90.90.
URL: https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/2026/01-99/01-99-2026-3-eng.pdf
(Menu page listing versions: https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/2026/menu-eng.html, which shows "T2026-3 Effective date: 2026-12-01". The PDF has the warning "it is prepared for convenience of reference only and that, as such, has no official sanction". The legal text is the Customs Tariff schedule on laws-lois, which I did not fetch.)

Tariff lines (columns: tariff item, SS, description, unit, MFN, applicable preferential tariffs):
> "9004.10.00   00 -Sunglasses   NMB   5%   CCCT, LDCT, GPT, UST, MXT, CIAT, CT, CRT, IT, NT, SLT, PT, COLT, JT, PAT, HNT, KRT, CEUT, UAT, CPTPT, UKT, CPUKT, IDT: Free"

> "9004.90.90   ---Other   5%   CCCT, LDCT, GPT, UST, MXT, CIAT, CT, CRT, IT, NT, SLT, PT, COLT, JT, PAT, HNT, KRT, CEUT, UAT, CPTPT, UKT, CPUKT, IDT: Free"
> (statistical suffixes: "10 -----Goggles, of a kind used in sports NMB" / "90 -----Other NMB")

For comparison (not corrective):
> "9004.90.10   00 ---Prismatic eyeglasses for reading; Safety goggles and safety spectacles, designed for use by workers employed in hazardous work   NMB   Free"

Abbreviations, from the same PDF:
> "CEUT                      Canada-European Union Tariff"
> "SLT                   Switzerland Liechtenstein Tariff"

Country table:
> "Czech Republic               CZ               MFN                                             CIAT, CEUT"
> "Switzerland                 CH               MFN                                                 CIAT, IT, NT, SLT"

The same rates (5% MFN; CEUT and SLT Free) appear in the T2026 HTML chapter 90 page dated 2026-01-01: https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/2026/html/00/ch90-eng.html

**Answer.**

| Line | MFN | CEUT | SLT |
|---|---|---|---|
| Sunglasses 9004.10.00 | 5% | Free | Free |
| Rx/corrective glasses 9004.90.90 (author's classification) | 5% | Free | Free |

The preference question is therefore **not moot**. I found no relief for 9004 in chapter 99 (T2026 ch99 HTML searched for "spectacle", "eyeglass", "ophthalm", "9004"; no hits).

### Q3(b). Origin conditions

#### CETA (EU-made glasses), Protocol on rules of origin and origin procedures
URL: https://www.international.gc.ca/trade-commerce/trade-agreements-accords-commerciaux/agr-acc/ceta-aecg/text-texte/P1.aspx?lang=eng (page "Date modified: 2017-10-03")

Art 1, definition:
> "exporter means an exporter located in the territory of a Party;"

Art 14(1), transport through a third country:
> "A product that has undergone production that satisfies the requirements of Article 2 shall be considered originating only if, subsequent to that production, the product: does not undergo further production or any other operation outside the territories of the Parties, other than unloading, reloading, or any other operation necessary to preserve it in good condition or to transport the product to the territory of a Party; and remains under customs control while outside the territories of the Parties."

Art 14(2):
> "The storage of products and shipments or the splitting of shipments may take place where carried out under the responsibility of the exporter or of a subsequent holder of the products and the products remain under customs control in the country or countries of transit ."

Art 22, proof of transit:
> "Each Party, through its customs authority, may require an importer to demonstrate that a product for which the importer claims preferential tariff treatment was shipped in accordance with Article 14 by providing: carrier documents, including bills of lading or waybills, indicating the shipping route and all points of shipment and transhipment prior to the importation of the product; and when the product is shipped through or transhipped outside the territories of the Parties, a copy of the customs control documents indicating to that customs authority that the product remained under customs control while outside the territories of the Parties."

Art 18(1)–(2), origin declaration:
> "1. Products originating in the European Union, on importation into Canada, and products originating in Canada, on importation into the European Union, benefit from preferential tariff treatment of this Agreement on the basis of a declaration ("origin declaration"). 2. The origin declaration is provided on an invoice or any other commercial document that describes the originating product in sufficient detail to enable its identification."

Art 19(1), who completes it:
> "An origin declaration as referred to in Article 18.1 shall be completed: in the European Union, by an exporter in accordance with the relevant European Union legislation; and in Canada, by an exporter in accordance with Part V of the Customs Act ,R.S.C., 1985, c. 1 (2nd Supp.)."

Art 21(4), refund if the declaration was missing at importation:
> "A Party shall, in conformity with its laws, provide that, if a product would have qualified as an originating product when it was imported into the territory of that Party but the importer did not have an origin declaration at the time of importation, the importer of the product may, within a period of time of no less than three years after the date of importation, apply for a refund of duties paid as a result of the product not having been accorded preferential tariff treatment."

Annex 2, text of the origin declaration (English):
> "(Period: from___________ to __________(1)) The exporter of the products covered by this document (customs authorisation No ...(2)) declares that, except where otherwise clearly indicated, these products are of ...(3) preferential origin. …………………………………………………………….............................................(4) (Place and date) ...……………………………………………………………………..............................(5) (Signature and printed name of the exporter)"

Footnote (2):
> "For EU exporters: When the origin declaration is completed by an approved or registered exporter the exporter's customs authorisation or registration number must be included."

Annex 5 PSR, Chapter 90:
> "90.03-90.33 A change from any other heading; or A change from within any one of these headings, whether or not there is also a change from any other heading, provided that the value of non-originating materials classified in the same heading as the final product does not exceed 50 per cent of the transaction value or ex-works price of the product."

**Author's reading (EU-made goods shipped from CH to Canada).** CEUT is very likely **unavailable**, so MFN 5% applies, for two reasons:
1. Under Art 14(1) the goods must remain "under customs control while outside the territories of the Parties". Goods imported into CH and cleared for Swiss free circulation are not under customs control. Only a shipment held under Swiss customs control (bonded warehouse or transit) could keep CETA origin, and only with an origin declaration from an exporter located in the EU (Art 1; Art 19(1)).
2. The Swiss seller cannot itself make the CETA origin declaration, because it is not an "exporter located in the territory of a Party".

#### Canada–EFTA FTA (Swiss-assembled glasses)
- Annex C: https://www.international.gc.ca/trade-commerce/trade-agreements-accords-commerciaux/agr-acc/european-association-europeenne/fta-ale/annex-c-annexe.aspx?lang=eng (page "Date modified: 2017-02-28")
- Appendix I (PSR): .../fta-ale/annex-c_1-annexe.aspx?lang=eng
- Appendix II (declaration text): .../fta-ale/annex-c_2-annexe.aspx?lang=eng

Appendix I, heading 90.04:
> "90.04 A change from any other chapter; or A change from any other heading within Chapter 90, whether or not there is also a change from any other chapter, provided that the value of the non-originating materials of Chapter 90 does not exceed 50 % of the transaction value or ex-works price of the product."

Annex C Art 14, transport through a non-Party:
> "An originating product that has been transported through the territory of a non-Party shall be considered as non-originating unless it can be demonstrated that: (a) the product underwent no further production or other operation in the territory of that non-Party, other than unloading, splitting up of loads, reloading or any other operation necessary to preserve it in good condition; and (b) the product remained under customs control while outside the territories of the Parties."

Annex C Art 16(1), origin declaration:
> "An exporter in the territory of a Party of an originating product shall, for the purposes of obtaining preferential tariff treatment for that product in the territory of another Party, complete a proof of origin for that product in the form of an origin declaration in either linguistic version provided in Appendix II."

Art 16(3):
> "An origin declaration may be completed by an exporter for multiple shipments of identical originating products to the same importer in the territory of another Party that take place within a period not exceeding 12 months as specified by the exporter in that declaration."

Appendix II, English text:
> "The exporter of the products covered by this document [customs authorization No ...] 1 declares that, except where otherwise clearly indicated, these products are of Canada/EFTA preferential origin 2 ."

**Author's reading.**
- **Swiss-assembled glasses:** SLT Free if the 90.04 rule is met and the Swiss exporter completes the Appendix II declaration.
- **Frames of heading 90.03 plus lenses of 90.01 assembled into 9004 glasses:** this is a change of heading within Chapter 90. It qualifies only if non-originating Chapter 90 materials are at most 50% of the transaction value or ex-works price. EU-origin components count as **non-originating** under Canada–EFTA, which has no EU cumulation. That means the 50% test can bite.
- **EU-made glasses re-shipped unaltered from CH:** not Swiss-originating under Canada–EFTA, so MFN 5% (unless CETA conditions are somehow met; see above).

---

### Q4. US: Chapter 99 measures in force on 2026-12-10 for HTSUS 9004.10.00 / 9004.90.00

### Base (column 1-General) rates
Source: USITC HTS REST API, current release "2026 HTS Revision 24" (release date 12/07/2026). URL: https://hts.usitc.gov/reststop/search?keyword=9004 (release list: https://hts.usitc.gov/reststop/releaseList)
- 9004.10.00.00 "Sunglasses": general "2%"; special "Free (A,AU,BH,CL,CO,D,E,IL,JO,JP,KR,MA,OM,P,PA,PE,S,SG)"; footnotes: none.
- 9004.90.00 "Other": general "2.5%"; special "Free (A*,AU,BH,CL,CO,D,E,IL,JO,JP,KR,MA,OM,P,PA,PE,S,SG)" (stat suffixes .10 "Safety glasses or safety goggles", .90 "Other").

### Measure in force: Section 301 "forced labor" tariffs (from 24 July 2026)
Sources:
- Presidential Memorandum of July 23, 2026, FR Doc. 2026-15274, published 91 FR (July 28, 2026). PDF: https://public-inspection.federalregister.gov/2026-15274.pdf ; FR page: https://www.federalregister.gov/documents/2026/07/28/2026-15274/actions-by-the-united-states-in-the-investigations-under-section-301-of-the-trade-act-of-1974-of-the
- USTR Notice of Action, FR Doc. 2026-15181, 91 FR 47318 (July 28, 2026): https://www.govinfo.gov/content/pkg/FR-2026-07-28/html/2026-15181.htm
- CBP CSMS # 69326983 "GUIDANCE: Section 301 Forced Labor Import Duties": https://content.govdelivery.com/accounts/USDHSCBP/bulletins/421d887

Memorandum Sec. 1(a)(ii):
> "For a product of the European Union or Taiwan, where such product's MFN tariff is less than 10 percent, the Trade Representative shall impose a section 301 tariff pursuant to these investigations so that the sum of the MFN tariff and the section 301 tariff shall be 10 percent, [...] For a product of Japan, Korea, or Switzerland, where such product's MFN tariff is less than 12.5 percent, the Trade Representative shall impose a section 301 tariff pursuant to these investigations so that the sum of the MFN tariff and the tariff imposed pursuant to these investigations shall be 12.5 percent,"

Annex, effective date:
> "Effective with respect to goods entered for consumption, or withdrawn from warehouse for consumption, on or after 12:01 a.m. eastern time on July 24, 2026, subchapter III of chapter 99 of the Harmonized Tariff Schedule of the United States (HTSUS) is modified as follows:"

Heading 9903.05.39 (EU), rate "10%":
> "Except for products described in headings 9903.05.85–9903.05.92 and 9903.05.97, articles the product of a member state of the European Union, with an ad valorem (or ad valorem equivalent) rate of duty under column 1 less than 10 percent, as provided for in U.S. note 52 to this subchapter"

Heading 9903.05.74 (Switzerland), rate "12.5%":
> "Except for products described in headings 9903.05.85–9903.05.92 and 9903.05.98, articles the product of Switzerland, with an ad valorem (or ad valorem equivalent) rate of duty under column 1 less than 12.5 percent, as provided for in U.S. note 52 to this subchapter"

U.S. note 52(k):
> "For headings 9903.05.39 and 9903.05.76, articles for which the applicable column 1 duty rate is less than 10 percent, the sum of the column 1 duty rate and the additional ad valorem rate of duty is 10 percent ad valorem."
> "For headings 9903.05.49, 9903.05.71 and 9903.05.74, articles for which the applicable column 1 duty rate is less than 12.5 percent, the sum of the column 1 duty rate and the additional ad valorem rate of duty is 12.5 percent ad valorem."

CSMS wording:
> "9903.05.39 :   Except for products described in headings 9903.05.85–9903.05.92 and 9903.05.97, articles the product of a member state of the European Union, with an ad valorem (or ad valorem equivalent) rate of duty under column 1 less than 10 percent, as provided for in U.S. note 52 to this subchapter, will be assessed a combined column one and Section 301 duty rate of 10% ."
> "9903.05.74 :   Except for products described in headings 9903.05.85–9903.05.92 and 9903.05.98, articles the product of Switzerland, with an ad valorem (or ad valorem equivalent) rate of duty under column 1 less than 12.5 percent, as provided for in U.S. note 52 to this subchapter, will be assessed a combined column one and Section 301 duty rate of 12.5% ."

**Exemption check.** I searched the memorandum annex text for "9004", "90.04" and "chapter 90". The only chapter 90 lines are 9001.90.xx and 9002.90.xx in note 52(b). The EU exemption list (note 52(j)(2), heading 9903.05.97) and the Swiss list (note 52(j)(3), heading 9903.05.98) do not contain 9004. **Author's reading:** 9004 is not exempt.

Both headings are present in HTS Rev 24 (fetched via the REST API): 9903.05.39 "10%", 9903.05.74 "12.5%".

**Resulting all-in rates (author's computation):**

| Origin | Heading | 9004.90.00 (Rx) | 9004.10.00 (sunglasses) |
|---|---|---|---|
| CZ (EU) | 9903.05.39 | 10% total (2.5% MFN + 7.5% s301) | 10% total (2% + 8%) |
| CH | 9903.05.74 | 12.5% total (2.5% + 10%) | 12.5% total (2% + 10.5%) |

### Country of ORIGIN, not country of export
- Each heading is drafted as "articles the product of a member state of the European Union" or "articles the product of Switzerland" (quotes above).
- U.S. note 52(a) (memorandum annex):
  > "Except as provided in headings 9903.05.85–9903.06.21 and in subdivisions (b) through (k) of this note, and other than products for personal use included in accompanied baggage of persons arriving in the United States, headings 9903.05.20–9903.05.84 impose additional ad valorem rates of duty on imports of all products of the countries provided for in these headings."
- **Author's reading:** EU-made glasses shipped from CH fall under 9903.05.39 (EU, 10% all-in), not 9903.05.74. The US determines "product of" by non-preferential origin (substantial transformation). Swiss "assembly" of EU frames and lenses may not change US origin. If it does not, the goods stay EU origin at 10%. Origin must be determined case by case. This conflicts with the "assumed Swiss origin" fact, which reflects EU/PEM rules, not US rules.

### Measures NOT in force on 2026-12-10
1. **IEEPA duties, including the EU 15% all-in (9903.02.19/9903.02.20) and Switzerland 15% (9903.02.82/9903.02.83).** The Supreme Court decided Learning Resources, Inc. v. Trump on 02/20/2026 (https://www.supremecourt.gov/opinions/25pdf/24-1287_4gcj.pdf; opinion PDF not fetched by me, holding taken from search result: "IEEPA does not authorize the President to impose tariffs"). Executive Order "Ending Certain Tariff Actions" (https://www.whitehouse.gov/presidential-actions/2026/02/ending-certain-tariff-actions/), Sec. 1:
   > "the additional ad valorem duties imposed pursuant to IEEPA in Executive Order 14193, as amended; Executive Order 14194, as amended; Executive Order 14195, as amended; Executive Order 14245; Executive Order 14257, as amended; Executive Order 14323, as amended; Executive Order 14329, as amended; Executive Order 14380; and Executive Order 14382 shall no longer be in effect and, as soon as practicable, shall no longer be collected."

   Note: HTS Rev 24 still lists 9903.02.20 ("15%", "articles the product of the European Union [...] less than 15 percent") and 9903.02.83 ("15%", "articles the product of Switzerland [...] less than 15 percent") with no effective-period field. **Author's reading:** these entries are retained for past entries and refunds. They are not collectable after the EO. I did not trace the exact HTS deletion or CBP CSMS ending collection.
2. **Section 122 surcharge (9903.03.01, +10%).** Proclamation 11012, FR Doc. 2026-03824 (https://public-inspection.federalregister.gov/2026-03824.pdf), Annex I:
   > "Effective with respect to goods entered for consumption, or withdrawn from warehouse for consumption, on or after 12:01 a.m. eastern standard time on February 24, 2026, through 12:01 a.m. eastern daylight time on July 24, 2026,"

   I found no Act of Congress extending it. It expired by its terms on 24 July 2026, the same moment the Section 301 forced-labor duties began. Caveat: the CBP CSMS #69326983 filing-sequence instruction still says "Followed by the Chapter 99 HTSUS for Section 122,". I read this as generic sequencing text.
3. **Section 301 "structural excess capacity".** This is **proposed only**. USTR press release of Nov 25, 2026 (https://ustr.gov/about/policy-offices/press-office/press-releases/2026/november/ustr-makes-determinations-and-proposes-actions-14-section-301-investigations-relating-structural):
   > "European Union: The Trade Representative proposes that appropriate action to obtain the elimination of the acts, policies, and practices includes to consider applying on all goods of the EU a tariff rate of 15 percent, net of MFN rates and existing Section 301 tariffs, with exemptions for certain goods."

   > "Switzerland: The Trade Representative proposes that appropriate action to obtain the elimination of the acts, policies, and practices includes to consider applying on all goods of Switzerland tariffs of up to 15 percent, net of MFN rates and existing Section 301 tariffs, with exemptions for certain goods."

   > "Written comments are due by January 5, 2027 . USTR will hold hearings about the proposed actions in these investigations on January 25, 2027 , continuing as appropriate."

   Watch item: this could take the all-in rate to about 15% in 2027.
4. **Section 232:** not relevant to 9004 (per instructions; not researched).

### Related: de minimis
CBP interim final rule, FR Doc. 2026-12670 (https://www.federalregister.gov/documents/full_text/text/2026/06/24/2026-12670.txt), SUMMARY:
> "This document amends the U.S. Customs and Border Protection (CBP) regulations to implement an indefinite suspension of the de minimis administrative exemption for imports valued at $800 or less arriving via all modes other than through the international postal network."

A companion rule covers mail (FR Doc. 2026-12669, not fetched). Low-value B2C parcels therefore still need formal or informal entry and pay the duties above.

---

### Open ambiguities / not verified
1. **EU preference for EU-origin goods coming back from CH.** PEM Art 7(7) keeps EU origin when goods are unaltered. I did not confirm from a primary source that EU customs grants EU–CH preferential rates to products of EU origin imported from CH under a Swiss origin declaration. Returned goods relief (Art 203) is the textually clearer route. The MFN rate for 9004 in the EU (CN) was not fetched.
2. **Which origin rules the proof uses.** The amended PEM rules (Decision 1/2023) and the "Transitional rules" (Protocol 3 Appendix A) both apply in EU–CH trade. Article numbers differ between them. The 2-year retrospective windows quoted are from the amended PEM text.
3. **UCC Art 117(2).** Whether "other favourable tariff measures" covers FTA preference, and so triggers the "rate ... not re-established" condition, is not stated in the fetched text.
4. **Returned goods relief.** Whether a person other than the original exporter (Swiss seller or EU consumer) can practically obtain the export particulars (MRN or INF3) is a practical question. Import VAT relief for returned goods (VAT Directive) was not researched and may require that the same person re-imports.
5. **Canada.** I used the CBSA departmental consolidation (no official sanction), not the laws-lois Customs Tariff schedule. Classification of corrective spectacles in 9004.90.90 is the author's reading. Canadian low-value-shipment thresholds and the CETA Art 21(4) refund mechanism under the Customs Act were not fetched.
6. **US.**
   - The Learning Resources holding is quoted from a search-result excerpt; the opinion PDF was not fetched.
   - The exact CBP action ending collection of 9903.02.xx was not traced.
   - I found no FR notice extending Section 122 or modifying 9903.05.39/.74 after 28 July 2026 (searched; none found). This is not proof that none exists.
   - US origin of "Swiss-assembled" glasses depends on substantial transformation and may be EU.
   - 19 CFR 134.1 (country of origin definition) could not be fetched from eCFR.
