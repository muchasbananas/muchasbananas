/**
 * Pinpoints in Finnish statutes on Finlex (finlex.fi), resolved against the HTML of the rendered
 * page (the archive a real browser session saved; see `fetchedVia: "browser"`). Cited in the
 * Finnish form without full stops:
 *
 * - `84 §`, `85 a §`: the section, from its heading to its end.
 * - `85 § 1 mom`: subsection (momentti) 1 of the section.
 * - `85 § 1 mom 6 kohta`: item (kohta) 6 of that subsection.
 * - `…, amendment note`: Finlex's editorial notes on that section or subsection ("L:lla 1358/2025
 *   muutettu johdantokappale tuli voimaan 1.1.2026. …"), and only those.
 * - `entry into force, 5.7.2024/462`: the entry-into-force provision of that amending act, printed
 *   after the statute text.
 *
 * Finlex's consolidated text keeps former and future wordings next to the current one. A note
 * ending "Aiempi sanamuoto kuuluu:" ("the former wording reads:") is followed by the former
 * wording as the next element. If the note says the amendment "tuli voimaan" (entered into
 * force), that next element is superseded. If it says "tulee voimaan" (will enter into force), the
 * element before the note is a wording not yet in force when the page was consolidated, and the
 * element after it may already be superseded; the resolver cannot tell from the page which is in
 * force, so both are left out. Notes are left out of every pinpoint except an amendment-note one.
 * A quote therefore passes only if it lies in wording Finlex shows as in force.
 *
 * Returns HTML spans (the caller maps them to the visible text), null for a Finlex pinpoint that
 * does not resolve (fails the check), and undefined for a pinpoint that is not a Finlex form.
 * Element classes are CSS-module names with a build hash prefix ("uKldUa_subsection"), so they are
 * matched by their suffix.
 */

export type Span = readonly [number, number];

interface Node {
  tag: string;
  classes: string[];
  id: string | undefined;
  start: number;
  end: number;
  parent: Node | undefined;
  children: Node[];
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

let lastTree: { html: string; root: Node; byId: Map<string, Node> } | null = null;

/** The element tree of `html` (tags only), cached for the last page. */
function tree(html: string) {
  if (lastTree?.html === html) return lastTree;
  const root: Node = {
    tag: "#root",
    classes: [],
    id: undefined,
    start: 0,
    end: html.length,
    parent: undefined,
    children: [],
  };
  const byId = new Map<string, Node>();
  const stack: Node[] = [root];
  const re = /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<(\/?)([a-zA-Z][\w:-]*)([^>]*)>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const [whole, , close, tagName, attrs] = m;
    if (!tagName) continue;
    const tag = tagName.toLowerCase();
    if (close) {
      const idx = stack.map((n) => n.tag).lastIndexOf(tag);
      if (idx <= 0) continue;
      for (const open of stack.splice(idx)) open.end = m.index + whole.length;
      continue;
    }
    const parent = stack[stack.length - 1] as Node;
    const node: Node = {
      tag,
      classes: /\bclass\s*=\s*"([^"]*)"/.exec(attrs ?? "")?.[1]?.split(/\s+/) ?? [],
      id: /\bid\s*=\s*"([^"]*)"/.exec(attrs ?? "")?.[1],
      start: m.index,
      end: m.index + whole.length,
      parent,
      children: [],
    };
    parent.children.push(node);
    if (node.id !== undefined && !byId.has(node.id)) byId.set(node.id, node);
    if (!VOID_TAGS.has(tag) && !whole.endsWith("/>")) stack.push(node);
  }
  for (const open of stack.slice(1)) open.end = html.length;
  lastTree = { html, root, byId };
  return lastTree;
}

const hasClass = (n: Node, suffix: string) =>
  n.classes.some((c) => c === suffix || c.endsWith(`_${suffix}`));

/** Visible words of an element, enough to read a note or an item number. */
function plainText(html: string, n: Node): string {
  return html
    .slice(n.start, n.end)
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>|<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;| /g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const isNote = (n: Node) => hasClass(n, "noteAuthorial");

/**
 * Elements of `scope` that are not wording in force: every note, the former wording after a note
 * on an amendment that entered into force, and both wordings around a note on an amendment that
 * has not (see the module comment).
 */
function notInForce(html: string, scope: Node): Set<Node> {
  const out = new Set<Node>();
  const visit = (parent: Node) => {
    const kids = parent.children;
    kids.forEach((n, i) => {
      if (!isNote(n)) return;
      out.add(n);
      const text = plainText(html, n);
      const former = /Aiempi sanamuoto kuuluu:$/.test(text);
      const future = /\btulee voimaan\b/.test(text);
      const next = kids[i + 1];
      const prev = kids[i - 1];
      if (former && next) out.add(next);
      if (future && prev) out.add(prev);
    });
    for (const n of kids) visit(n);
  };
  visit(scope);
  return out;
}

/** `scope` without the elements in `cut` (and their content), as HTML spans. */
function without(scope: Node, cut: Set<Node>): Span[] {
  const spans: Span[] = [];
  let pos = scope.start;
  const walk = (n: Node) => {
    for (const c of n.children) {
      if (cut.has(c)) {
        if (c.start > pos) spans.push([pos, c.start]);
        pos = c.end;
      } else {
        walk(c);
      }
    }
  };
  walk(scope);
  if (scope.end > pos) spans.push([pos, scope.end]);
  return spans;
}

/** The notes that are children of `n`, and for a section also those right after it. */
function notesOf(n: Node, followingToo: boolean): Node[] {
  const notes = n.children.filter(isNote);
  if (followingToo && n.parent) {
    const sibs = n.parent.children;
    for (let i = sibs.indexOf(n) + 1; i < sibs.length && isNote(sibs[i] as Node); i++) {
      notes.push(sibs[i] as Node);
    }
  }
  return notes;
}

const SECTION = /^(\d+)(?: ([a-z]))? §(?: (\d+) mom(?: (\d+) kohta)?)?(, amendment note)?$/;
const ENTRY_INTO_FORCE = /^entry into force, (\d{1,2})\.(\d{1,2})\.(\d{4})\/(\d+)$/;

export function finlexPinpointHtmlSpans(
  html: string | undefined,
  pinpoint: string,
): Span[] | null | undefined {
  const sec = SECTION.exec(pinpoint);
  const eif = ENTRY_INTO_FORCE.exec(pinpoint);
  if (!sec && !eif) return undefined;
  if (html === undefined) return null;
  const { byId } = tree(html);

  if (eif) {
    const [, d, m, y, num] = eif;
    const heading = byId.get(`entryIntoForce_${y}${(num ?? "").padStart(4, "0")}`);
    if (!heading?.parent || plainText(html, heading) !== `${d}.${m}.${y}/${num}:`) return null;
    const sibs = heading.parent.children;
    const from = sibs.indexOf(heading);
    let to = from + 1;
    while (to < sibs.length && !/^h[1-6]$/.test((sibs[to] as Node).tag)) to++;
    const last = sibs[to - 1] as Node;
    return [[heading.start, last.end]];
  }

  const [, n, letter, mom, kohta, note] = sec as RegExpExecArray;
  const headings = [...byId.values()].filter(
    (h) => /^h[1-6]$/.test(h.tag) && h.id?.endsWith(`__sec_${n}${letter ?? ""}`),
  );
  // One heading only: former wordings carry their own ids ("…__sec_85a_2").
  const heading = headings[0];
  if (headings.length !== 1 || !heading?.parent) return null;
  if (!plainText(html, heading).startsWith(`${n}${letter ? ` ${letter}` : ""} §`)) return null;
  const section = heading.parent;
  const sibs = section.parent?.children ?? [];
  const at = sibs.indexOf(section);
  // A section printed in a wording not yet in force, or itself the former wording, fails.
  const before = sibs[at - 1];
  const after = sibs[at + 1];
  if (after && isNote(after) && /\btulee voimaan\b/.test(plainText(html, after))) return null;
  if (before && isNote(before) && /Aiempi sanamuoto kuuluu:$/.test(plainText(html, before))) {
    return null;
  }

  let target = section;
  if (mom) {
    const subsection = section.children.filter((c) => hasClass(c, "subsection"))[Number(mom) - 1];
    if (!subsection) return null;
    target = subsection;
  }
  if (note) {
    if (kohta) return null;
    return notesOf(target, !mom).map((x) => [x.start, x.end] as Span);
  }
  const cut = notInForce(html, target);
  if (!kohta) return without(target, cut);
  const items = target.children.filter(
    (c) =>
      hasClass(c, "paragraph") &&
      !cut.has(c) &&
      c.children.some((k) => hasClass(k, "num") && plainText(html, k) === `${kohta})`),
  );
  return items.flatMap((item) => without(item, cut));
}
