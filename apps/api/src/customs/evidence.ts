/**
 * Claim-level evidence: every value a page displays is a claim, and every factual claim carries
 * verbatim, pinpointed, captured proof from a primary source. See AGENTS.md for the standard.
 */
import { z } from "zod";
import { Iso2Schema, IsoDateSchema } from "./schemas.js";

/** One fetched document (a page of a statute, an act on EUR-Lex). Formatted per OSCOLA. */
export const EvidenceSourceSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  jurisdiction: z.string().min(2),
  authority: z.string().min(1),
  /** OSCOLA reference without pinpoint, URL or access date. */
  oscola: z.string().min(1),
  /** Canonical URL cited to readers (ELI where one exists). */
  url: z.string().url(),
  /** URL the capture tool fetches; same document as `url`, rendered as plain HTML. */
  captureUrl: z.string().url(),
  language: z.enum(["en", "de"]),
  /** Version of the text in force when fetched, in words. */
  versionInForce: z.string().min(1),
  /** Text that must appear in the fetched page to prove `versionInForce`. */
  versionQuote: z.string().min(1),
});
export type EvidenceSource = z.infer<typeof EvidenceSourceSchema>;

export const EvidenceRefSchema = z.object({
  sourceId: z.string().min(1),
  /** OSCOLA pinpoint, e.g. "s 10(1a)", "art 2", "annex 3 item 1". */
  pinpoint: z.string().min(1),
  /** Verbatim, in the source language, as visible on the page (whitespace-normalised). */
  quote: z.string().min(10),
  /** Substrings of `quote` highlighted on the page and in the capture ("emphasis added"). */
  emphasis: z.array(z.string().min(1)).min(1),
  /** Required when the source is not in English; rendered as "(author's translation)". */
  translation: z.string().min(1).optional(),
});
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;

const ScalarSchema = z.union([z.number(), z.string(), z.boolean(), z.null()]);

export const ClaimSchema = z
  .object({
    /** What is asserted, in one sentence (used for the correction form and screen readers). */
    label: z.string().min(1),
    /** Text shown in the cell. */
    display: z.string().min(1),
    kind: z.enum(["fact", "policy"]),
    /** Data values this claim states; the check fails if the rule data drifts from them. */
    binds: z.array(z.object({ path: z.string().min(1), equals: ScalarSchema })).default([]),
    /** Each group must be found in some quote; any alternative in a group satisfies it. */
    mustQuote: z.array(z.array(z.string().min(1)).min(1)).default([]),
    evidence: z.array(EvidenceRefSchema).default([]),
    /** For kind "policy": why this is our decision, shown instead of a citation. */
    policyNote: z.string().min(1).optional(),
  })
  .superRefine((c, ctx) => {
    if (c.kind === "fact" && (c.evidence.length === 0 || c.mustQuote.length === 0)) {
      ctx.addIssue({ code: "custom", message: "fact claims need evidence and mustQuote" });
    }
    if (c.kind === "policy" && (c.evidence.length > 0 || !c.policyNote)) {
      ctx.addIssue({ code: "custom", message: "policy claims carry a policyNote and no citation" });
    }
  });
export type Claim = z.infer<typeof ClaimSchema>;

export const CountryEvidenceSchema = z.object({
  country: Iso2Schema,
  cards: z.array(z.string()),
  tables: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      columns: z.array(z.string()).min(1),
      rows: z.array(z.array(z.string())),
      notes: z.array(z.string()).default([]),
    }),
  ),
  claims: z.record(z.string(), ClaimSchema),
  /** Values in the rule data deliberately not shown, and why. */
  omitted: z.array(z.object({ path: z.string(), reason: z.string() })).default([]),
});
export type CountryEvidence = z.infer<typeof CountryEvidenceSchema>;

export const CapturesManifestSchema = z.object({
  snapshots: z.record(
    z.string(),
    z.object({
      path: z.string(),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      fetchedAt: IsoDateSchema,
      finalUrl: z.string().url(),
    }),
  ),
  images: z.record(
    z.string(),
    z.object({ path: z.string(), sourceId: z.string(), capturedAt: IsoDateSchema }),
  ),
});
export type CapturesManifest = z.infer<typeof CapturesManifestSchema>;

/** Classes the sources use for screen-reader-only duplicates of the visible text. */
export const HIDDEN_CLASSES = ["sr-only", "onlyScreenreader"] as const;

export function normalizeText(s: string): string {
  return s.replace(/[   ]/g, " ").replace(/­/g, "").replace(/\s+/g, " ").trim();
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  times: "×",
  euro: "€",
  sect: "§",
  auml: "ä",
  ouml: "ö",
  uuml: "ü",
  Auml: "Ä",
  Ouml: "Ö",
  Uuml: "Ü",
  szlig: "ß",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  ndash: "–",
  mdash: "—",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return NAMED_ENTITIES[e] ?? m;
  });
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

/**
 * Text a sighted reader sees: drops scripts, styles and screen-reader-only duplicates, and puts a
 * space at every tag boundary. The capture tool applies the same rule to the live DOM.
 */
export function htmlToVisibleText(html: string): string {
  const out: string[] = [];
  const stack: { tag: string; hidden: boolean }[] = [];
  const hiddenDepth = () => stack.some((s) => s.hidden);
  const re =
    /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<\/?([a-zA-Z][\w:-]*)([^>]*)>|([^<]+)/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const [whole, , tagName, attrs, text] = m;
    if (text !== undefined) {
      if (!hiddenDepth()) out.push(decodeEntities(text));
      continue;
    }
    out.push(" ");
    if (!tagName) continue;
    const tag = tagName.toLowerCase();
    if (whole.startsWith("</")) {
      const idx = stack.map((s) => s.tag).lastIndexOf(tag);
      if (idx >= 0) stack.length = idx;
      continue;
    }
    if (VOID_TAGS.has(tag) || whole.endsWith("/>")) continue;
    const cls = /\bclass\s*=\s*["']([^"']*)["']/i.exec(attrs ?? "")?.[1]?.split(/\s+/) ?? [];
    stack.push({ tag, hidden: cls.some((c) => (HIDDEN_CLASSES as readonly string[]).includes(c)) });
  }
  return normalizeText(out.join(""));
}

/** Stable key for one piece of evidence; names its capture image. */
export function evidenceKey(ref: EvidenceRef): string {
  const input = `${ref.pinpoint}\u0000${normalizeText(ref.quote)}\u0000${ref.emphasis.join("\u0001")}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  return `${ref.sourceId}--${hex}`;
}

/**
 * Resolves "country.reducedRates[ratePct=13].scope" against a context object. A `[key=value]`
 * segment selects the first array element whose `key` equals `value` (compared as strings).
 */
export function resolvePath(context: unknown, path: string): unknown {
  let cur: unknown = context;
  for (const seg of path.match(/[^.[\]]+|\[[^\]]+\]/g) ?? []) {
    if (cur === null || cur === undefined) return undefined;
    if (seg.startsWith("[")) {
      const [k, v] = seg.slice(1, -1).split("=");
      if (!Array.isArray(cur) || k === undefined) return undefined;
      cur = cur.find((el) => String((el as Record<string, unknown>)[k]) === v);
    } else {
      cur = (cur as Record<string, unknown>)[seg];
    }
  }
  return cur;
}
