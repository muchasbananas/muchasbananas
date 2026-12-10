/**
 * Pinpoint sections for national statutes and guidance cited on goods-rate pages: where in a
 * source's visible text a pinpoint's words must be. Each jurisdiction has its own forms, keyed by
 * the source's `jurisdiction`; a pinpoint that matches none of them resolves to null, which fails
 * the evidence check. As in evidence.ts, every match of a heading yields a candidate span (an
 * index or a cross-reference can repeat a heading's words), and a quote passes if any candidate
 * contains it; a stray match can only end a span early, which fails rather than passes.
 */
import { htmlToVisibleText } from "./evidence.js";

export type Span = readonly [number, number];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Spans from each match of `start` (global) inside `within` to the next match of `end`. */
function between(text: string, within: Span, start: RegExp, end: RegExp): Span[] {
  const [from, limit] = within;
  const slice = text.slice(from, limit);
  const spans: Span[] = [];
  for (const m of slice.matchAll(start)) {
    const s = m.index ?? 0;
    const rest = slice.slice(s + m[0].length);
    const next = rest.search(end);
    spans.push([from + s, next < 0 ? limit : from + s + m[0].length + next]);
  }
  return spans;
}

const all = (text: string): Span => [0, text.length];
const within = (text: string, spans: Span[], start: RegExp, end: RegExp) =>
  spans.flatMap((sp) => between(text, sp, start, end));

// ---------------------------------------------------------------------------
// Spain: BOE consolidated text. "art 91.Uno.1.6º c)" → Artículo 91, apartado Uno ("art 167 bis.Tres"
// for an inserted article);
// "anexo, apartado octavo" → that numbered paragraph of the Annex.
// ---------------------------------------------------------------------------
const ES_APARTADOS = ["Uno", "Dos", "Tres", "Cuatro", "Cinco", "Seis", "Siete", "Ocho", "Nueve"];
const ES_ORDINALS = [
  "Primero",
  "Segundo",
  "Tercero",
  "Cuarto",
  "Quinto",
  "Sexto",
  "Séptimo",
  "Octavo",
  "Noveno",
  "Décimo",
];
const ES_ANY_ARTICLE = / Artículo \d+(?: bis| ter| quater)?\. | ANEXO /;

function es(text: string, pinpoint: string): Span[] | null {
  const art =
    /^art (\d+(?: bis| ter| quater)?)\.(Uno|Dos|Tres|Cuatro|Cinco|Seis|Siete|Ocho|Nueve)\b/.exec(
      pinpoint,
    );
  if (art?.[1] && art[2]) {
    const articles = between(
      text,
      all(text),
      new RegExp(` Artículo ${art[1]}\\. `, "g"),
      ES_ANY_ARTICLE,
    );
    const i = ES_APARTADOS.indexOf(art[2]);
    const next = ES_APARTADOS[i + 1];
    return within(
      text,
      articles,
      new RegExp(` ${art[2]}\\. `, "g"),
      next ? new RegExp(` ${next}\\. `) : /$^/,
    );
  }
  const annex = /^anexo, apartado ([a-zé]+)$/.exec(pinpoint);
  if (annex?.[1]) {
    const word = annex[1][0]?.toUpperCase() + annex[1].slice(1);
    const i = ES_ORDINALS.indexOf(word);
    if (i < 0) return null;
    const next = ES_ORDINALS[i + 1];
    const annexes = between(text, all(text), / ANEXO /g, /$^/);
    return within(
      text,
      annexes,
      new RegExp(` ${word}\\. `, "g"),
      next ? new RegExp(` ${next}\\. `) : /$^/,
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Portugal: Código do IVA on the Portal das Finanças. "art 18.º(1)(a)" → Artigo 18.º, n.º 1;
// "Lista I, verba 2.6" → that item of List I (items are separated by zero-width spaces); "Lista I"
// → the whole List; "despacho conjunto 26026/2006, n.º 1" → a numbered paragraph of that order.
// ---------------------------------------------------------------------------
function pt(text: string, pinpoint: string): Span[] | null {
  const art = /^art (\d+)\.º(?:\((\d+)\))?/.exec(pinpoint);
  if (art?.[1]) {
    const articles = between(
      text,
      all(text),
      new RegExp(`Artigo ${art[1]}\\.º `, "g"),
      /Artigo \d+\.º-?[A-Z]? /,
    );
    const para = art[2];
    if (!para) return articles;
    return within(
      text,
      articles,
      new RegExp(`(?:^|[\\s\\u200b])${para} - `, "g"),
      new RegExp(`[\\s\\u200b]${Number(para) + 1} - `),
    );
  }
  const item = /^Lista (I|II)(?:, verba (\d+(?:\.\d+)*))?$/.exec(pinpoint);
  if (item?.[1]) {
    const lists = between(
      text,
      all(text),
      new RegExp(`LISTA ${item[1]} BENS`, "g"),
      item[1] === "I" ? /LISTA II BENS/ : / ANEXO A /,
    );
    if (!item[2]) return lists;
    return within(
      text,
      lists,
      new RegExp(`[\\s\\u200b]${esc(item[2])} - `, "g"),
      /[\s\u200b]\d+(?:\.\d+)* - /,
    );
  }
  // A joint order the page reproduces after the Lists ("despacho conjunto 26026/2006, n.º 1").
  const order = /^despacho conjunto (\d+)\/(\d{4})(?:, n\.º (\d+))?$/.exec(pinpoint);
  if (order?.[1] && order[2]) {
    const orders = between(
      text,
      all(text),
      new RegExp(`DESPACHO CONJUNTO Nº ${order[1]}/${order[2]}\\b`, "g"),
      / ANEXO /,
    );
    const para = order[3];
    if (!para) return orders;
    return within(
      text,
      orders,
      new RegExp(`[\\s\\u200b]${para} - `, "g"),
      new RegExp(`[\\s\\u200b]${Number(para) + 1} - `),
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// United Kingdom: legislation.gov.uk and GOV.UK.
// "s 2(1)" → section 2, subsection (1); "sch 8 group 12 note (4)" → that note of the Group;
// "para 4.8" → numbered paragraph of an HMRC notice.
// ---------------------------------------------------------------------------
function gb(text: string, pinpoint: string): Span[] | null {
  const sec = /^s (\d+[A-Z]*)\((\d+[A-Z]*)\)/.exec(pinpoint);
  if (sec?.[1] && sec[2]) {
    const sections = between(
      text,
      all(text),
      new RegExp(` ${sec[1]} [A-Z][a-z]+[^.]*\\. U\\.K\\. `, "g"),
      /$^/,
    );
    return within(text, sections, new RegExp(` \\(${sec[2]}\\) `, "g"), / \(\d+[A-Z]*\) /);
  }
  const note = /^sch \d+ group (\d+) note \((\d+[A-Z]*)\)/.exec(pinpoint);
  if (note?.[1] && note[2]) {
    const groups = between(
      text,
      all(text),
      new RegExp(`Group ${note[1]}— `, "g"),
      new RegExp(`Group ${Number(note[1]) + 1}— `),
    );
    const notes = within(text, groups, / Notes: U\.K\. /g, /$^/);
    return within(text, notes, new RegExp(`[ \\]] ?\\(${note[2]}\\) `, "g"), / \(\d+[A-Z]*\) /);
  }
  const para = /^para (\d+)\.(\d+)(?:\.(\d+))?$/.exec(pinpoint);
  if (para?.[1] && para[2]) {
    const num = [para[1], para[2], para[3]].filter(Boolean).join(".");
    return between(
      text,
      all(text),
      new RegExp(` ${esc(num)} [A-Z]`, "g"),
      / \d+\.\d+(?:\.\d+)? [A-Z]/,
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Ireland: Revised Acts (Law Reform Commission), the Irish Statute Book and Revenue's VAT rates
// database. "s 46(1)", "s 91H(5)" → that subsection of a section; "sch 2 para 11(3)",
// "sch 3 para 3A" → that paragraph (and sub-paragraph) of a Schedule; "reg 7" → that regulation
// of a statutory instrument; `entry "OPTICAL GOODS"` → the rates-database entry of that name.
// A heading is a number followed by text that starts a provision: a capital, "(" or an
// amendment marker ("F442 ["); a cross-reference ("subparagraph (2) of", "section 46 (1)(b) .")
// is followed by neither, so it neither opens nor closes a span. A year ("Act 1955. (3)") has four
// digits, so it never ends a paragraph or regulation.
// ---------------------------------------------------------------------------
const IE_OPENS = "(?=[A-Z(]|F\\d+ \\[)";

function ie(text: string, pinpoint: string): Span[] | null {
  const sec = /^s (\d+[A-Z]*)\((\d+[A-Z]?)\)/.exec(pinpoint);
  if (sec?.[1] && sec[2]) {
    // "Section 46 46 Rates of tax", or with an amendment marker "Section 91H F261 [ Special …".
    const sections = between(
      text,
      all(text),
      new RegExp(`Section ${esc(sec[1])} (?=${esc(sec[1])} |F\\d+ \\[)`, "g"),
      / Section \d+[A-Z]* (?=\d+[A-Z]* |F\d+ \[)/,
    );
    return within(
      text,
      sections,
      new RegExp(`[ —]\\(${esc(sec[2])}\\) ${IE_OPENS}`, "g"),
      new RegExp(` \\(\\d+[A-Z]?\\) ${IE_OPENS}`),
    );
  }
  const para = /^sch (\d+) para (\d+[A-Z]?)(?:\((\d+[A-Z]?)\))?$/.exec(pinpoint);
  if (para?.[1] && para[2]) {
    const schedules = between(
      text,
      all(text),
      new RegExp(`SCHEDULE ${para[1]} `, "g"),
      new RegExp(`SCHEDULE ${Number(para[1]) + 1} `),
    );
    const paras = within(
      text,
      schedules,
      new RegExp(` ${esc(para[2])}\\. ${IE_OPENS}`, "g"),
      new RegExp(` \\d{1,3}[A-Z]?\\. ${IE_OPENS}`),
    );
    const sub = para[3];
    if (!sub) return paras;
    return within(
      text,
      paras,
      new RegExp(` \\(${esc(sub)}\\) ${IE_OPENS}`, "g"),
      new RegExp(` \\(\\d+[A-Z]?\\) ${IE_OPENS}`),
    );
  }
  // Statutory instruments: "7. Tax shall not be charged …" up to "8. (1) …"; the signature
  // ("Regulation 7. GIVEN under my Official Seal") does not start a regulation.
  const reg = /^reg (\d+)$/.exec(pinpoint);
  if (reg?.[1]) {
    return between(
      text,
      all(text),
      new RegExp(` ${reg[1]}\\. (?=[A-Z][a-z]|\\()`, "g"),
      / \d{1,3}\. (?=[A-Z][a-z]|\()/,
    );
  }
  const entry = /^entry "([^"]+)"$/.exec(pinpoint);
  if (entry?.[1]) {
    return between(
      text,
      all(text),
      new RegExp(`${esc(entry[1])} Rate `, "g"),
      / Please rate how useful /,
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Germany: gesetze-im-internet.de, a whole Act on one page. Each provision of the body starts
// with "Nichtamtliches Inhaltsverzeichnis" (the table of contents at the top has no such marker).
// "§ 12(2) Nr 1" → § 12, Absatz (2), Nummer 1; "Anlage 2" → Annex 2; "Anlage 2 Nr 52" → its entry 52.
// ---------------------------------------------------------------------------
const DE_PROVISION = "Nichtamtliches Inhaltsverzeichnis ";

function de(text: string, pinpoint: string): Span[] | null {
  const sec = /^§ (\d+[a-z]?)(?:\((\d+[a-z]?)\))?(?: Nr (\d+))?$/.exec(pinpoint);
  if (sec?.[1]) {
    const sections = between(
      text,
      all(text),
      new RegExp(`${DE_PROVISION}§ ${sec[1]} `, "g"),
      new RegExp(DE_PROVISION),
    );
    if (!sec[2]) return sections;
    const subsections = within(
      text,
      sections,
      new RegExp(` \\(${sec[2]}\\) `, "g"),
      / \(\d+[a-z]?\) (?=[A-ZÄÖÜ])/,
    );
    if (!sec[3]) return subsections;
    return within(
      text,
      subsections,
      new RegExp(` ${sec[3]}\\. `, "g"),
      / \d+[a-z]?\. (?=[a-zäöü(])/,
    );
  }
  const entry = /^Anlage (\d+)(?: Nr (\d+))?$/.exec(pinpoint);
  if (entry?.[1]) {
    const annex = between(
      text,
      all(text),
      new RegExp(`${DE_PROVISION}Anlage ${entry[1]} `, "g"),
      new RegExp(DE_PROVISION),
    );
    if (!entry[2]) return annex;
    return within(
      text,
      annex,
      new RegExp(` ${entry[2]} (?=[A-ZÄÖÜ])`, "g"),
      / \d{1,2} (?=[A-ZÄÖÜ„])/,
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Canada: Justice Laws (consolidated Acts and regulations), CBSA memoranda and canada.ca tables.
// "s 212.1(2)" → section 212.1, subsection (2); "Sch VII s 7.01" → that section of Schedule VII;
// "Sch VI Pt II s 9" → section 9 of Part II of Schedule VI; "Sch VIII item 1" → that numbered item;
// "para 11" → numbered paragraph 11 of a CBSA D-memorandum; `table ‘<caption>’` → the table with
// that caption (needs the page's HTML). Other forms (`section ‘Heading’`) fall through to the
// generic resolvers in evidence.ts.
// ---------------------------------------------------------------------------

/** A provision number heading its text: " 4.1 Subject", " 212.1 (1) In", not "s. 1 Condition". */
const caHeading = (n: string) =>
  new RegExp(`(?<=^| )(?<!\\b(?:s|ss|c)\\. )${esc(n)} (?=\\(\\d+(?:\\.\\d+)?\\) [A-Z]|[A-Z])`, "g");
/** Any provision heading, or the end of the provisions (amendment note, table of contents). */
const CA_ANY_HEADING =
  /(?<=^| )(?<!\b(?:s|ss|c)\. )\d+(?:\.\d+)* (?=\(\d+(?:\.\d+)?\) [A-Z]|[A-Z])|\[NOTE: | Table of Contents | Date modified: | PART [IVX]+ (?=[A-Z])|SCHEDULE [IVX]+ \(/;
const CA_ANY_SUBSECTION = / \(\d+(?:\.\d+)?\) (?=[A-Z])/;

/** The provisions of the page: after Justice Laws' "Go to full page Table of Contents" or the start. */
function caBody(text: string): Span {
  const marker = text.indexOf("Go to full page Table of Contents");
  return [Math.max(0, marker), text.length];
}

function caProvision(text: string, spans: Span[], n: string, sub?: string): Span[] {
  const sections = within(text, spans, caHeading(n), CA_ANY_HEADING);
  if (!sub) return sections;
  return within(
    text,
    sections,
    new RegExp(`(?<=^| |${esc(n)} )\\(${esc(sub)}\\) (?=[A-Z])`, "g"),
    CA_ANY_SUBSECTION,
  );
}

function caTable(text: string, html: string, caption: string): Span[] | null {
  const spans: Span[] = [];
  for (const m of html.matchAll(/<table\b[\s\S]*?<\/table\s*>/gi)) {
    const cap = /<caption\b[^>]*>([\s\S]*?)<\/caption\s*>/i.exec(m[0]);
    if (!cap || htmlToVisibleText(cap[1] ?? "") !== caption) continue;
    const visible = htmlToVisibleText(m[0]);
    const at = text.indexOf(visible);
    if (at >= 0) spans.push([at, at + visible.length]);
  }
  return spans.length > 0 ? spans : null;
}

function ca(text: string, pinpoint: string, html?: string): Span[] | null | undefined {
  const table = /^table ‘([^’]+)’$/.exec(pinpoint);
  if (table?.[1]) return html === undefined ? null : caTable(text, html, table[1]);
  const para = /^para (\d+)$/.exec(pinpoint);
  if (para?.[1]) {
    return between(
      text,
      caBody(text),
      new RegExp(`(?<=^| )${para[1]}\\. (?=[A-Z])`, "g"),
      / \d+\. (?=[A-Z])| Date modified: /,
    );
  }
  const prov =
    /^(?:Sch ([IVX]+) )?(?:Pt ([IVX]+) )?(?:s (\d+(?:\.\d+)*)(?:\((\d+(?:\.\d+)?)\))?(?:\([a-z]\))*|item (\d+))$/.exec(
      pinpoint,
    );
  if (!prov) return pinpoint.startsWith("section ‘") ? undefined : null;
  const [, sch, part, sec, sub, item] = prov;
  let spans: Span[] = [caBody(text)];
  if (sch) {
    spans = within(
      text,
      spans,
      new RegExp(`SCHEDULE ${sch} \\(`, "g"),
      /SCHEDULE [IVX]+ \(|\[NOTE: | Table of Contents /,
    );
  } else if (part) {
    return null;
  }
  if (part) {
    spans = within(
      text,
      spans,
      new RegExp(` PART ${part} (?=[A-Z])`, "g"),
      / PART [IVX]+ (?=[A-Z])|\[NOTE: /,
    );
  }
  const n = sec ?? item;
  return n ? caProvision(text, spans, n, sub) : null;
}

// ---------------------------------------------------------------------------
// Switzerland: Fedlex consolidated texts (the filestore HTML of a version). Each article is an
// `<article id="art_N">` element. "Art. 54 Abs. 3 Bst. b" → Article 54, paragraph 3, letter b
// (needs the page's HTML). A paragraph starts with its number before a capital letter; a letter
// with "b. " and ends at the next letter or paragraph.
// ---------------------------------------------------------------------------

function chArticle(text: string, html: string, n: string): Span[] {
  const m = new RegExp(`<article id="art_${esc(n)}">([\\s\\S]*?)</article>`).exec(html);
  if (!m?.[0]) return [];
  const visible = htmlToVisibleText(m[0]);
  const at = text.indexOf(visible);
  return at >= 0 ? [[at, at + visible.length]] : [];
}

/**
 * Paragraph n of an article. Paragraph numbers are bare digits, so a paragraph after the first
 * follows a sentence end ("… Absatz 2. 2 Auf"), unlike the cross-reference "Absatz 2 Buchstaben".
 */
const chParagraph = (n: number) =>
  n === 1 ? " 1 (?=[A-ZÄÖÜ])" : `(?<=[.;:] (?:\\d+ )?)${n} (?=[A-ZÄÖÜ])`;

function ch(text: string, pinpoint: string, html?: string): Span[] | null {
  const m = /^Art\. (\d+[a-z]?)(?: Abs\. (\d+))?(?: Bst\. ([a-z]))?$/.exec(pinpoint);
  if (!m?.[1] || html === undefined) return null;
  let spans = chArticle(text, html, m[1]);
  if (m[2]) {
    const n = Number(m[2]);
    spans = within(text, spans, new RegExp(chParagraph(n), "g"), new RegExp(chParagraph(n + 1)));
  }
  if (m[3]) {
    // Letters "a. " and "a bis . "; a numbered item ("2. 84 Lebensmittel") is not a letter.
    spans = within(text, spans, new RegExp(` ${m[3]}\\. `, "g"), / [a-z](?: bis)? ?\. /);
  }
  return spans.length > 0 ? spans : null;
}

// ---------------------------------------------------------------------------
// Sweden: Svensk författningssamling full text (data.riksdagen.se), cited in the Swedish form.
// "9 kap. 19 §" → section 19 of chapter 9; a trailing "första stycket" or point number is
// accepted but resolves to the whole section. "övergångsbestämmelser till SFS 2026:118" → the
// transitional provisions of that amending act. A chapter is located by its title as the table of
// contents at the top of the page gives it, so a cross-reference ("enligt 10 kap. 28 §") never
// opens one. A section starts at "N §" followed by a capital or by a "/Träder i kraft …/" style
// marker; a section with two dated wordings yields a candidate span for each.
// ---------------------------------------------------------------------------
const SE_SECTION_HEAD = (n: string) =>
  new RegExp(`(?<![\\d,–-] |kap\\. |och |eller )\\b${esc(n)} § (?=[A-ZÅÄÖ/])`, "g");
const SE_ANY_SECTION = /(?<![\d,–-] |kap\. |och |eller )\b\d+(?: [a-z])? § (?=[A-ZÅÄÖ/])/;

function seChapters(text: string, chapter: string): Span[] | null {
  const tocStart = text.indexOf("Innehåll: 1 kap. ");
  if (tocStart < 0) return null;
  const from = tocStart + "Innehåll: ".length;
  const tocEnd = text.indexOf(" 1 kap. ", from + 1);
  if (tocEnd < 0) return null;
  const toc = text.slice(from, tocEnd).replace(/ Övergångsbestämmelser$/, "");
  const titles = new Map<string, string>();
  for (const m of toc.matchAll(/(\d+) kap\. (.*?)(?= \d+ kap\. |$)/g)) {
    if (m[1] && m[2]) titles.set(m[1], m[2]);
  }
  const title = titles.get(chapter);
  if (!title) return null;
  const nextTitle = titles.get(String(Number(chapter) + 1));
  return between(
    text,
    [tocEnd, text.length],
    new RegExp(`\\b${chapter} kap\\. ${esc(title)} `, "g"),
    nextTitle
      ? new RegExp(`\\b${Number(chapter) + 1} kap\\. ${esc(nextTitle)} `)
      : / Övergångsbestämmelser /,
  );
}

function se(text: string, pinpoint: string): Span[] | null {
  const sec =
    /^(\d+) kap\. (\d+(?: [a-z])?) §(?: (?:första|andra|tredje|fjärde|femte) stycket)?(?: \d+)?$/.exec(
      pinpoint,
    );
  if (sec?.[1] && sec[2]) {
    const chapters = seChapters(text, sec[1]);
    return chapters && within(text, chapters, SE_SECTION_HEAD(sec[2]), SE_ANY_SECTION);
  }
  const trans = /^övergångsbestämmelser till SFS (\d{4}:\d+)$/.exec(pinpoint);
  if (trans?.[1]) {
    const at = text.lastIndexOf(" Övergångsbestämmelser ");
    if (at < 0) return null;
    return between(
      text,
      [at, text.length],
      new RegExp(` ${esc(trans[1])} 1\\. `, "g"),
      / \d{4}:\d+ 1\. /,
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Lithuania: consolidated text in the Register of Legal Acts (e-tar.lt), cited in the Lithuanian
// form "19 str. 4 d. 3 p." (article 19, paragraph 4, point 3); "34^1 str." is article 34¹. The
// visible text prints a superscript as a separate number ("34 1 straipsnis."), a paragraph as
// "4 . " and a point as "3 ) ". So a heading number never follows a standalone number of up to
// three digits ("7 1 . " is paragraph 7¹, not paragraph 1), while it may follow an amendment
// reference ("i. k. 2020-28971 3 . "). Cross-references read "19 straipsnio", "4 dalies".
// "ch V" is a chapter, from its heading ("V SKYRIUS") to the next chapter heading.
// ---------------------------------------------------------------------------
const LT_NOT_SUPERSCRIPT = "(?<!(?:^|[^\\d-])\\d{1,3})";
const LT_ANY_ARTICLE = new RegExp(`${LT_NOT_SUPERSCRIPT} \\d+(?: \\d+)? straipsnis\\. `);
const LT_ANY_PARAGRAPH = new RegExp(`${LT_NOT_SUPERSCRIPT} \\d+(?: \\d+)? \\. (?=\\S)`);
const LT_ANY_CHAPTER = / [IVXLC]+ SKYRIUS /;
const LT_ANY_POINT = new RegExp(`${LT_NOT_SUPERSCRIPT} \\d+(?: \\d+)? \\) (?=\\S)`);
/** "34^1" as the visible text prints it: "34 1". */
const ltNumber = (n: string, sup?: string) => esc(sup ? `${n} ${sup}` : n);
const ltHeading = (n: string, tail: string) =>
  new RegExp(`(?:^|${LT_NOT_SUPERSCRIPT} )${n} ${tail}`, "g");

function lt(text: string, pinpoint: string): Span[] | null {
  const ch = /^ch ([IVXLC]+)$/.exec(pinpoint);
  if (ch?.[1]) {
    return between(text, all(text), new RegExp(`(?:^| )${ch[1]} SKYRIUS `, "g"), LT_ANY_CHAPTER);
  }
  const m = /^(\d+)(?:\^(\d+))? str\.(?: (\d+)(?:\^(\d+))? d\.)?(?: (\d+)(?:\^(\d+))? p\.)?$/.exec(
    pinpoint,
  );
  if (!m?.[1]) return null;
  const articles = between(
    text,
    all(text),
    ltHeading(ltNumber(m[1], m[2]), "straipsnis\\. "),
    LT_ANY_ARTICLE,
  );
  if (!m[3]) return m[5] ? null : articles;
  const paragraphs = within(
    text,
    articles,
    ltHeading(ltNumber(m[3], m[4]), "\\. (?=\\S)"),
    LT_ANY_PARAGRAPH,
  );
  if (!m[5]) return paragraphs;
  return within(text, paragraphs, ltHeading(ltNumber(m[5], m[6]), "\\) (?=\\S)"), LT_ANY_POINT);
}

// ---------------------------------------------------------------------------
// Netherlands: wetten.overheid.nl (Wettenbank), a whole regulation on one page. Each provision of
// the body is headed "Artikel 20 Toon relaties in LiDO … Sla het regelingonderdeel op" (a footnote
// number may follow the article number); the table of contents has no such header. A provision
// the page marks as not yet in force is never a candidate.
// "art 20(2)(a)" → Artikel 20, lid 2, onderdeel a; "art 34, onderdeel f" → a lettered item of an
// article without leden; "tabel I, onderdeel a, post 31" → that item of the Table; "tabel I" → the
// whole Table, its heading included.
// ---------------------------------------------------------------------------
const NL_HEADER = " Toon relaties in LiDO ";
const NL_HEADER_END = " Sla het regelingonderdeel op ";
const NL_NOT_IN_FORCE = "niet in werking getreden";
const nextLetter = (c: string) => String.fromCharCode(c.charCodeAt(0) + 1);

/**
 * The body of each provision whose heading matches `start` (global, ending at its header): from
 * the end of its header to the next provision's header.
 */
function nlProvisions(text: string, start: RegExp): Span[] {
  const spans: Span[] = [];
  for (const m of text.matchAll(start)) {
    const headerAt = text.indexOf(NL_HEADER, m.index ?? 0);
    const headerEnd = text.indexOf(NL_HEADER_END, headerAt);
    if (headerAt < 0 || headerEnd < 0) continue;
    const from = headerEnd + NL_HEADER_END.length - 1;
    // The header's own end must come before the next provision's header.
    const next = text.indexOf(NL_HEADER, headerAt + 1);
    if (next >= 0 && next < from) continue;
    const span: Span = [from, next < 0 ? text.length : next];
    if (!text.slice(span[0], span[1]).includes(NL_NOT_IN_FORCE)) spans.push(span);
  }
  return spans;
}

function nlLetter(text: string, spans: Span[], letter: string): Span[] {
  return within(
    text,
    spans,
    new RegExp(` ${letter}\\. `, "g"),
    new RegExp(` ${nextLetter(letter)}\\. `),
  );
}

function nl(text: string, pinpoint: string): Span[] | null {
  const art = /^art (\d+[a-z]*)(?:\((\d+[a-z]*)\)(?:\(([a-z])\))?|, onderdeel ([a-z]))?$/.exec(
    pinpoint,
  );
  if (art?.[1]) {
    const articles = nlProvisions(
      text,
      new RegExp(`Artikel ${esc(art[1])}(?: \\d+)? Toon relaties in LiDO `, "g"),
    );
    if (art[4]) return nlLetter(text, articles, art[4]);
    const lid = art[2];
    if (!lid) return articles;
    // A lid opens with its number and a capital ("2 In afwijking"); "21 percent" does not.
    const leden = within(
      text,
      articles,
      new RegExp(` ${lid} (?=[A-Z])`, "g"),
      / \d+[a-z]? (?=[A-Z])/,
    );
    return art[3] ? nlLetter(text, leden, art[3]) : leden;
  }
  // The whole Table, its heading included ("tabel I").
  const table = /^tabel (I|II)$/.exec(pinpoint);
  if (table?.[1]) {
    return between(
      text,
      all(text),
      new RegExp(`Tabel ${table[1]}\\. behorende bij `, "g"),
      table[1] === "I" ? /Tabel II\. behorende bij / : /$^/,
    );
  }
  const post = /^tabel (I|II), onderdeel ([a-z]), post (\d+)$/.exec(pinpoint);
  if (post?.[1] && post[2] && post[3]) {
    const tables = nlProvisions(text, new RegExp(`Tabel ${post[1]}\\. behorende bij `, "g"));
    // Each onderdeel opens with its letter and its first post ("a. 1. voedingsmiddelen").
    const parts = within(
      text,
      tables,
      new RegExp(` ${post[2]}\\. (?=1\\. )`, "g"),
      new RegExp(` ${nextLetter(post[2])}\\. (?=1\\. )`),
    );
    return within(text, parts, new RegExp(` ${post[3]}\\. `, "g"), / \d+\. /);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Sweden: riksdagen.se, the whole Act on one page. "9 kap." → that chapter;
// "9 kap. 2 §" → its section 2 (each version of the section is a candidate);
// "3 kap. 1 § 4 p." → numbered point 4 of that section. A chapter heading follows the full stop
// that ends the previous chapter; a cross-reference ("enligt 20 kap. Undantaget", "i 22 kap. 15 §
// eller") follows a word or names a section, so it neither opens nor closes a chapter or section.
// ---------------------------------------------------------------------------
const SE_CHAPTER = /(?<=\. )\d+ kap\. (?=[A-ZÅÄÖ])/;
const SE_SECTION = /(?<!\S)(?<!kap\. )\d+(?: [a-z])? § (?=[A-ZÅÄÖ/])/;

function seGoods(text: string, pinpoint: string): Span[] | null {
  const m = /^(\d+) kap\.(?: (\d+(?: [a-z])?) §(?: (\d+) p\.)?)?$/.exec(pinpoint);
  if (!m?.[1]) return null;
  const chapters = between(
    text,
    all(text),
    new RegExp(`(?<=\\. )${m[1]} kap\\. (?=[A-ZÅÄÖ])`, "g"),
    SE_CHAPTER,
  );
  // An unknown chapter is no pinpoint at all.
  if (chapters.length === 0) return null;
  if (!m[2]) return chapters;
  const sections = within(
    text,
    chapters,
    new RegExp(`(?<!\\S)(?<!kap\\. )${esc(m[2])} § (?=[A-ZÅÄÖ/])`, "g"),
    new RegExp(`${SE_SECTION.source}|${SE_CHAPTER.source}`),
  );
  if (!m[3]) return sections;
  return within(text, sections, new RegExp(` ${m[3]}\\. (?=[a-zåäö])`, "g"), / \d+\. (?=[a-zåäö])/);
}

// ---------------------------------------------------------------------------
// Finland: Finlex updated legislation, the whole Act on one page (the table of contents lists
// sections as "84 § 85 §", which never opens a section). "8 luku" → that chapter; "84 §" →
// section 84; "1 § 2 kohta" → its numbered point "2)". A cross-reference ("85 a §:ssä") does
// not open a section.
// ---------------------------------------------------------------------------
const FI_SECTION = /(?<!\S)\d+(?: [a-z])? § (?=[A-ZÅÄÖ(])/;
const FI_CHAPTER = /(?<!\S)\d+ [a-z]? ?luku (?=[A-ZÅÄÖ])/;

function fi(text: string, pinpoint: string): Span[] | null {
  const chapter = /^(\d+) luku$/.exec(pinpoint);
  if (chapter?.[1]) {
    return between(
      text,
      all(text),
      new RegExp(`(?<!\\S)${chapter[1]} luku (?=[A-ZÅÄÖ])`, "g"),
      FI_CHAPTER,
    );
  }
  const sec = /^(\d+(?: [a-z])?) §(?: (\d+) kohta)?$/.exec(pinpoint);
  if (!sec?.[1]) return null;
  const sections = between(
    text,
    all(text),
    new RegExp(`(?<!\\S)${esc(sec[1])} § (?=[A-ZÅÄÖ(])`, "g"),
    new RegExp(`${FI_SECTION.source}|${FI_CHAPTER.source}`),
  );
  if (!sec[2]) return sections;
  return within(text, sections, new RegExp(` ${sec[2]}\\) `, "g"), / \d+\) /);
}

// ---------------------------------------------------------------------------
// Estonia: Riigi Teataja consolidated texts (the public API's HTML of one version). Superscript
// numbers print as a separate number ("§ 43 2 .", "(1 1 )"), written "§ 43^2" in a pinpoint.
// "§ 15(2) p 2" → § 15, lõige (2), punkt 2). A cross-reference ("§ 16 lõike 1", "(§ 6),") is
// not a heading: a section heading ends with "." and a title, a lõige starts with a capital.
// ---------------------------------------------------------------------------
const EE_SECTION = /§ \d+(?: \d+ )?\. (?=[A-ZÕÄÖÜŠŽ])/;
const EE_PARA = / \(\d+(?: \d+ )?\) (?=[A-ZÕÄÖÜŠŽ[])/;
const EE_POINT = /(?<!\S)\d+(?: \d+ )?\) (?=\S)/;
const sup = (n: string, s: string | undefined) => (s ? `${n} ${s} ` : n);

function ee(text: string, pinpoint: string): Span[] | null {
  const m = /^§ (\d+)(?:\^(\d+))?(?:\((\d+)(?:\^(\d+))?\))?(?: p (\d+)(?:\^(\d+))?)?$/.exec(
    pinpoint,
  );
  if (!m?.[1]) return null;
  const sections = between(
    text,
    all(text),
    new RegExp(`§ ${sup(m[1], m[2])}\\. (?=[A-ZÕÄÖÜŠŽ])`, "g"),
    EE_SECTION,
  );
  if (!m[3]) return m[5] ? null : sections;
  const paras = within(
    text,
    sections,
    new RegExp(` \\(${sup(m[3], m[4])}\\) (?=[A-ZÕÄÖÜŠŽ[])`, "g"),
    EE_PARA,
  );
  if (!m[5]) return paras;
  return within(
    text,
    paras,
    new RegExp(`(?<!\\S)${sup(m[5], m[6])}\\) (?=\\S)`, "g"),
    new RegExp(`${EE_POINT.source}|${EE_PARA.source}`),
  );
}

// ---------------------------------------------------------------------------
// Denmark: Retsinformation, a whole Act on one page. "§ 33" → § 33; "§ 12, stk. 1" → its first
// paragraph (stk. 1 has no marker: it runs from the section heading to "Stk. 2."); "§ 13, stk. 1,
// nr. 1" → item "1)" of that paragraph.
// ---------------------------------------------------------------------------
const DK_ANY_SECTION = / § \d+(?: [a-z])?\. (?=[A-ZÆØÅ])| Kapitel \d+(?: [a-z])? [A-ZÆØÅ]/;

function dk(text: string, pinpoint: string): Span[] | null {
  const sec = /^§ (\d+(?: [a-z])?)(?:, stk\. (\d+))?(?:, nr\. (\d+))?$/.exec(pinpoint);
  if (!sec?.[1]) return null;
  const sections = between(
    text,
    all(text),
    new RegExp(`(?:^| )§ ${esc(sec[1])}\\. (?=[A-ZÆØÅ])`, "g"),
    DK_ANY_SECTION,
  );
  const stk = sec[2];
  if (!stk) return sec[3] ? null : sections;
  const paragraphs =
    stk === "1"
      ? sections.flatMap(([s, e]) => {
          const next = text.slice(s, e).search(/ Stk\. 2\. /);
          return [[s, next < 0 ? e : s + next] as const];
        })
      : within(text, sections, new RegExp(` Stk\\. ${stk}\\. `, "g"), / Stk\. \d+\. /);
  const nr = sec[3];
  if (!nr) return paragraphs;
  return within(text, paragraphs, new RegExp(`(?:^| )${nr}\\) `, "g"), / \d+\) /);
}

// ---------------------------------------------------------------------------
// Norway: Lovdata, a whole Act or plenary decision on one page. Each section ends with "Del
// paragraf" (its share link). "§ 5-1" → § 5-1; "§ 5-1(1)" → its first ledd; "§ 2" → § 2 of a
// Stortingsvedtak.
// ---------------------------------------------------------------------------
const NO_SECTION_END = / Del paragraf |§ \d+(?:-\d+)?[a-z]?\. (?=[A-ZÆØÅ(])/;

function no(text: string, pinpoint: string): Span[] | null {
  const sec = /^§ (\d+(?:-\d+)?[a-z]?)(?:\((\d+)\))?$/.exec(pinpoint);
  if (!sec?.[1]) return null;
  const sections = between(
    text,
    all(text),
    new RegExp(`(?:^| )§ ${esc(sec[1])}\\. (?=[A-ZÆØÅ(])`, "g"),
    NO_SECTION_END,
  );
  const ledd = sec[2];
  if (!ledd) return sections;
  return within(text, sections, new RegExp(` \\(${ledd}\\) `, "g"), / \(\d+\) (?=[A-ZÆØÅ])/);
}

// ---------------------------------------------------------------------------
// Czech Republic: e-Sbírka, the archived DOM of the consolidated text. "§ 47 odst. 3" → that
// section's paragraph; "§ 2 odst. 1 písm. d)" → its letter. A section starts at its heading
// ("§ 47 Sazby daně"), which a cross-reference ("podle § 47 odst. 1") never is.
// "příloha č. 3, kód 9004" → the row of that tariff code in Annex 3 ("kód 01-96": a row for
// chapters 01 to 96); "poznámka pod čarou 79" → footnote 79.
// ---------------------------------------------------------------------------
const CZSK_CAPITAL = "A-ZÁČĎÉĚÍĹĽŇÓÔŔŘŠŤÚŮÝŽ„";

function paragraphStatute(text: string, pinpoint: string, odst: string): Span[] | null {
  const sec = new RegExp(
    `^§ (\\d+[a-z]*)(?: ${esc(odst)} (\\d+[a-z]*))?(?: písm\\. ([a-z]+)\\))?$`,
  ).exec(pinpoint);
  if (!sec?.[1]) return null;
  const heading = new RegExp(`§ \\d+[a-z]* (?=[${CZSK_CAPITAL}])`);
  const sections = between(
    text,
    all(text),
    new RegExp(`§ ${sec[1]} (?=[${CZSK_CAPITAL}])`, "g"),
    heading,
  );
  if (!sec[2]) return sections;
  const paragraphs = within(
    text,
    sections,
    new RegExp(` \\(${sec[2]}\\) `, "g"),
    new RegExp(` \\(\\d+[a-z]*\\) (?=[${CZSK_CAPITAL}])`),
  );
  if (!sec[3]) return paragraphs;
  return within(text, paragraphs, new RegExp(` ${sec[3]}\\) `, "g"), / [a-z]+\) (?=\S)/);
}

function cz(text: string, pinpoint: string): Span[] | null {
  const note = /^poznámka pod čarou (\d+)$/.exec(pinpoint);
  if (note?.[1]) {
    return between(
      text,
      all(text),
      new RegExp(` ${note[1]}\\) (?=[${CZSK_CAPITAL}])`, "g"),
      new RegExp(` \\d+[a-z]*\\) (?=[${CZSK_CAPITAL}])`),
    );
  }
  const row = /^příloha č\. (\d+), kód (\d{2}-\d{2}|\d{4}(?: \d{2}){0,3})$/.exec(pinpoint);
  if (row?.[1] && row[2]) {
    const annexes = between(
      text,
      all(text),
      new RegExp(`Příloha č\\. ${row[1]} k zákonu č\\. 235/2004 Sb\\. `, "g"),
      /Příloha č\. \d+ k zákonu/,
    );
    // A row starts with its tariff codes and " - " ("9018 31, 9018 32, 9018 39 00 - Injekční").
    return within(
      text,
      annexes,
      new RegExp(` ${esc(row[2])} - `, "g"),
      / (?:ex )?\d{2}[\d ,-]*? - (?=\S)/,
    );
  }
  return paragraphStatute(text, pinpoint, "odst.");
}

// ---------------------------------------------------------------------------
// Poland: the consolidated text (tekst jednolity) in Dziennik Ustaw, a PDF. The Act starts after
// the announcement ("Załącznik do obwieszczenia"), whose preamble quotes another Act's articles.
// "art 41 ust 2" → Art. 41, ustęp 2; "art 146ef ust 1 pkt 2" → its punkt 2;
// "załącznik nr 3 poz 13" → item 13 of Annex 3.
// ---------------------------------------------------------------------------
const PL_CAPITAL = "A-ZĄĆĘŁŃÓŚŹŻ„";

function pl(text: string, pinpoint: string): Span[] | null {
  const start = text.indexOf("Załącznik do obwieszczenia");
  if (start < 0) return null;
  const act: Span = [start, text.length];
  const art = /^art (\d+[a-z]*)(?: ust (\d+[a-z]*))?(?: pkt (\d+[a-z]*))?$/.exec(pinpoint);
  if (art?.[1]) {
    const articles = between(
      text,
      act,
      new RegExp(` Art\\. ${art[1]}\\. `, "g"),
      / Art\. \d+[a-z]*\. | Załącznik nr \d+[a-z]* /,
    );
    if (!art[2]) return articles;
    const paragraphs = within(
      text,
      articles,
      new RegExp(` ${art[2]}\\. (?=[${PL_CAPITAL}])`, "g"),
      new RegExp(` \\d+[a-z]*\\. (?=[${PL_CAPITAL}])`),
    );
    if (!art[3]) return paragraphs;
    return within(text, paragraphs, new RegExp(` ${art[3]}\\) `, "g"), / \d+[a-z]*\) /);
  }
  const item = /^załącznik nr (\d+[a-z]*) poz (\d+[a-z]*)$/.exec(pinpoint);
  if (item?.[1] && item[2]) {
    const annexes = between(
      text,
      act,
      new RegExp(`Załącznik nr ${item[1]} (?=[A-ZĄĆĘŁŃÓŚŹŻ(])`, "g"),
      / Załącznik nr \d+[a-z]* /,
    );
    // Each row starts with its number, then a CN code, "ex", "bez względu" (any CN) or "(uchylona)".
    const row = String.raw`(?=bez względu|ex \d|\d{2,4} |\(uchylon)`;
    return within(
      text,
      annexes,
      new RegExp(` ${esc(item[2])} ${row}`, "g"),
      new RegExp(` \\d{1,3}[a-z]? ${row}`),
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Slovakia: Slov-Lex. The Act's text (HTML) takes the Czech forms with "ods." ("§ 27 ods. 3 písm.
// a)"). Annex 7 is only in the consolidated PDF: "príloha č. 7" → its list of goods;
// "príloha č. 7 bod 3" → point 3 of the list.
// ---------------------------------------------------------------------------
function sk(text: string, pinpoint: string): Span[] | null {
  const annex = /^príloha č\. 7(?: bod (\d))?$/.exec(pinpoint);
  if (annex) {
    // The annex heading, then its list (the PDF text layer may put a file name between them).
    const lists = between(
      text,
      all(text),
      /Príloha č\. 7 k zákonu č\. 222\/2004 Z\. z\. (?=(?:\S+ )?ZOZNAM TOVAROV)/g,
      / 1 \) Nariadenie Rady/,
    );
    if (!annex[1]) return lists;
    // Points "1.", "2.", "3." each start a row with a chapter or tariff code.
    return within(
      text,
      lists,
      new RegExp(` ${annex[1]}\\. (?=ex \\d|\\d{2,4} )`, "g"),
      / \d\. (?=ex \d|\d{2,4} )/,
    );
  }
  return paragraphStatute(text, pinpoint, "ods.");
}

// ---------------------------------------------------------------------------
// France: BOFiP-Impôts, whose numbered paragraphs ("70 Il s'agit …") run to the next number or
// to a reserved range ("(20 - 30)"). "§ 70" → that paragraph.
// ---------------------------------------------------------------------------
const FR_PARA = / (?:\d{1,3}|\(\d{1,3} ?- ?\d{1,3}\)) (?=[A-ZÀ-Ý(])/;

function fr(text: string, pinpoint: string): Span[] | null {
  const para = /^§ (\d{1,3})$/.exec(pinpoint);
  if (!para?.[1]) return null;
  return between(text, all(text), new RegExp(` ${para[1]} (?=[A-ZÀ-Ý])`, "g"), FR_PARA);
}

// ---------------------------------------------------------------------------
// Luxembourg: grand-ducal regulations on Legilux. Articles are headed "Art. 2." ("Art. 1 er ."),
// points "3°". "art 2" → that article; "art 2, 3°" → its point 3°, up to point 4°.
// ---------------------------------------------------------------------------
function lu(text: string, pinpoint: string): Span[] | null {
  const art = /^art (\d+)(?:, (\d+)°)?$/.exec(pinpoint);
  if (!art?.[1]) return null;
  const articles = between(
    text,
    all(text),
    new RegExp(`(?:^|\\s)Art\\. ${art[1]}(?: er)? ?\\. `, "g"),
    /\sArt\. \d+(?: er)? ?\. /,
  );
  const point = art[2];
  if (!point) return articles;
  return within(
    text,
    articles,
    new RegExp(` ${point}° `, "g"),
    new RegExp(` ${Number(point) + 1}° `),
  );
}

// ---------------------------------------------------------------------------
// Belgium: Fisconetplus (SPF Finances). An article runs from "Article 3 (" to the next
// "[ Top ]"; an article page lists the current version first, then older ones, so only the first
// is the article. "tableau A" → the body of Table A of Royal Decree No 20 (the table of contents
// at the top spells it "Tableau A –"); "tableau A, rubrique XXIII, 6" → item 6 of that heading.
// ---------------------------------------------------------------------------
const BE_ROMAN = / [IVXL]+(?:bis|ter)?\. (?=[A-Z(])/;

function be(text: string, pinpoint: string): Span[] | null {
  const art = /^art (\d+[a-z]*)$/.exec(pinpoint);
  if (art?.[1]) {
    return between(
      text,
      all(text),
      new RegExp(` Article ${art[1]} (?=\\()`, "g"),
      / \[ Top \]/,
    ).slice(0, 1);
  }
  const table = /^tableau ([ABC])(?:, rubrique ([IVXL]+(?:bis|ter)?)(?:, (\d+))?)?$/.exec(pinpoint);
  if (!table?.[1]) return null;
  const next = String.fromCharCode(table[1].charCodeAt(0) + 1);
  const tables = between(
    text,
    all(text),
    new RegExp(`TABLEAU ${table[1]} - Biens et services`, "g"),
    new RegExp(`TABLEAU ${next}\\b`),
  );
  const rubric = table[2];
  if (!rubric) return tables;
  const rubrics = within(text, tables, new RegExp(` ${rubric}\\. (?=[A-Z])`, "g"), BE_ROMAN);
  const item = table[3];
  if (!item) return rubrics;
  return within(
    text,
    rubrics,
    new RegExp(` ${item}\\. (?=[A-Z])`, "g"),
    new RegExp(` ${Number(item) + 1}\\. (?=[A-Z])`),
  );
}

/** "p 4" → page 4 of an archived PDF (its text between the `[[PAGE 4]]` and next page markers). */
function pdfPage(text: string, pinpoint: string): Span[] | null {
  const page = /^p (\d+)$/.exec(pinpoint);
  if (!page?.[1]) return null;
  return between(
    text,
    all(text),
    new RegExp(`\\[\\[PAGE ${page[1]}\\]\\]`, "g"),
    /\[\[PAGE \d+\]\]/,
  );
}

// ---------------------------------------------------------------------------
// Italy: Normattiva, one article or annex per archived page, and Agenzia delle Entrate PDFs.
// "art 16" → the article, without its amendment notes; "art 70.1, comma 7" → its numbered
// paragraph; "Tabella A, parte II" → that Part of Table A; "Tabella A, parte II, n. 41-quater" →
// that item of the Part; "p 4" → page 4 of a PDF.
// ---------------------------------------------------------------------------
const IT_PARTS: Record<string, [RegExp, RegExp]> = {
  II: [/PARTE II BENI/g, /Parte II-bis BENI/],
  "II-bis": [/Parte II-bis BENI/g, /PARTE III \(\d+\) BENI/],
  III: [/PARTE III \(\d+\) BENI/g, /$^/],
};

function it(text: string, pinpoint: string): Span[] | null {
  const art = /^art (\d+(?:\.\d+)?)(?:, comma (\d+))?$/.exec(pinpoint);
  if (art?.[1]) {
    const articles = between(
      text,
      all(text),
      new RegExp(`Art\\. ${esc(art[1])} `, "g"),
      / -{5,} AGGIORNAMENTO | articolo precedente /,
    );
    const comma = art[2];
    if (!comma) return articles;
    return within(
      text,
      articles,
      new RegExp(` ${comma}\\. `, "g"),
      new RegExp(` ${Number(comma) + 1}\\. `),
    );
  }
  const tab = /^Tabella A, parte (II|II-bis|III)(?:, n\. (\d+(?:-[a-z]+)?))?$/.exec(pinpoint);
  if (tab?.[1]) {
    const bounds = IT_PARTS[tab[1]];
    if (!bounds) return null;
    const parts = between(text, all(text), bounds[0], bounds[1]);
    const item = tab[2];
    if (!item) return parts;
    // Items end "41-quater) …", "41-ter. …" or "1-ter.1. …"; the Part's notes follow "-------".
    return within(
      text,
      parts,
      new RegExp(` ${esc(item)}[.)] `, "g"),
      / \d+(?:-[a-z]+)?(?:\.\d+)?[.)] (?=[A-Za-z(])| -{3,} /,
    );
  }
  return pdfPage(text, pinpoint);
}

// ---------------------------------------------------------------------------
// Malta: the VAT Act (Cap 406) PDF on legislation.mt and the MTCA tariff browser.
// "art 19(4)" → article 19, sub-article (4); "sch 8" → the Eighth Schedule; "sch 8 opening
// words" → its words before the Table; "sch 8 item 4" → item 4; "sch 8 item 4(h)" → that
// paragraph of item 4 (the PDF prints "( h )"); "measures for 9004 90 90 00, National Taxes" →
// that heading of the tariff page for that code.
// ---------------------------------------------------------------------------
const MT_SCHEDULES = [
  "FIRST",
  "SECOND",
  "THIRD",
  "FOURTH",
  "FIFTH",
  "SIXTH",
  "SEVENTH",
  "EIGHTH",
  "NINTH",
  "TENTH",
  "ELEVENTH",
  "TWELFTH",
  "THIRTEENTH",
  "FOURTEENTH",
  "FIFTEENTH",
  "SIXTEENTH",
];

function mt(text: string, pinpoint: string): Span[] | null {
  const art = /^art (\d+)\((\d+)\)$/.exec(pinpoint);
  if (art?.[1] && art[2]) {
    const n = Number(art[1]);
    const articles = between(
      text,
      all(text),
      new RegExp(` ${n}\\. (?=\\(1\\) [A-Z])`, "g"),
      new RegExp(` ${n + 1}[A-Z]?\\. (?=\\(1\\) [A-Z]|[A-Z])`),
    );
    const k = Number(art[2]);
    return within(text, articles, new RegExp(` \\(${k}\\) `, "g"), new RegExp(` \\(${k + 1}\\) `));
  }
  const sch = /^sch (\d+)(?:( opening words)| item (\d+)(?:\(([a-z])\))?)?$/.exec(pinpoint);
  if (sch?.[1]) {
    const i = Number(sch[1]) - 1;
    const name = MT_SCHEDULES[i];
    const next = MT_SCHEDULES[i + 1];
    if (!name || !next) return null;
    const schedules = between(
      text,
      all(text),
      new RegExp(`${name} SCHEDULE `, "g"),
      new RegExp(`${next} SCHEDULE `),
    );
    if (sch[2]) return within(text, schedules, new RegExp(`${name} SCHEDULE `, "g"), / TABLE /);
    const item = sch[3];
    const para = sch[4];
    if (!item) return schedules;
    const items = within(
      text,
      schedules,
      new RegExp(` ${item}\\. (?=[A-Z])`, "g"),
      new RegExp(` ${Number(item) + 1}\\. (?=[A-Z])`),
    );
    if (!para) return items;
    return within(text, items, new RegExp(` \\( ${para} \\) `, "g"), / \( [a-z] \) /);
  }
  const tariff = /^measures for (\d{4} \d{2} \d{2} \d{2}), National Taxes$/.exec(pinpoint);
  if (tariff?.[1]) {
    if (!text.includes(`Measures ${tariff[1]} `)) return [];
    return between(text, all(text), / National Taxes /g, / Help Tariff Information /);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Latvia: likumi.lv consolidated text. Articles read "41.pants. ", "142. pants. " or, with a
// superscript number, "42. 1 pants. "; parts "(2) "; points "1) ".
// "art 42(2)" → 42. pants, part (2); "art 41(1)(1)" → its point 1; "art 140^5(4)" → 140.⁵ pants.
// ---------------------------------------------------------------------------
const LV_ANY_ARTICLE = /\s\d+\. ?(?:\d+ )?pants\. /;

function lv(text: string, pinpoint: string): Span[] | null {
  const art = /^art (\d+)(?:\^(\d+))?(?:\((\d+)\))?(?:\((\d+)\))?$/.exec(pinpoint);
  if (!art?.[1]) return null;
  const heading = art[2] ? `${art[1]}\\. ${art[2]} pants\\. ` : `${art[1]}\\. ?pants\\. `;
  const articles = between(text, all(text), new RegExp(`(?<=\\s)${heading}`, "g"), LV_ANY_ARTICLE);
  const part = art[3];
  if (!part) return articles;
  const parts = within(
    text,
    articles,
    new RegExp(` \\(${part}\\) `, "g"),
    new RegExp(` \\(${Number(part) + 1}\\) `),
  );
  const point = art[4];
  if (!point) return parts;
  return within(
    text,
    parts,
    new RegExp(` ${point}\\) `, "g"),
    new RegExp(` ${Number(point) + 1}\\) `),
  );
}

// ---------------------------------------------------------------------------
// Slovenia: PISRS consolidated texts (ZDDV-1 and its implementing Rules). Each article starts
// "N. člen" followed by its title in brackets, or by PISRS's case-law and EU-law links.
// "art 41(2)" → 41. člen, odstavek (2); "art 50(1) point 13" → its numbered point 13.
// ---------------------------------------------------------------------------
const SI_ARTICLE = / \d+\.[a-z]? člen (?=\(|Sodna |\d{5}[A-Z])/;

function si(text: string, pinpoint: string): Span[] | null {
  const art = /^art (\d+(?:\.[a-z])?)(?:\((\d+)\))?(?: point (\d+))?$/.exec(pinpoint);
  if (!art?.[1]) return null;
  // "41. člen", but "130.t člen".
  const number = art[1].includes(".") ? art[1] : `${art[1]}.`;
  const articles = between(
    text,
    all(text),
    new RegExp(` ${esc(number)} člen (?=\\(|Sodna |\\d{5}[A-Z])`, "g"),
    SI_ARTICLE,
  );
  const para = art[2];
  if (!para) return articles;
  const paras = within(
    text,
    articles,
    new RegExp(` \\(${para}\\) `, "g"),
    new RegExp(` \\(${Number(para) + 1}\\) `),
  );
  const point = art[3];
  if (!point) return paras;
  return within(
    text,
    paras,
    new RegExp(` ${point}\\. `, "g"),
    new RegExp(` ${Number(point) + 1}\\. `),
  );
}

// ---------------------------------------------------------------------------
// Croatia: acts as published in Narodne novine (the Official Gazette publishes no consolidated
// text). "art 7" → Članak 7. of the published act; "art 125.hn" → an article an amending act
// inserts; "art 7, art 38(2)(e)" → within Članak 7., the paragraph (2) point e) of Article 38 that
// it enacts (the amending article must name Article 38).
// ---------------------------------------------------------------------------
function hr(text: string, pinpoint: string): Span[] | null {
  const m = /^art (\d+(?:\.[a-z]+)?)(?:, art (\d+(?:\.[a-z]+)?)\((\d+)\)(?:\(([a-z])\))?)?$/.exec(
    pinpoint,
  );
  if (!m?.[1]) return null;
  const n = m[1];
  const end = /^\d+$/.test(n)
    ? new RegExp(` Članak ${Number(n) + 1}\\. `)
    : / Članak \d+\.(?:[a-z]+)? /;
  const articles = between(text, all(text), new RegExp(` Članak ${esc(n)}\\.? (?=\\S)`, "g"), end);
  const target = m[2];
  if (!target) return articles;
  const names = new RegExp(`[Čč]lan(?:ak|ku) ${esc(target)}\\. `);
  const amending = articles.filter(([s, e]) => names.test(text.slice(s, e)));
  const para = m[3];
  const paras = within(
    text,
    amending,
    new RegExp(`[ »]\\(${para}\\) `, "g"),
    new RegExp(`[ »]\\(${Number(para) + 1}\\) `),
  );
  const point = m[4];
  if (!point) return paras;
  return within(text, paras, new RegExp(` ${point}\\) `, "g"), / [a-z]\) /);
}

// ---------------------------------------------------------------------------
// Hungary: Nemzeti Jogszabálytár, a whole Act on one page (amendment footnote numbers inline).
// "82. § (1)" → section 82, paragraph (1); "2. § c)" → its point c); "3. számú melléklet" → that
// Annex; "3. számú melléklet I/A. rész 18." → item 18 of that Part of the Annex.
// ---------------------------------------------------------------------------
const HU_ANNEX = (n: string) => `${n}\\. számú melléklet a 2007\\. évi CXXVII\\. törvényhez`;

function hu(text: string, pinpoint: string): Span[] | null {
  const sec = /^(\d+(?:\/[A-Z])?)\. §(?: \((\d+)\))?(?: ([a-z])\))?$/.exec(pinpoint);
  if (sec?.[1]) {
    const sections = between(
      text,
      all(text),
      new RegExp(` ${esc(sec[1])}\\. § (?=\\S)`, "g"),
      / \d+(?:\/[A-Z])?\. § (?=[(A-ZÁÉÍÓÖŐÚÜŰ])/,
    );
    const para = sec[2];
    const paras = para
      ? within(
          text,
          sections,
          new RegExp(` \\(${para}\\) `, "g"),
          new RegExp(` \\(${Number(para) + 1}\\) `),
        )
      : sections;
    const point = sec[3];
    if (!point) return paras;
    return within(text, paras, new RegExp(` ${point}\\) `, "g"), / [a-z]\) /);
  }
  const annex = /^(\d+(?:\/[A-Z])?)\. számú melléklet(?: (I|I\/A|II)\. rész)?(?: (\d+)\.)?$/.exec(
    pinpoint,
  );
  if (annex?.[1]) {
    const annexes = between(
      text,
      all(text),
      new RegExp(HU_ANNEX(esc(annex[1])), "g"),
      new RegExp(HU_ANNEX("\\d+(?:/[A-Z])?")),
    );
    const part = annex[2];
    if (!part) return annexes;
    const parts = within(
      text,
      annexes,
      new RegExp(` ${esc(part)}\\. rész: `, "g"),
      / (?:I|I\/A|II|III)\. rész: /,
    );
    const item = annex[3];
    if (!item) return parts;
    return within(
      text,
      parts,
      new RegExp(` ${item}\\. `, "g"),
      new RegExp(` ${Number(item) + 1}\\. `),
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Greece: the administrative codification of the VAT Code (ν. 5144/2024) on Diavgeia, a PDF whose
// text carries "[[PAGE N]]" markers. "art 26(1) (p 40)" → Άρθρο 26, paragraph 1, on page 40;
// "art 2(1)(β) (p 4)" → its point β); "annex III part A (p 128)" → the introductory text of
// Part A; "annex III part A point 44 (p 131)" → that point; "annex III part C (p 133)" → Part C;
// "annex III" → the whole Annex. A page given in the pinpoint confines the span to that page.
// ---------------------------------------------------------------------------
const GR_ANY_ARTICLE = / Άρθρο \d+[Α-Ω]?\. | ΠΑΡΑΡΤΗΜΑ [IVX]+ /;
const GR_PART_LETTER: Record<string, string> = { A: "Α", B: "Β", C: "Γ" };
const GR_NEXT_PART: Record<string, RegExp> = {
  Α: / Β\. ΥΠΗΡΕΣΙΕΣ /,
  Β: / Γ\. ΕΞΑΙΡΕΣΕΙΣ /,
  Γ: /$^/,
};

function onPage(text: string, spans: Span[], page: string | undefined): Span[] {
  if (!page) return spans;
  const marker = `[[PAGE ${page}]]`;
  const start = text.indexOf(marker);
  if (start < 0) return [];
  const next = text.indexOf("[[PAGE ", start + marker.length);
  const end = next < 0 ? text.length : next;
  return spans.flatMap(([s, e]): Span[] =>
    Math.max(s, start) < Math.min(e, end) ? [[Math.max(s, start), Math.min(e, end)]] : [],
  );
}

function gr(text: string, pinpoint: string): Span[] | null {
  const paged = /^(.+?)(?: \(p (\d+)\))?$/.exec(pinpoint);
  const body = paged?.[1] ?? pinpoint;
  const page = paged?.[2];
  const art = /^art (\d+[Α-Ω]?)(?:\((\d+)\))?(?:\(([α-ω]{1,2})\))?$/.exec(body);
  if (art?.[1]) {
    let spans = between(text, all(text), new RegExp(` Άρθρο ${art[1]}\\. `, "g"), GR_ANY_ARTICLE);
    const para = art[2];
    if (para) {
      spans = within(
        text,
        spans,
        new RegExp(` ${para}\\. (?=\\S)`, "g"),
        new RegExp(` ${Number(para) + 1}\\. (?=\\S)`),
      );
    }
    const point = art[3];
    if (point) {
      spans = within(text, spans, new RegExp(` ${point}\\) `, "g"), / [α-ω]{1,2}\) /);
    }
    return onPage(text, spans, page);
  }
  const annex = /^annex III(?: part ([ΑΒΓABC])(?: point (\d+))?)?$/.exec(body);
  if (annex) {
    const annexes = between(text, all(text), / ΠΑΡΑΡΤΗΜΑ III ΑΓΑΘΑ /g, / ΠΑΡΑΡΤΗΜΑ IV /);
    const part = annex[1] && (GR_PART_LETTER[annex[1]] ?? annex[1]);
    if (!part) return onPage(text, annexes, page);
    const nextPart = GR_NEXT_PART[part];
    if (!nextPart) return null;
    const parts = within(text, annexes, new RegExp(` ${part}\\. [Α-Ω]`, "g"), nextPart);
    const point = annex[2];
    if (!point) {
      // Part A's introductory text runs up to its point 1; Parts B and C have no such split.
      return onPage(
        text,
        part === "Α" ? within(text, parts, / Α\. /g, / 1\. (?=\S)/) : parts,
        page,
      );
    }
    return onPage(
      text,
      within(
        text,
        parts,
        new RegExp(` ${point}\\. (?=\\S)`, "g"),
        new RegExp(` ${Number(point) + 1}\\. (?=\\S)`),
      ),
      page,
    );
  }
  return null;
}

const NATIONAL: Record<
  string,
  (text: string, pinpoint: string, html?: string) => Span[] | null | undefined
> = {
  BE: be,
  CA: ca,
  CH: ch,
  CZ: cz,
  DE: de,
  DK: dk,
  EE: ee,
  ES: es,
  FI: fi,
  FR: fr,
  GB: gb,
  GR: gr,
  HR: hr,
  HU: hu,
  IE: ie,
  IT: it,
  LT: lt,
  LU: lu,
  LV: lv,
  MT: mt,
  NL: nl,
  NO: no,
  PL: pl,
  PT: pt,
  // Goods-rate pages cite forms the country page's resolver leaves to the second.
  SE: (text, pinpoint) => se(text, pinpoint) ?? seGoods(text, pinpoint),
  SI: si,
  SK: sk,
};

/**
 * Spans for a national pinpoint, or undefined when the jurisdiction has no national forms or its
 * resolver leaves the form to the generic resolvers.
 */
export function nationalPinpointSpans(
  text: string,
  pinpoint: string,
  jurisdiction: string,
  html?: string,
): Span[] | null | undefined {
  const resolve = NATIONAL[jurisdiction];
  return resolve ? resolve(text, pinpoint, html) : undefined;
}
