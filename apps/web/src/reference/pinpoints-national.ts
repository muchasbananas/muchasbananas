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
// Spain: BOE consolidated text. "art 91.Uno.1.6º c)" → Artículo 91, apartado Uno;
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
  const art = /^art (\d+)\.(Uno|Dos|Tres|Cuatro|Cinco|Seis|Siete|Ocho|Nueve)\b/.exec(pinpoint);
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
// "Lista I, verba 2.6" → that item of List I (items are separated by zero-width spaces).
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
  const item = /^Lista (I|II), verba (\d+(?:\.\d+)*)$/.exec(pinpoint);
  if (item?.[1] && item[2]) {
    const lists = between(
      text,
      all(text),
      new RegExp(`LISTA ${item[1]} BENS`, "g"),
      item[1] === "I" ? /LISTA II BENS/ : /$^/,
    );
    return within(
      text,
      lists,
      new RegExp(`[\\s\\u200b]${esc(item[2])} - `, "g"),
      /[\s\u200b]\d+(?:\.\d+)* - /,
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

function ch(text: string, pinpoint: string, html?: string): Span[] | null {
  const m = /^Art\. (\d+[a-z]?)(?: Abs\. (\d+))?(?: Bst\. ([a-z]))?$/.exec(pinpoint);
  if (!m?.[1] || html === undefined) return null;
  let spans = chArticle(text, html, m[1]);
  if (m[2]) {
    spans = within(text, spans, new RegExp(`(?<= )${m[2]} (?=[A-ZÄÖÜ])`, "g"), / \d+ (?=[A-ZÄÖÜ])/);
  }
  if (m[3]) {
    spans = within(text, spans, new RegExp(`(?<= )${m[3]}\\. `, "g"), / [a-z]\. (?=\S)/);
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

const NATIONAL: Record<
  string,
  (text: string, pinpoint: string, html?: string) => Span[] | null | undefined
> = {
  DE: de,
  SE: se,
  ES: es,
  LT: lt,
  PT: pt,
  GB: gb,
  IE: ie,
  CA: ca,
  CH: ch,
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
