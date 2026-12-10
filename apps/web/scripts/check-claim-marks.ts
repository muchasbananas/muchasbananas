/**
 * Checks the built country pages using an HTML5 parser (parse5) so duplicate attributes
 * (`href="#broken" href="#ref-1"`), non-anchor tags (`<span href="#ref-1">`), and uncited prose
 * anywhere in `<main>` (including the country `<header>`, body, and `#references`) are caught:
 * - every claim shown (card, table cell or note) renders its exact proven `claim.display` text
 *   followed by its marks ("[P]" for a policy claim and the exact footnotes backing its evidence
 *   for a fact), and carries a unique `#claim-<id>` anchor for API trace links;
 * - every footnote link (`<a href="#ref-N">`) anywhere on the page resolves to a unique
 *   `<li id="ref-N">` whose body actually contains that footnote's expected pinpoint and verbatim
 *   quote, every reference is cited at least once, and `<a href="#policy">` resolves to
 *   `id="policy"`;
 * - every `<td>` on an evidenced page is backed by `data-claim`, and no uncited prose or value
 *   appears outside `data-claim` anywhere in the country `<header>`, body, or `#references`.
 *
 *   bun scripts/check-claim-marks.ts [distDir]
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type DefaultTreeAdapterTypes, parse } from "parse5";
import capturesJson from "../../../rules/evidence/captures.json" with { type: "json" };
import sourcesJson from "../../../rules/evidence/sources.json" with { type: "json" };
import overlayJson from "../../../rules/overlays/vat-and-deminimis.json" with { type: "json" };
import {
  archivePath,
  CapturesManifestSchema,
  type EvidenceRef,
  type EvidenceSource,
  EvidenceSourceSchema,
  evidenceKey,
  normalizeText,
  viewerPath,
} from "../../api/src/customs/evidence";
import { COUNTRY_EVIDENCE } from "../../api/src/customs/evidence-pack";
import { GOODS_RATE_EVIDENCE } from "../../api/src/customs/goods-rates";

const EVIDENCE_SOURCES: Record<string, EvidenceSource> = Object.fromEntries(
  Object.entries(sourcesJson.sources).map(([id, s]) => [id, EvidenceSourceSchema.parse(s)]),
);
const EVIDENCE_CAPTURES = CapturesManifestSchema.parse(capturesJson);
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const UNCITED_VALUE_RE =
  /\d+(?:\.\d+)?\s*%|\b(?:USD|EUR|GBP|ILS|CHF|CAD|AUD|NZD|JPY|SGD|NOK|KRW)\s*\d|\d\s*(?:shekels?|dollars?|euros?|pounds?)\b|[€$£₪]\s*\d/i;

const PAGE_LEGEND =
  "Each value below carries a footnote. The footnote gives the provision, the exact words of the source with the relevant words highlighted, a translation where the source is not in English, the date we fetched it, and a link to the quote highlighted in our archived copy of the source. Values marked [P] are Muchas Bananas policy, not law.";

const OSCOLA_LEGEND =
  "Citations follow OSCOLA. Highlighting in quotations is ours (emphasis added). Translations are the author's own, not official.";

function isElement(node: Node): node is Element {
  return "tagName" in node && "attrs" in node;
}

function getAttr(el: Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name === name)?.value;
}

function walkElements(root: ParentNode, visit: (el: Element) => void): void {
  for (const child of root.childNodes ?? []) {
    if (isElement(child)) {
      visit(child);
      walkElements(child, visit);
      if ("content" in child && child.content) {
        walkElements(child.content, visit);
      }
    }
  }
}

function textContent(node: Node, skip?: (el: Element) => boolean): string {
  if (node.nodeName === "#text" && "value" in node) return node.value;
  if (isElement(node) && skip?.(node)) return "";
  if ("childNodes" in node && Array.isArray(node.childNodes)) {
    return node.childNodes.map((c) => textContent(c, skip)).join(" ");
  }
  return "";
}

const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

/** Concatenates inline text without inserting synthetic spaces around inline phrasing tags, while preserving rendered breaks (<br> and block elements) as spaces. */
function inlineText(node: Node, skip?: (el: Element) => boolean): string {
  if (node.nodeName === "#text" && "value" in node) return node.value;
  if (isElement(node)) {
    if (skip?.(node)) return "";
    if (node.tagName === "br") return " ";
    const inner = (node.childNodes ?? []).map((c) => inlineText(c, skip)).join("");
    return BLOCK_TAGS.has(node.tagName) ? ` ${inner} ` : inner;
  }
  if ("childNodes" in node && Array.isArray(node.childNodes)) {
    return node.childNodes.map((c) => inlineText(c, skip)).join("");
  }
  return "";
}

function elementChildren(el: ParentNode): Element[] {
  return (el.childNodes ?? []).filter(isElement);
}

function directText(el: Element): string {
  return normalizeText(
    (el.childNodes ?? [])
      .filter((c) => c.nodeName === "#text" && "value" in c)
      .map((c) => ("value" in c ? c.value : ""))
      .join(" "),
  );
}

export interface ExpectedFootnote {
  num: number;
  ref: EvidenceRef;
  claimLabels: string[];
}

/** Expected reading-order footnotes and per-claim footnote numbers (matches [iso2].astro). */
export function expectedFootnotes(iso2: string): {
  footnotes: ExpectedFootnote[];
  claimNotes: Map<string, number[]>;
} {
  const doc = COUNTRY_EVIDENCE[iso2];
  const footnotes: ExpectedFootnote[] = [];
  const claimNotes = new Map<string, number[]>();
  if (!doc) return { footnotes, claimNotes };
  const order = [
    ...doc.cards.map((c) => c.claim),
    ...doc.tables.flatMap((t) => [...t.rows.flat(), ...t.notes]),
  ];
  const keyToNum = new Map<string, number>();
  for (const id of order) {
    if (claimNotes.has(id)) continue;
    const claim = doc.claims[id];
    if (!claim || claim.kind === "policy") {
      claimNotes.set(id, []);
      continue;
    }
    const nums: number[] = [];
    for (const ref of claim.evidence) {
      const key = evidenceKey(ref);
      let num = keyToNum.get(key);
      if (num === undefined) {
        num = footnotes.length + 1;
        keyToNum.set(key, num);
        footnotes.push({ num, ref, claimLabels: [claim.label] });
      } else {
        footnotes[num - 1]?.claimLabels.push(claim.label);
      }
      nums.push(num);
    }
    claimNotes.set(
      id,
      [...new Set(nums)].sort((a, b) => a - b),
    );
  }
  return { footnotes, claimNotes };
}

/** Expected reading-order footnote numbers for each shown claim (matches [iso2].astro). */
export function expectedClaimFootnotes(iso2: string): Map<string, number[]> {
  return expectedFootnotes(iso2).claimNotes;
}

export function claimMarkProblems(html: string, iso2: string, distDir?: string): string[] {
  const doc = COUNTRY_EVIDENCE[iso2];
  if (!doc) return [`${iso2}: no evidence`];
  const problems: string[] = [];
  const parsed = parse(html);

  const shown = [
    ...doc.cards.map((c) => c.claim),
    ...doc.tables.flatMap((t) => [...t.rows.flat(), ...t.notes]),
  ];
  const { footnotes: expectedList, claimNotes: expectedNotes } = expectedFootnotes(iso2);

  const allElements: Element[] = [];
  walkElements(parsed, (el) => allElements.push(el));

  const claimEls = allElements.filter((el) => getAttr(el, "data-claim") !== undefined);
  const idCounts = new Map<string, number>();
  for (const el of allElements) {
    const id = getAttr(el, "id");
    if (id) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  }

  const counts = new Map<string, number>();
  for (const id of shown) counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const [id, n] of counts) {
    const found = claimEls.filter((el) => getAttr(el, "data-claim") === id).length;
    if (found !== n) problems.push(`${iso2} ${id}: shown ${n} time(s), rendered ${found}`);
    const anchorCount = idCounts.get(`claim-${id}`) ?? 0;
    if (anchorCount !== 1) {
      problems.push(`${iso2} ${id}: expected 1 #claim-${id} anchor, found ${anchorCount}`);
    }
  }

  const refItems = allElements.filter(
    (el) => el.tagName === "li" && /^ref-\d+$/.test(getAttr(el, "id") ?? ""),
  );
  const refBodies = new Map<string, string>();
  for (const li of refItems) {
    const refId = getAttr(li, "id") ?? "";
    if (refBodies.has(refId)) {
      problems.push(`${iso2}: duplicate reference anchor #${refId}`);
    }
    refBodies.set(refId, normalizeText(inlineText(li)));
  }
  const definedRefs = new Set(refBodies.keys());
  for (const { num, ref } of expectedList) {
    const refId = `ref-${num}`;
    const totalWithId = idCounts.get(refId) ?? 0;
    if (totalWithId !== 1) {
      problems.push(`${iso2}: expected 1 element with id="${refId}", found ${totalWithId}`);
    }
    const body = refBodies.get(refId);
    if (!body) {
      problems.push(`${iso2}: missing expected reference #${refId}`);
      continue;
    }
    if (!body.includes(normalizeText(ref.pinpoint))) {
      problems.push(`${iso2}: #${refId} does not contain expected pinpoint "${ref.pinpoint}"`);
    }
    if (!body.includes(normalizeText(ref.quote))) {
      problems.push(`${iso2}: #${refId} does not contain expected quote for ${ref.sourceId}`);
    }
  }

  const citedRefs = new Set<string>();
  const policyIdCount = idCounts.get("policy") ?? 0;
  const hasPolicyTarget = policyIdCount === 1;
  if (policyIdCount > 1) {
    problems.push(`${iso2}: expected at most 1 element with id="policy", found ${policyIdCount}`);
  }

  const ALLOWED_INLINE_TAGS = new Set(["span", "a", "strong", "em", "code", "br", "mark", "ins"]);
  const ALLOWED_CLAIM_HOST_TAGS = new Set(["p", "td"]);
  const ALLOWED_CLAIM_INLINE_TAGS = new Set(["span", "strong", "em", "code", "br"]);
  const auditAllowedElements = (
    root: Element,
    allowed: Set<string>,
    where: string,
    skip?: (el: Element) => boolean,
  ) => {
    for (const child of elementChildren(root)) {
      if (skip?.(child)) continue;
      if (!allowed.has(child.tagName)) {
        problems.push(`${iso2}: unexpected element <${child.tagName}> in ${where}`);
        continue;
      }
      auditAllowedElements(child, allowed, where, skip);
    }
  };

  const seenFirstAppearance = new Set<number>();
  let nextExpectedRefNum = 1;
  const validatedMarkAnchors = new Set<Element>();

  for (const el of claimEls) {
    const id = getAttr(el, "data-claim") ?? "";
    const claim = doc.claims[id];
    if (!claim) {
      problems.push(`${iso2} ${id}: rendered but not defined`);
      continue;
    }
    if (!ALLOWED_CLAIM_HOST_TAGS.has(el.tagName)) {
      problems.push(`${iso2} ${id}: unexpected element <${el.tagName}> hosting data-claim`);
    }
    const isMarkSup = (child: Element) =>
      child.tagName === "sup" && getAttr(child, "data-marks-for") !== undefined;
    const renderedText = normalizeText(textContent(el, isMarkSup));
    if (renderedText !== normalizeText(claim.display)) {
      problems.push(
        `${iso2} ${id}: rendered text "${renderedText}" does not match claim.display "${normalizeText(claim.display)}"`,
      );
    }
    auditAllowedElements(el, ALLOWED_CLAIM_INLINE_TAGS, `claim ${id}`, isMarkSup);
    const sups: Element[] = [];
    walkElements(el, (child) => {
      if (isMarkSup(child)) {
        sups.push(child);
      }
    });
    if (sups.length > 1) {
      problems.push(`${iso2} ${id}: expected 1 footnote mark, found ${sups.length}`);
    }
    const sup = sups[0];
    const marksFor = sup ? getAttr(sup, "data-marks-for") : undefined;
    const marksKind = sup ? getAttr(sup, "data-marks-kind") : undefined;
    if (!sup || marksFor !== id) {
      problems.push(`${iso2} ${id}: shown without its marks`);
    } else if (marksKind !== claim.kind) {
      problems.push(`${iso2} ${id}: marked ${marksKind}, but the claim is ${claim.kind}`);
    } else {
      const supText = directText(sup);
      if (supText) {
        problems.push(
          `${iso2} ${id}: unexpected text "${supText.slice(0, 80)}" inside footnote mark`,
        );
      }
      const supChildren: Element[] = [];
      walkElements(sup, (child) => supChildren.push(child));
      for (const child of supChildren) {
        const href = getAttr(child, "href");
        if (href !== undefined && child.tagName !== "a") {
          problems.push(`${iso2} ${id}: footnote href used on non-<a> element <${child.tagName}>`);
        }
      }
      for (const directChild of elementChildren(sup)) {
        if (directChild.tagName !== "a") {
          problems.push(
            `${iso2} ${id}: unexpected element <${directChild.tagName}> inside footnote mark`,
          );
          continue;
        }
        for (const nested of elementChildren(directChild)) {
          problems.push(
            `${iso2} ${id}: unexpected element <${nested.tagName}> inside footnote link`,
          );
        }
      }
      const anchors = elementChildren(sup).filter((c) => c.tagName === "a");
      if (claim.kind === "policy") {
        const policyLink =
          anchors.length === 1 &&
          getAttr(anchors[0] as Element, "href") === "#policy" &&
          normalizeText(textContent(anchors[0] as Element)) === "[P]";
        if (!policyLink) {
          problems.push(`${iso2} ${id}: policy claim shown without [P]`);
        } else if (!hasPolicyTarget) {
          problems.push(`${iso2} ${id}: #policy link has no matching id="policy"`);
        } else {
          validatedMarkAnchors.add(anchors[0] as Element);
        }
      } else if (claim.kind === "fact") {
        const targets: string[] = [];
        for (const a of anchors) {
          const href = getAttr(a, "href") ?? "";
          const m = /^#(ref-(\d+))$/.exec(href);
          if (!m?.[1] || !m[2]) {
            problems.push(`${iso2} ${id}: footnote link has invalid href "${href}"`);
          } else {
            const label = normalizeText(textContent(a));
            const expectedLabel = `[${m[2]}]`;
            if (label !== expectedLabel) {
              problems.push(
                `${iso2} ${id}: footnote link #${m[1]} has label "${label}", expected "${expectedLabel}"`,
              );
            }
            const num = Number(m[2]);
            if (!seenFirstAppearance.has(num)) {
              if (num !== nextExpectedRefNum) {
                problems.push(
                  `${iso2} ${id}: footnote #ref-${num} first appears out of order (expected #ref-${nextExpectedRefNum})`,
                );
              }
              seenFirstAppearance.add(num);
              nextExpectedRefNum++;
            }
            validatedMarkAnchors.add(a);
            targets.push(m[1]);
          }
        }
        const expected = (expectedNotes.get(id) ?? []).map((n) => `ref-${n}`);
        if (targets.length === 0) {
          problems.push(`${iso2} ${id}: fact shown without a footnote`);
        } else if (targets.join(",") !== expected.join(",")) {
          problems.push(
            `${iso2} ${id}: footnote targets [${targets.join(", ")}] do not match expected [${expected.join(", ")}]`,
          );
        }
        for (const target of targets) {
          citedRefs.add(target);
          if (!definedRefs.has(target)) {
            problems.push(`${iso2} ${id}: footnote link #${target} has no matching reference`);
          }
        }
      }
    }
  }

  // Validate every <link> on the evidenced page so an arbitrary stylesheet cannot hide claims
  // or rewrite footnote labels behind the class/attribute allowlists.
  let stylesheetCount = 0;
  for (const el of allElements) {
    if (el.tagName !== "link") continue;
    const rel = (getAttr(el, "rel") ?? "").trim().toLowerCase();
    const href = (getAttr(el, "href") ?? "").trim();
    if (rel === "icon" && (href === "/logo.svg" || href === "/favicon.ico")) continue;
    if (rel === "stylesheet") {
      stylesheetCount++;
      const okPath = /^\/_astro\/[A-Za-z0-9._-]+\.css$/.test(href);
      if (!okPath) {
        problems.push(`${iso2}: unexpected stylesheet link "${href}" on evidenced page`);
      } else if (distDir && !existsSync(resolve(distDir, href.slice(1)))) {
        problems.push(`${iso2}: stylesheet link "${href}" missing from built dist`);
      }
      if (stylesheetCount > 1) {
        problems.push(`${iso2}: expected at most 1 stylesheet link, found ${stylesheetCount}`);
      }
      continue;
    }
    problems.push(`${iso2}: unexpected <link rel="${rel}" href="${href}"> on evidenced page`);
  }

  // Exact finite set of Tailwind classes emitted by Layout.astro (<html>/<body>/<main>) and
  // [iso2].astro inside <main>: no hiding utilities, no sub-10px text sizes, and no matching
  // foreground/background color pairs.
  const ALLOWED_EVIDENCED_CLASSES = new Set([
    "align-top",
    "bg-background",
    "bg-emerald-50",
    "bg-muted/30",
    "bg-muted/40",
    "bg-yellow-200",
    "border",
    "border-b",
    "border-emerald-600/40",
    "border-l-2",
    "border-t",
    "break-all",
    "divide-y",
    "flex",
    "flex-1",
    "flex-col",
    "flex-wrap",
    "font-medium",
    "font-mono",
    "font-normal",
    "font-semibold",
    "gap-2",
    "gap-4",
    "grid",
    "hover:text-foreground",
    "hover:underline",
    "inline-block",
    "italic",
    "items-baseline",
    "items-center",
    "justify-between",
    "leading-relaxed",
    "list-disc",
    "max-w-3xl",
    "max-w-6xl",
    "mb-6",
    "min-h-screen",
    "ml-0.5",
    "mt-1",
    "mx-auto",
    "overflow-x-auto",
    "p-4",
    "pb-12",
    "pl-3",
    "pl-4",
    "pt-1",
    "pt-2",
    "pt-6",
    "px-0.5",
    "px-2",
    "px-2.5",
    "px-4",
    "py-0.5",
    "py-2.5",
    "py-3",
    "rounded",
    "rounded-full",
    "rounded-lg",
    "rounded-md",
    "scroll-mt-20",
    "sm:grid-cols-3",
    "sm:px-6",
    "space-x-3",
    "space-y-1",
    "space-y-2",
    "space-y-3",
    "space-y-4",
    "space-y-8",
    "text-3xl",
    "text-[10px]",
    "text-[11px]",
    "text-base",
    "text-emerald-800",
    "text-foreground",
    "text-left",
    "text-lg",
    "text-muted-foreground",
    "text-sm",
    "text-xs",
    "tracking-tight",
    "underline",
    "underline-offset-2",
    "w-full",
  ]);

  function samePageCitationFragment(href: string, iso2: string): string | null {
    const basePath = `/customs/countries/${iso2.toLowerCase()}/`;
    let url: URL;
    try {
      url = new URL(href.trim(), `https://muchasbananas.com${basePath}`);
    } catch {
      return null;
    }
    const samePath =
      url.origin === "https://muchasbananas.com" &&
      (url.pathname === basePath ||
        url.pathname === basePath.slice(0, -1) ||
        url.pathname === `${basePath}index.html`);
    if (!samePath || !url.hash) return null;
    let frag = url.hash.slice(1);
    try {
      frag = decodeURIComponent(frag);
    } catch {
      // keep raw fragment
    }
    const m = /^(ref-\d+|policy)$/.exec(frag);
    return m?.[1] ?? null;
  }

  // Validate every #ref-N and #policy href anywhere in the parsed document (resolving same-page
  // relative URLs, whitespace, and percent-encoded fragments).
  for (const el of allElements) {
    const href = getAttr(el, "href");
    if (!href) continue;
    const target = samePageCitationFragment(href, iso2);
    if (!target) continue;
    if (el.tagName !== "a") {
      problems.push(`${iso2}: #${target} link rendered on non-<a> element <${el.tagName}>`);
    } else {
      if (!validatedMarkAnchors.has(el)) {
        problems.push(`${iso2}: #${target} link outside a validated claim mark`);
      }
      if (target === "policy") {
        if (!hasPolicyTarget) {
          problems.push(`${iso2}: #policy link has no matching id="policy"`);
        }
      } else if (!definedRefs.has(target)) {
        problems.push(`${iso2}: footnote link #${target} has no matching reference`);
      }
    }
  }

  for (const refId of definedRefs) {
    if (!citedRefs.has(refId)) {
      problems.push(`${iso2}: reference #${refId} is never cited`);
    }
  }

  // Disallow inline <style>, <script>, <template>, and <base> elements (a <base href> would
  // redirect relative #ref-N links off-page), and allow only known benign HTML attributes so
  // `hidden`, `style`, `aria-hidden`, `inert`, and `on*` handlers (e.g. `onclick`) cannot hide
  // citations or intercept navigation.
  const FORBIDDEN_TAGS = new Set(["style", "script", "template", "base"]);
  const ALLOWED_ATTRS = new Set([
    "alt",
    "aria-label",
    "charset",
    "class",
    "content",
    "data-claim",
    "data-marks-for",
    "data-marks-kind",
    "dir",
    "height",
    "href",
    "id",
    "lang",
    "name",
    "rel",
    "src",
    "target",
    "title",
    "type",
    "width",
  ]);
  for (const el of allElements) {
    if (FORBIDDEN_TAGS.has(el.tagName)) {
      problems.push(`${iso2}: unexpected <${el.tagName}> element on evidenced page`);
    }
    for (const attr of el.attrs) {
      if (!ALLOWED_ATTRS.has(attr.name)) {
        problems.push(
          `${iso2}: forbidden attribute "${attr.name}" on <${el.tagName}> on evidenced page`,
        );
      }
    }
  }

  // Allow only the exact set of known safe layout/typography Tailwind classes on <html>, <body>,
  // <main>, and everything inside <main> so no hiding/invisible/tiny-font/same-color class can
  // conceal claims, marks, or references.
  const checkVisibilityClasses = (el: Element) => {
    const cls = getAttr(el, "class") ?? "";
    for (const tok of cls.split(/\s+/).filter(Boolean)) {
      if (!ALLOWED_EVIDENCED_CLASSES.has(tok)) {
        problems.push(`${iso2}: disallowed class "${tok}" on <${el.tagName}> in evidenced content`);
      }
    }
  };
  for (const el of allElements) {
    if (el.tagName === "html" || el.tagName === "body" || el.tagName === "main") {
      checkVisibilityClasses(el);
    }
  }

  // Every table data cell on an evidenced page must carry a claim.
  for (const td of allElements.filter((el) => el.tagName === "td")) {
    if (getAttr(td, "data-claim") === undefined) {
      problems.push(`${iso2}: table cell rendered without data-claim`);
    }
  }

  // Audit ALL content inside <main> (or <body> for synthetic fragments): the country <header>,
  // the body between <header> and #references, and #references itself.
  const countryMeta = (
    overlayJson.countries as Record<string, { name: string; taxName: string } | undefined>
  )[iso2];
  const countryName = countryMeta?.name ?? iso2;
  const taxName = countryMeta?.taxName ?? "VAT";

  const mainEls = allElements.filter((el) => el.tagName === "main");
  const mainEl = mainEls.length === 1 ? mainEls[0] : undefined;
  if (!mainEl) {
    problems.push(`${iso2}: expected exactly 1 <main> element, found ${mainEls.length}`);
  } else {
    const mainDescendants: Element[] = [];
    walkElements(mainEl, (el) => {
      mainDescendants.push(el);
      checkVisibilityClasses(el);
    });
    const countryHeader = mainDescendants.find((el) => el.tagName === "header");
    const refsSection = mainDescendants.find(
      (el) => el.tagName === "section" && getAttr(el, "id") === "references",
    );

    // 1. Country header: only expected title, ISO2 badge, coverage back-link, and evidence badge.
    if (countryHeader) {
      const allowedHeaderText = new Set<string>([
        "← All Customs Coverage",
        iso2,
        "Every value footnoted to an official source or marked as policy",
        `${countryName} Customs & ${taxName} Guide`,
        countryName,
      ]);
      const checkHeader = (el: Element) => {
        const dt = directText(el);
        if (dt && !allowedHeaderText.has(dt)) {
          problems.push(`${iso2}: uncited text in country header: "${dt.slice(0, 80)}"`);
        }
        for (const child of elementChildren(el)) {
          const ct = normalizeText(textContent(child));
          if (child.tagName === "p" || child.tagName === "li" || child.tagName === "blockquote") {
            if (ct && !allowedHeaderText.has(ct)) {
              problems.push(`${iso2}: uncited prose in country header: "${ct.slice(0, 80)}"`);
            }
            auditAllowedElements(child, ALLOWED_INLINE_TAGS, "country header");
          } else if (!["div", "a", "span", "h1"].includes(child.tagName)) {
            problems.push(`${iso2}: unexpected element <${child.tagName}> in country header`);
          } else {
            checkHeader(child);
          }
        }
      };
      checkHeader(countryHeader);
    }

    // 2. Body outside countryHeader and refsSection: only data-claim elements, <pre>, and known UI chrome.
    const allowedChrome = new Set<string>([
      PAGE_LEGEND,
      "Query via API",
      // The link to the country's goods-rate page, which carries its own evidence.
      `${taxName} on imports of particular goods (eyewear), with sources`,
      ...doc.cards.map((c) => normalizeText(c.title)),
      ...doc.tables.map((t) => normalizeText(t.title)),
      ...doc.tables.flatMap((t) => t.columns.map((col) => normalizeText(col))),
      // The link to the country's goods-rate page, itself an evidenced page; it states no value.
      ...(GOODS_RATE_EVIDENCE[iso2]
        ? [`${taxName} on imports of particular goods (eyewear), with sources`]
        : []),
    ]);

    const ALLOWED_BODY_CONTAINERS = new Set([
      "div",
      "section",
      "table",
      "thead",
      "tbody",
      "tr",
      "ul",
      "ol",
      "dl",
    ]);
    const ALLOWED_BODY_CHROME = new Set([
      "p",
      "li",
      "blockquote",
      "dd",
      "dt",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "th",
    ]);
    const ALLOWED_PRE_TAGS = new Set(["code"]);

    const bodyTextOutsideClaims: string[] = [];
    const auditBodyNode = (node: Node) => {
      if (node.nodeName === "#text" && "value" in node) {
        const t = normalizeText(node.value);
        if (t) {
          bodyTextOutsideClaims.push(t);
          problems.push(`${iso2}: uncited text outside data-claim: "${t.slice(0, 80)}"`);
        }
        return;
      }
      if (!isElement(node)) return;
      if (node === countryHeader || node === refsSection) return;
      if (getAttr(node, "data-claim") !== undefined) return;
      if (node.tagName === "pre") {
        const pt = normalizeText(textContent(node));
        const expectedCurl = `curl https://api.muchasbananas.com/v1/customs/countries/${iso2}`;
        if (pt && pt !== expectedCurl) {
          bodyTextOutsideClaims.push(pt);
          problems.push(`${iso2}: uncited prose in <pre>: "${pt.slice(0, 80)}"`);
        }
        auditAllowedElements(node, ALLOWED_PRE_TAGS, "<pre>");
        return;
      }

      if (ALLOWED_BODY_CHROME.has(node.tagName)) {
        const t = normalizeText(textContent(node));
        if (t) {
          bodyTextOutsideClaims.push(t);
          if (!allowedChrome.has(t)) {
            problems.push(`${iso2}: uncited prose outside data-claim: "${t.slice(0, 80)}"`);
          }
        }
        auditAllowedElements(node, ALLOWED_INLINE_TAGS, "country body");
        return;
      }

      if (!ALLOWED_BODY_CONTAINERS.has(node.tagName)) {
        problems.push(`${iso2}: unexpected element <${node.tagName}> outside data-claim`);
        return;
      }

      for (const child of node.childNodes ?? []) {
        auditBodyNode(child);
      }
    };
    for (const child of mainEl.childNodes ?? []) {
      auditBodyNode(child);
    }
    const stray = UNCITED_VALUE_RE.exec(bodyTextOutsideClaims.join(" "));
    if (stray) {
      problems.push(`${iso2}: uncited value "${stray[0]}" outside any data-claim element`);
    }

    // 3. #references section: required inside <main>, with only expected structure (heading,
    //    OSCOLA legend, <ol> of #ref-N, #policy list, and optional omitted-items box).
    if (!refsSection) {
      problems.push(`${iso2}: missing #references section inside main content`);
    } else {
      const ALLOWED_REF_TAGS = new Set([
        "h2",
        "p",
        "ol",
        "ul",
        "li",
        "div",
        "blockquote",
        "span",
        "mark",
        "ins",
        "a",
        "strong",
        "em",
        "code",
        "br",
      ]);
      auditAllowedElements(refsSection, ALLOWED_REF_TAGS, "#references");
      const expectedOmitted = new Set(doc.omitted.map((o) => normalizeText(o.label)));
      const policyLabels = new Set(
        Object.values(doc.claims)
          .filter((c) => c.kind === "policy")
          .map((c) => normalizeText(`${c.label} — ${c.policyNote ?? ""}`)),
      );
      const refDirectText = directText(refsSection);
      if (refDirectText) {
        problems.push(`${iso2}: uncited text in #references: "${refDirectText.slice(0, 80)}"`);
      }
      const auditedRefs = new Set<string>();
      for (const child of elementChildren(refsSection)) {
        const ct = normalizeText(textContent(child));
        if (child.tagName === "h2" && ct === "References") continue;
        if (child.tagName === "p" && ct === OSCOLA_LEGEND) continue;
        if (child.tagName === "ol") {
          if (directText(child)) {
            problems.push(`${iso2}: uncited text in #references list`);
          }
          const expectedByNum = new Map(expectedList.map((f) => [String(f.num), f]));
          const stripQuoteChrome = (s: string) =>
            normalizeText(s)
              .replace(/\s*\(emphasis added\)\s*$/, "")
              .replace(/^[“"]/, "")
              .replace(/[”"]$/, "");
          let expectedRefOrder = 1;
          for (const item of elementChildren(child)) {
            const refId = getAttr(item, "id") ?? "";
            const m = /^ref-(\d+)$/.exec(refId);
            if (item.tagName !== "li" || !m?.[1]) {
              problems.push(`${iso2}: unexpected element <${item.tagName}> in #references list`);
              continue;
            }
            const num = m[1];
            if (Number(num) !== expectedRefOrder) {
              problems.push(
                `${iso2}: #references item #${refId} is out of order (expected #ref-${expectedRefOrder})`,
              );
            }
            expectedRefOrder++;
            const exp = expectedByNum.get(num);
            if (!exp) {
              problems.push(`${iso2}: unexpected reference #${refId}`);
              continue;
            }
            auditedRefs.add(refId);
            const src = EVIDENCE_SOURCES[exp.ref.sourceId];
            const snap = EVIDENCE_CAPTURES.snapshots[exp.ref.sourceId];
            const itemDirect = directText(item);
            if (itemDirect) {
              problems.push(`${iso2}: uncited text in #${refId}: "${itemDirect.slice(0, 80)}"`);
            }
            const expectedSupports = new Set(exp.claimLabels.map((l) => normalizeText(l)));
            let citationCount = 0;
            let versionCount = 0;
            let quoteCount = 0;
            let translationCount = 0;
            let linkLineCount = 0;
            let supportsCount = 0;
            let corrigendaCount = 0;
            for (const sub of elementChildren(item)) {
              const st = normalizeText(inlineText(sub));
              if (sub.tagName === "blockquote") {
                quoteCount++;
                if (stripQuoteChrome(st) !== normalizeText(exp.ref.quote)) {
                  problems.push(
                    `${iso2}: #${refId} blockquote does not match expected verbatim quote`,
                  );
                }
                continue;
              }
              if (sub.tagName === "p") {
                const expectedCitation =
                  src && snap
                    ? normalizeText(
                        `[${num}] ${src.oscola}, ${exp.ref.pinpoint} <${src.url}> accessed ${longDate(snap.fetchedAt)}.`,
                      )
                    : null;
                const pAnchors = elementChildren(sub).filter((c) => c.tagName === "a");
                const okCitation =
                  expectedCitation !== null &&
                  src !== undefined &&
                  st === expectedCitation &&
                  pAnchors.length === 1 &&
                  getAttr(pAnchors[0] as Element, "href") === src.url;
                if (okCitation) {
                  citationCount++;
                  continue;
                }
                const okVersion =
                  src !== undefined && st === normalizeText(`Version: ${src.versionInForce}.`);
                if (okVersion) {
                  versionCount++;
                  continue;
                }
                const okTranslation =
                  exp.ref.translation !== undefined &&
                  st === normalizeText(`“${exp.ref.translation}” (author's translation)`);
                if (okTranslation) {
                  translationCount++;
                  continue;
                }
                const expectedImg = EVIDENCE_CAPTURES.images[evidenceKey(exp.ref)]?.path.replace(
                  /^apps\/web\/public/,
                  "",
                );
                const expectedPrimaryHref =
                  src?.format === "pdf" ? expectedImg : viewerPath(exp.ref);
                const expectedArchiveHref =
                  src && snap ? archivePath(snap.sha256, src.format) : undefined;
                const expectedLinkText =
                  src && snap
                    ? normalizeText(
                        `${src.format === "pdf" ? "View the highlighted excerpt from the archived PDF" : "View the quote highlighted in the archived copy"} fetched ${longDate(snap.fetchedAt)}, SHA-256 ${snap.sha256.slice(0, 16)}…`,
                      )
                    : null;
                const allPAnchors: Element[] = [];
                walkElements(sub, (c) => {
                  if (c.tagName === "a") allPAnchors.push(c);
                });
                const okLinkLine =
                  expectedLinkText !== null &&
                  normalizeText(textContent(sub)) === expectedLinkText &&
                  allPAnchors.length === 2 &&
                  getAttr(allPAnchors[0] as Element, "href") === expectedPrimaryHref &&
                  getAttr(allPAnchors[1] as Element, "href") === expectedArchiveHref;
                if (okLinkLine) {
                  linkLineCount++;
                  continue;
                }
                if (st) {
                  problems.push(`${iso2}: uncited prose in #${refId}: "${st.slice(0, 80)}"`);
                }
                continue;
              }
              if (sub.tagName === "a" && st === "Screenshot of the highlighted quote") {
                continue;
              }
              if (sub.tagName === "div") {
                const dt = directText(sub);
                if (dt) {
                  problems.push(`${iso2}: uncited text in #${refId} div: "${dt.slice(0, 80)}"`);
                }
                const divChildren = elementChildren(sub);
                const first = divChildren[0];
                if (
                  first?.tagName === "p" &&
                  normalizeText(inlineText(first)) === "Supports:" &&
                  divChildren.length === 2 &&
                  divChildren[1]?.tagName === "ul"
                ) {
                  supportsCount++;
                  const ul = divChildren[1];
                  if (directText(ul)) {
                    problems.push(`${iso2}: uncited text in #${refId} Supports list`);
                  }
                  for (const supChild of elementChildren(ul)) {
                    if (supChild.tagName !== "li") {
                      problems.push(
                        `${iso2}: unexpected element <${supChild.tagName}> in #${refId} Supports`,
                      );
                      continue;
                    }
                    const full = normalizeText(textContent(supChild));
                    const stripped = full.replace(/ Suggest a correction$/, "");
                    if (full && !expectedSupports.has(full) && !expectedSupports.has(stripped)) {
                      problems.push(
                        `${iso2}: uncited item in #${refId} Supports: "${full.slice(0, 80)}"`,
                      );
                    }
                  }
                  continue;
                }
                const matchedCorr = (src?.correctedBy ?? []).some((corr) => {
                  const cs = EVIDENCE_SOURCES[corr.sourceId];
                  const csnap = EVIDENCE_CAPTURES.snapshots[corr.sourceId];
                  if (!cs || !csnap || divChildren.length !== 3) return false;
                  const [cp, cbq, ca] = divChildren;
                  if (cp?.tagName !== "p" || cbq?.tagName !== "blockquote" || ca?.tagName !== "a") {
                    return false;
                  }
                  const expectedCorrCite = normalizeText(
                    `Corrected by ${cs.oscola}, ${corr.pinpoint} <${cs.url}> accessed ${longDate(csnap.fetchedAt)}:`,
                  );
                  const cpAnchors = elementChildren(cp).filter((c) => c.tagName === "a");
                  const expectedCorrLink = normalizeText(
                    `View the correction highlighted in the archived copy (SHA-256 ${csnap.sha256.slice(0, 16)}…)`,
                  );
                  return (
                    normalizeText(inlineText(cp)) === expectedCorrCite &&
                    cpAnchors.length === 1 &&
                    getAttr(cpAnchors[0] as Element, "href") === cs.url &&
                    stripQuoteChrome(normalizeText(inlineText(cbq))) ===
                      normalizeText(corr.quote) &&
                    normalizeText(inlineText(ca)) === expectedCorrLink &&
                    getAttr(ca, "href") === viewerPath(corr)
                  );
                });
                if (matchedCorr) {
                  corrigendaCount++;
                  continue;
                }
                problems.push(`${iso2}: uncited div in #${refId}: "${st.slice(0, 80)}"`);
                continue;
              }
              if (st) {
                problems.push(`${iso2}: unexpected element <${sub.tagName}> in #${refId}`);
              }
            }
            if (citationCount !== 1) {
              problems.push(`${iso2}: #${refId} missing complete citation paragraph`);
            }
            if (versionCount !== 1) {
              problems.push(`${iso2}: #${refId} missing version paragraph`);
            }
            if (quoteCount !== 1) {
              problems.push(`${iso2}: #${refId} missing quotation`);
            }
            if (exp.ref.translation !== undefined && translationCount !== 1) {
              problems.push(`${iso2}: #${refId} missing translation paragraph`);
            }
            if (linkLineCount !== 1) {
              problems.push(`${iso2}: #${refId} missing viewer/archive link paragraph`);
            }
            if (supportsCount !== 1) {
              problems.push(`${iso2}: #${refId} missing Supports list`);
            }
            if (corrigendaCount !== (src?.correctedBy.length ?? 0)) {
              problems.push(`${iso2}: #${refId} missing expected corrigendum`);
            }
          }
          continue;
        }
        if (child.tagName === "div" && getAttr(child, "id") === "policy") {
          if (directText(child)) {
            problems.push(`${iso2}: uncited text in #policy`);
          }
          for (const pc of elementChildren(child)) {
            const pct = normalizeText(textContent(pc));
            if (pc.tagName === "p" && pct === "[P] Muchas Bananas policy, not law") continue;
            if (pc.tagName === "ul") {
              if (directText(pc)) {
                problems.push(`${iso2}: uncited text in #policy list`);
              }
              for (const li of elementChildren(pc)) {
                if (li.tagName !== "li") {
                  problems.push(`${iso2}: unexpected element <${li.tagName}> in #policy list`);
                  continue;
                }
                const full = normalizeText(textContent(li));
                const stripped = full.replace(/ Suggest a correction$/, "");
                if (full && !policyLabels.has(full) && !policyLabels.has(stripped)) {
                  problems.push(`${iso2}: uncited item in #policy: "${full.slice(0, 80)}"`);
                }
              }
              continue;
            }
            if (pct) {
              problems.push(`${iso2}: uncited prose in #policy: "${pct.slice(0, 80)}"`);
            }
          }
          continue;
        }
        if (
          child.tagName === "div" &&
          expectedOmitted.size > 0 &&
          elementChildren(child)[0]?.tagName === "p" &&
          normalizeText(textContent(elementChildren(child)[0] as Element)) ===
            "Not shown on this page"
        ) {
          if (directText(child)) {
            problems.push(`${iso2}: uncited text in omitted box`);
          }
          for (const oc of elementChildren(child).slice(1)) {
            if (oc.tagName === "ul") {
              if (directText(oc)) {
                problems.push(`${iso2}: uncited text in omitted list`);
              }
              for (const li of elementChildren(oc)) {
                if (li.tagName !== "li") {
                  problems.push(`${iso2}: unexpected element <${li.tagName}> in omitted list`);
                  continue;
                }
                const lt = normalizeText(textContent(li));
                if (lt && !expectedOmitted.has(lt)) {
                  problems.push(`${iso2}: uncited item in omitted list: "${lt.slice(0, 80)}"`);
                }
              }
            } else {
              const oct = normalizeText(textContent(oc));
              if (oct) {
                problems.push(`${iso2}: uncited prose in omitted box: "${oct.slice(0, 80)}"`);
              }
            }
          }
          continue;
        }
        if (ct) {
          problems.push(`${iso2}: uncited prose in #references: "${ct.slice(0, 80)}"`);
        }
      }
      for (const { num } of expectedList) {
        if (!auditedRefs.has(`ref-${num}`)) {
          problems.push(`${iso2}: expected reference #ref-${num} not audited in #references`);
        }
      }
    }
  }

  // 4. Audit <body> content outside <main>: only the shared site <header> and <footer> chrome
  //    from Layout.astro is allowed; reject any uncited prose or fiscal claim placed outside <main>.
  const bodyEl = allElements.find((el) => el.tagName === "body");
  if (bodyEl) {
    const allowedSiteHeaderText = new Set([
      "Muchas Bananas",
      "Customs",
      "API Docs",
      "Pricing",
      "Shipping",
      "GitHub",
      "API Reference",
    ]);
    const allowedSiteFooterText = new Set([
      "Muchas Bananas — Open-Source (AGPL-3.0) Cross-Border Commerce APIs",
      'Informational landed-cost estimates & merchant compliance checklists (basis: "estimate"), not legal or tax advice. Country and guide pages list their sources; check them before relying on a value. Values marked "Unverified — evidence pending" have not yet been checked against primary sources.',
      "Docs",
      "OpenAPI 3.1",
      "llms.txt",
      "Sitemap",
      "GitHub",
    ]);
    const isVersionBadge = (s: string) =>
      /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\s+·\s+built\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+UTC(?:\s+·\s+commit\s+[0-9a-f]+)?\s+·\s+data\s+\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)?$/.test(
        s,
      );
    const auditLayoutNode = (node: Node, allowed: Set<string>, where: string): void => {
      if (node.nodeName === "#text" && "value" in node) {
        const t = normalizeText(node.value);
        if (t && !allowed.has(t) && !isVersionBadge(t)) {
          problems.push(`${iso2}: uncited text in ${where}: "${t.slice(0, 80)}"`);
        }
        return;
      }
      if (!isElement(node)) return;
      if (node.tagName === "img") {
        const alt = normalizeText(getAttr(node, "alt") ?? "");
        if (alt && !allowed.has(alt)) {
          problems.push(`${iso2}: unexpected img alt in ${where}: "${alt.slice(0, 80)}"`);
        }
        return;
      }
      if (!["div", "nav", "a", "span", "p"].includes(node.tagName)) {
        problems.push(`${iso2}: unexpected element <${node.tagName}> in ${where}`);
        return;
      }
      if (["p", "a"].includes(node.tagName)) {
        const t = normalizeText(inlineText(node));
        if (t && !allowed.has(t) && !isVersionBadge(t)) {
          problems.push(`${iso2}: uncited prose in ${where}: "${t.slice(0, 80)}"`);
        }
        for (const c of node.childNodes ?? []) {
          if (isElement(c)) auditLayoutNode(c, allowed, where);
        }
        return;
      }
      for (const child of node.childNodes ?? []) {
        auditLayoutNode(child, allowed, where);
      }
    };
    let siteHeaderCount = 0;
    let siteFooterCount = 0;
    let seenMain = false;
    for (const child of bodyEl.childNodes ?? []) {
      if (child.nodeName === "#text" && "value" in child) {
        const t = normalizeText(child.value);
        if (t) problems.push(`${iso2}: uncited text outside <main>: "${t.slice(0, 80)}"`);
        continue;
      }
      if (!isElement(child)) continue;
      if (child.tagName === "main") {
        seenMain = true;
        continue;
      }
      if (child.tagName === "header") {
        siteHeaderCount++;
        if (siteHeaderCount > 1 || seenMain) {
          problems.push(`${iso2}: unexpected extra or misplaced site <header>`);
        }
        for (const hc of child.childNodes ?? []) {
          auditLayoutNode(hc, allowedSiteHeaderText, "site header");
        }
        continue;
      }
      if (child.tagName === "footer") {
        siteFooterCount++;
        if (siteFooterCount > 1 || !seenMain) {
          problems.push(`${iso2}: unexpected extra or misplaced site <footer>`);
        }
        for (const fc of child.childNodes ?? []) {
          auditLayoutNode(fc, allowedSiteFooterText, "site footer");
        }
        continue;
      }
      problems.push(`${iso2}: unexpected element <${child.tagName}> outside <main>`);
    }
  }

  return problems;
}

if (import.meta.main) {
  const dist = resolve(process.argv[2] ?? "dist");
  const problems = Object.keys(COUNTRY_EVIDENCE).flatMap((iso2) =>
    claimMarkProblems(
      readFileSync(resolve(dist, `customs/countries/${iso2.toLowerCase()}/index.html`), "utf8"),
      iso2,
      dist,
    ),
  );
  if (problems.length > 0) {
    console.error(`Claim marks missing on built pages:\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log(`Claim marks OK on ${Object.keys(COUNTRY_EVIDENCE).length} evidenced pages`);
}
