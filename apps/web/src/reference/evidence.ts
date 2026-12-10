/**
 * Claim-level evidence: every value a page displays is a claim, and every factual claim carries
 * verbatim, pinpointed, archived proof from a primary source. See AGENTS.md for the standard.
 */
import { z } from "zod";
import { finlexPinpointHtmlSpans } from "./pinpoints-finlex.js";
import { nationalPinpointSpans } from "./pinpoints-national.js";
import { GoodsRateRuleSchema, Iso2Schema, IsoDateSchema } from "./schemas.js";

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

/** One fetched document (a page of a statute, an act on EUR-Lex). Formatted per OSCOLA. */
export const EvidenceSourceSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    jurisdiction: z.string().min(2),
    authority: z.string().min(1),
    /** OSCOLA reference without pinpoint, URL or access date. */
    oscola: z.string().min(1),
    /** Canonical URL cited to readers (ELI where one exists). */
    url: z.string().url(),
    /** URL the capture tool fetches; same document as `url`, rendered as plain HTML. */
    captureUrl: z.string().url(),
    language: z.enum([
      "en",
      "de",
      "he",
      "ro",
      "sv",
      "fi",
      // Goods-rate pages (rules/goods-rates)
      "es",
      "pt",
      "cs",
      "sk",
      "pl",
      "hu",
      "sl",
      "hr",
      "et",
      "lv",
      "lt",
      "nl",
      "fr",
      "it",
      "sv",
      "da",
      "fi",
      "el",
      "bg",
      "mt",
      "nb",
    ]),
    /**
     * How the archived bytes are read: "html" (visible text, see htmlToVisibleText), "json" (the
     * response text as served, e.g. an API export) or "pdf" (the text layer, see
     * tools/evidence/pdf-text.ts). PDFs cannot be highlighted in the HTML viewer and therefore
     * require `screenshot: true`.
     */
    format: z.enum(["html", "json", "pdf"]).default("html"),
    /**
     * How the capture tool fetches the page. "browser": the site refuses automated clients (a WAF
     * such as gov.il's), so the tool archives the DOM a real browser session rendered (Aside) and
     * renders that archive with scripts disabled. See AGENTS.md "Unreachable sources".
     */
    fetchedVia: z.enum(["http", "browser"]).default("http"),
    /**
     * Set when the document is a frame another page loads with a session token in its URL (TARIC
     * measures): the capture tool opens `captureUrl`, archives the first response whose URL starts
     * with `frameUrl`, and renders that archive. `captureUrl` is then the page a reader opens.
     */
    frameUrl: z.string().url().optional(),
    /** Version of the text in force when fetched, in words. */
    versionInForce: z.string().min(1),
    /** Text that must appear in the fetched page to prove `versionInForce`. */
    versionQuote: z.string().min(1).optional(),
    /**
     * For a page whose text carries no date, e.g. a database view rendered for a reference date:
     * text that must appear in the URL the archive was fetched from (`finalUrl`), such as
     * "SimDate=20261205". At least one of `versionQuote` and `versionInUrl` is required.
     */
    versionInUrl: z.string().min(1).optional(),
    /**
     * For a database export that names no version (the USITC HTS export serves the current
     * revision): another source, archived the same day, whose text names the version current then.
     */
    versionProvenBy: z
      .object({ sourceId: z.string().min(1), quote: z.string().min(10) })
      .optional(),
    /**
     * Corrigenda to this text. Each is cited, pinpointed and archived like claim evidence; its
     * emphasis is the corrected wording, which `oscola` must contain.
     */
    correctedBy: z.array(EvidenceRefSchema).default([]),
    /**
     * Also store a PNG screenshot of each highlighted quote. Only for a source whose archived copy
     * cannot be rendered meaningfully without its own scripts; readers otherwise see the quote
     * highlighted in the archived copy itself (/evidence/view/). When true, the PNG is required.
     */
    screenshot: z.boolean().default(false),
  })
  .superRefine((s, ctx) => {
    if (s.format === "pdf" && !s.screenshot) {
      ctx.addIssue({
        code: "custom",
        message: "pdf sources cannot render in the HTML viewer and must set screenshot: true",
      });
    }
    if (!s.versionQuote && !s.versionInUrl && !s.versionProvenBy) {
      ctx.addIssue({
        code: "custom",
        message:
          "a source needs versionQuote, versionInUrl or versionProvenBy to prove its version",
      });
    }
  });
export type EvidenceSource = z.infer<typeof EvidenceSourceSchema>;

/** Repository path of a source's archived snapshot: the gzip of the fetched bytes. */
export const snapshotPath = (source: Pick<EvidenceSource, "id" | "format">, sha256: string) =>
  `rules/evidence/snapshots/${source.id}-${sha256.slice(0, 16)}.${source.format}.gz`;

/**
 * The text quotes are matched against, for HTML and JSON archives. HTML: the visible text (see
 * htmlToVisibleText). JSON: the response text as served, whitespace-normalised. PDF text is
 * extracted by tools/evidence/pdf-text.ts (it needs pdf.js, which the API does not bundle).
 */
export function archivedText(format: "html" | "json", body: string): string {
  return format === "json" ? normalizeText(body) : htmlToVisibleText(body);
}

const ScalarSchema = z.union([
  z.number(),
  z.string(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.number(), z.string()])),
]);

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
    /**
     * Proof that something is not listed: the archived text between `from` and `to` (both
     * verbatim, `to` after `from`) contains none of `values`. Each section must also be quoted in
     * `evidence` (its `from` text), so the list it searches is cited and captured.
     */
    absences: z
      .array(
        z.object({
          sourceId: z.string().min(1),
          /** OSCOLA pinpoint of the list searched, e.g. "ch 99 subch III US note 52(j)(2)". */
          pinpoint: z.string().min(1),
          from: z.string().min(10),
          to: z.string().min(10),
          values: z.array(z.string().min(1)).min(1),
        }),
      )
      .default([]),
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
  /** Summary cards: a fixed heading (no values) over one claim's displayed text. */
  cards: z.array(
    z.object({
      title: z.string().regex(/^[^\d€$£%]+$/, "card titles must not state a value"),
      claim: z.string(),
    }),
  ),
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
  /**
   * Values in the rule data deliberately not shown. `label` names the field and is the only part
   * rendered, so it must not carry the value or a legal assertion; `reason` is for maintainers.
   */
  omitted: z
    .array(
      z.object({
        path: z.string(),
        label: z.string().regex(/^[^\d€$£%]+$/, "omitted label must not state a value"),
        reason: z.string(),
        /** Set when the rule data must hold null here; the check fails if it holds a value. */
        overlayValue: z.null().optional(),
      }),
    )
    .default([]),
});
export type CountryEvidence = z.infer<typeof CountryEvidenceSchema>;

/**
 * Claim-level evidence for one tariff jurisdiction (rules/evidence/tariffs/<JUR>.json). Claims
 * bind paths in `{ tariff, ch99 }`: the jurisdiction's tariff file and, for the US, the Chapter 99
 * overlay. Every entry listed in `covers` must have each served value bound (see
 * `requiredTariffPaths`); entries not listed stay labelled unverified wherever they are served.
 */
export const TariffEvidenceSchema = z.object({
  jurisdiction: z.enum(["EU", "GB", "US"]),
  covers: z.array(z.string().regex(/^\d{6}$/)).min(1),
  claims: z.record(z.string(), ClaimSchema),
  omitted: z
    .array(
      z.object({
        path: z.string(),
        label: z.string().regex(/^[^\d€$£%]+$/, "omitted label must not state a value"),
        reason: z.string(),
      }),
    )
    .default([]),
});
export type TariffEvidence = z.infer<typeof TariffEvidenceSchema>;

/**
 * Claim-level evidence for the calculation rules of one jurisdiction whose parameters no country
 * or tariff page states (rules/evidence/calculation/<JUR>.json). Claims bind paths in
 * `{ calculation }`, the jurisdiction's rules/calculation file; every path a rule lists in its
 * `claimPaths` must be bound (checked in test/evidence.test.ts).
 */
export const CalculationEvidenceSchema = z.object({
  jurisdiction: z.string().regex(/^[A-Z]{2}$/),
  claims: z.record(z.string(), ClaimSchema),
});
export type CalculationEvidence = z.infer<typeof CalculationEvidenceSchema>;

/** Claim-level evidence for a country page, goods-rate page, guide, or tariff jurisdiction. */
export type EvidenceDoc = { claims: Record<string, Claim> };

/**
 * Data paths an evidenced tariff entry serves, each to be bound by a claim or omitted: every
 * declarable code, the MFN rate and its start, and each preference's rate and conditions. For
 * the US, also the Chapter 99 rules (`ch99`) and the origins the overlay knows to be outside them.
 */
export function requiredTariffPaths(
  covers: readonly string[],
  tariff: {
    entries: Record<
      string,
      {
        nationalCodes?: { code: string }[];
        ftaRates: Record<string, Record<string, unknown>>;
      }
    >;
  },
  ch99?: { rules: { id: string }[] },
): string[] {
  const paths: string[] = [];
  for (const hs6 of covers) {
    const entry = tariff.entries[hs6];
    const base = `tariff.entries.${hs6}`;
    if (!entry) {
      paths.push(`${base} (entry missing)`);
      continue;
    }
    for (const { code } of entry.nationalCodes ?? []) {
      paths.push(`${base}.nationalCodes[code=${code}].code`);
    }
    paths.push(`${base}.mfnRatePct`, `${base}.effectiveFrom`);
    for (const [origin, fta] of Object.entries(entry.ftaRates)) {
      for (const field of ["ratePct", "proofRequired", "shippedFrom", "effectiveFrom"]) {
        if (fta[field] !== undefined) paths.push(`${base}.ftaRates.${origin}.${field}`);
      }
    }
  }
  if (ch99) {
    paths.push("ch99.modelledFrom", "ch99.unlistedOrigins");
    for (const rule of ch99.rules) {
      for (const field of ["ratePct", "stackMode", "origins", "hsPrefixes", "effectiveFrom"]) {
        paths.push(`ch99.rules[id=${rule.id}].${field}`);
      }
    }
  }
  return paths;
}

/**
 * A country's VAT rates for imports of particular goods (rules/goods-rates/<ISO2>.json): the rules
 * the quote engine applies per line, and the claims that prove them, shown on
 * /customs/goods-rates/<iso2>. Claims bind `rules[id=…].<field>`.
 */
export const GoodsRateEvidenceSchema = CountryEvidenceSchema.extend({
  rules: z.array(GoodsRateRuleSchema).min(1),
});
export type GoodsRateEvidence = z.infer<typeof GoodsRateEvidenceSchema>;

/**
 * Titles and headings show no values. A guide heading may name the CFR section or part it covers
 * ("21 CFR 801.410", "21 CFR part 807"); the evidence check requires a claim under that heading
 * to cite it.
 */
const HEADING_CFR = /\b21 CFR (?:part )?\d+(?:\.\d+)?/g;
const valueFreeHeading = z
  .string()
  .min(1)
  .refine(
    (t) => !/[\d€$£%]/.test(t.replace(HEADING_CFR, "")),
    "headings must not state a value (a 21 CFR citation is allowed)",
  );

/** CFR sections or parts a heading names, e.g. ["801.410"] or ["807"]. */
export function headingCfrCitations(title: string): string[] {
  return [...title.matchAll(HEADING_CFR)].map((m) => m[0].replace(/^21 CFR (?:part )?/, ""));
}

const GuideTableSchema = z.object({
  id: z.string(),
  title: valueFreeHeading,
  columns: z.array(z.string()).min(1),
  rows: z.array(z.array(z.string())),
});

/**
 * A point the cited sources leave open for the guide's reader ("Not settled by these sources").
 * It must not state law, so its form is fixed: one sentence saying what the cited sources do not
 * say ("The cited sources do not say whether …"), with no value (digit or currency), no clause
 * that asserts something else ("because", "but", …), and links to the claims (`about`) whose
 * sources it means. A sentence like "Foreign resellers never need to register." fails.
 */
export const OPEN_QUESTION_FORM =
  /^The cited (?:text does|sources do) not say (?:whether|which|who|how|what|if) [^.;:!?\d€$£%]+\.$/;
const ASSERTING_WORDS =
  /\b(?:because|since|although|though|but|however|while|whereas|therefore|thus)\b/i;
export const OpenQuestionSchema = z
  .object({
    text: z
      .string()
      .regex(OPEN_QUESTION_FORM, "an open question only says what the cited sources do not say")
      .refine((t) => !ASSERTING_WORDS.test(t), "an open question must not assert a reason or fact"),
    about: z.array(z.string()).min(1),
  })
  .strict();

/**
 * One block of a guide section, in reading order: a claim shown as a paragraph, a table of claims,
 * or an open question (OpenQuestionSchema).
 */
export const GuideBlockSchema = z.union([
  z.object({ claim: z.string() }).strict(),
  z.object({ table: GuideTableSchema }).strict(),
  z.object({ open: OpenQuestionSchema }).strict(),
]);
export type GuideBlock = z.infer<typeof GuideBlockSchema>;

/** A compliance guide with claim-level evidence: every statement it makes is a claim. */
export const GuideEvidenceSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  /** Reused in listings, so it must not state legal specifics. */
  title: valueFreeHeading,
  /** Neutral one-line description for listings and metadata; no legal statements. */
  teaser: z.string().regex(/^[^\d€$£%]+$/, "teasers must not state a value"),
  category: z.string().min(1),
  /** Who and what the guide is written for. Describes the reader, states no law. */
  scope: z.array(z.string().regex(/^[^\d€$£%]+$/, "scope notes must not state a value")),
  sections: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]+$/),
        title: valueFreeHeading,
        blocks: z.array(GuideBlockSchema).min(1),
      }),
    )
    .min(1),
  claims: z.record(z.string(), ClaimSchema),
});
export type GuideEvidence = z.infer<typeof GuideEvidenceSchema>;

/** Claim ids in the order a reader meets them on a guide page (tables row by row). */
/** The open questions of a guide, with the section they sit in. */
export function guideOpenQuestions(doc: GuideEvidence) {
  return doc.sections.flatMap((s) =>
    s.blocks.flatMap((b) => ("open" in b ? [{ section: s.id, ...b.open }] : [])),
  );
}

export function guideClaimOrder(doc: GuideEvidence): string[] {
  return doc.sections.flatMap((s) =>
    s.blocks.flatMap((b) => ("claim" in b ? [b.claim] : "table" in b ? b.table.rows.flat() : [])),
  );
}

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
  /**
   * Optional PNG screenshots, keyed by evidenceKey(). The archived snapshot and its hash are the
   * proof; a screenshot is required only for a source marked `screenshot: true`.
   *
   * Follow-up: the screenshots taken before the evidence viewer existed are no longer linked
   * from any page. Remove them, and their entries here, in a cleanup PR once the open PRs that
   * still add screenshots have merged.
   */
  images: z
    .record(
      z.string(),
      z.object({
        path: z.string(),
        sourceId: z.string(),
        capturedAt: IsoDateSchema,
        /** SHA-256 of the archived snapshot the screenshot was rendered from. */
        snapshotSha256: z.string().regex(/^[0-9a-f]{64}$/),
        /** SHA-256 of the PNG itself; the tests recompute it. */
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .default({}),
});
export type CapturesManifest = z.infer<typeof CapturesManifestSchema>;

/**
 * Classes the sources use for hidden duplicates of the visible text: screen-reader-only copies,
 * and e-Sbírka's hidden glossary link after each defined term ("zboží" twice in the markup).
 */
export const HIDDEN_CLASSES = ["sr-only", "onlyScreenreader", "esbir-element-hidden"] as const;

/**
 * An inline `display:none` hides an element from readers (the Israeli tariff book repeats each
 * item's text in a hidden tooltip). The capture tool applies the same rule to the live DOM.
 */
export const HIDDEN_STYLE = /(?:^|;)\s*display\s*:\s*none\b/i;

const NORMALIZE_SPACE_RE = /[\u00a0\u2007\u202f]/g;
const SOFT_HYPHEN_RE = /\u00ad/g;

function normalizeChars(s: string): string {
  return s.replace(NORMALIZE_SPACE_RE, " ").replace(SOFT_HYPHEN_RE, "");
}

export function normalizeText(s: string): string {
  return normalizeChars(s).replace(/\s+/g, " ").trim();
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
    const style = /\bstyle\s*=\s*["']([^"']*)["']/i.exec(attrs ?? "")?.[1] ?? "";
    stack.push({
      tag,
      hidden:
        cls.some((c) => (HIDDEN_CLASSES as readonly string[]).includes(c)) ||
        HIDDEN_STYLE.test(style),
    });
  }
  return normalizeText(out.join(""));
}

/** Stable key for one piece of evidence; names its viewer URL and any screenshot. */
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
 * Table columns whose cells state one enum or boolean value. Each cell must bind the named field
 * and display exactly `derivedDisplay` of its value (a category may add ", …" after it), so a
 * changed word ("Yes" to "No", "B2B" to "B2C", "Optional" to "Required by law") fails the build.
 */
export const ENUM_COLUMNS: Record<string, string> = {
  Category: "category",
  "Applies to imports": "appliesToImportGoods",
  "Buyer type": "appliesTo",
  Required: "required",
  "How the quote applies it": "kind",
  "Device class": "deviceClass",
  "Premarket notification (510(k))": "exempt510k",
};

/** Columns stating whether a rule applies today; see `statusProblems`. */
export const STATUS_COLUMNS = new Set(["What applies today"]);

/** The only display an enum or boolean value may have. */
export function derivedDisplay(field: string, value: unknown): string | undefined {
  switch (field) {
    case "appliesToImportGoods":
    case "required":
      if (typeof value !== "boolean") return undefined;
      return field === "required" ? (value ? "Required" : "Optional") : value ? "Yes" : "No";
    case "appliesTo":
      return value === "ALL"
        ? "All buyers"
        : value === "B2B" || value === "B2C"
          ? value
          : undefined;
    case "category":
      return value === "standard"
        ? "Standard"
        : value === "reduced"
          ? "Reduced"
          : value === "zero"
            ? "Zero"
            : undefined;
    case "kind":
      return value === "reduced"
        ? "Applies this rate to every import of these goods"
        : value === "conditional"
          ? "Charges the standard rate and warns that this rate may apply"
          : value === "standard"
            ? "Charges the standard rate"
            : undefined;
    case "deviceClass":
      return ({ "1": "Class I", "2": "Class II", "3": "Class III" } as Record<string, string>)[
        String(value)
      ];
    case "exempt510k":
      if (typeof value !== "boolean") return undefined;
      return value ? "Exempt, subject to § 886.9" : "Required";
    default:
      return undefined;
  }
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** "2026-07-01" as "1 July 2026". */
export function englishDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}

/**
 * Checks a status cell against its data: a bound `effectiveTo` on or before `today` must read
 * "Abolished from <the next day>"; one in the future or absent must not say "Abolished"; a bound
 * null (no relief) must read "Abolished …" or "None". The cell must also contain one of its
 * `mustQuote` phrases ("EUR 3" may be shown as "€3"; "75$" and "75 דולר" as "USD 75"), so a
 * reworded status that no quote states fails.
 */
export function statusProblems(
  claim: Claim,
  resolve: (path: string) => unknown,
  today: string,
): string[] {
  const problems: string[] = [];
  const shown = claim.display;
  const ends = claim.binds.filter((b) => b.path.endsWith(".effectiveTo"));
  for (const b of ends) {
    const to = resolve(b.path);
    if (typeof to === "string" && to <= today) {
      const next = new Date(`${to}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      const want = `Abolished from ${englishDate(next.toISOString().slice(0, 10))}`;
      if (!shown.startsWith(want)) problems.push(`must start "${want}" (effectiveTo ${to})`);
    } else if (/abolished/i.test(shown)) {
      problems.push(`says abolished but effectiveTo is ${String(to)}`);
    }
  }
  if (ends.length === 0 && /abolished/i.test(shown)) {
    const none = claim.binds.some((b) => b.equals === null);
    if (!none) problems.push("says abolished but binds no effectiveTo or absent value");
  }
  if (claim.binds.some((b) => b.equals === null) && !/^(Abolished|None)\b/.test(shown)) {
    problems.push('binds an absent value but does not read "Abolished …" or "None"');
  }
  const asShown = (t: string) =>
    normalizeText(t)
      .replace(/\bEUR (\d)/g, "€$1")
      .replace(/\bUSD (\d)/g, "$$$1")
      .replace(/(\d+(?:[.,]\d+)?) ?(?:\$|דולר)/g, "$$$1")
      .toLowerCase();
  const display = asShown(shown);
  if (!claim.mustQuote.flat().some((alt) => display.includes(asShown(alt)))) {
    problems.push("contains none of its mustQuote phrases");
  }
  return problems;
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

// ---------------------------------------------------------------------------
// Pinpoint sections: where in a source's visible text a pinpoint's words must be.
// ---------------------------------------------------------------------------

/** Half-open [start, end) character ranges of `text`. */
export type Span = readonly [number, number];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Spans that start at a heading matched by `startRe` and end at the next heading matched by
 * `endRe` (or `limit`). Every match of `startRe` yields a candidate: the text form of a statute
 * repeats numbers in cross-references, so a quote passes if any candidate contains it.
 */
function headingSpans(text: string, within: Span, startRe: RegExp, endRe: RegExp): Span[] {
  const [from, limit] = within;
  const slice = text.slice(from, limit);
  const spans: Span[] = [];
  for (const m of slice.matchAll(startRe)) {
    const start = (m.index ?? 0) + (m[0].length - m[0].trimStart().length);
    endRe.lastIndex = 0;
    const rest = slice.slice(start + 1);
    const next = rest.search(endRe);
    spans.push([from + start, next < 0 ? limit : from + start + 1 + next]);
  }
  return spans;
}

/**
 * "Article 23" followed by a capital or digit ("Article 23 1. Subject to", "Article 4 This
 * Regulation") is a heading unless a referring word or an opening quote precedes it. This
 * excludes cross-references ("in Article 23", "Article 23(1)", "pursuant to Article 1 of") and
 * quoted insertions ("‘Article 143a"). A stray match (a correlation table) can only end a span
 * early, which fails the check rather than passing it.
 */
const NOT_A_REFERENCE = "(?<!‘)(?<!\\b(?:in|to|of|and|or|nor|under|with|by|from|see|than) )";
const articleHeading = (n: string) =>
  new RegExp(`${NOT_A_REFERENCE}\\bArticle ${escapeRe(n)}(?= [A-Z0-9])`, "g");
const ANY_ARTICLE_HEADING = new RegExp(
  `${NOT_A_REFERENCE}(?:\\bArticle \\d+[a-z]?(?= [A-Z0-9])|\\bDone at |\\bANNEX )`,
);

/**
 * Romanian consolidated text (legislatie.just.ro): articles live in `<span class="S_ART">`,
 * paragraphs in `<span class="S_ALN">`, letters in `<span class="S_LIT">`, and editorial notes
 * reproducing other laws in `<span class="S_NTA">`. Resolving against the HTML structure ensures
 * paragraphs and letters reproduced inside an editorial `Notă` never match the enclosing article.
 */
function roSpanBlockEnd(html: string, openStart: number): number {
  const re = /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<(\/?)span\b/gi;
  re.lastIndex = openStart;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[2] === undefined) continue;
    if (m[2] === "/") {
      depth--;
      if (depth === 0) {
        const gt = html.indexOf(">", m.index);
        return gt < 0 ? -1 : gt + 1;
      }
    } else {
      depth++;
    }
  }
  return -1;
}

/**
 * Maps each visible text token of `html` to its exact `[htmlStart, htmlEnd, visStart, visEnd]`
 * coordinates in `htmlToVisibleText(html)`, using the same tokenizer and hidden-element rules.
 * Cached for the last HTML string so repeated pinpoint lookups on a large statute stay O(log N).
 */
type VisibleChunk = readonly [htmlStart: number, htmlEnd: number, visStart: number, visEnd: number];
let lastVisibleChunkCache: { html: string; chunks: VisibleChunk[] } | null = null;

function htmlVisibleChunks(html: string): VisibleChunk[] {
  if (lastVisibleChunkCache?.html === html) return lastVisibleChunkCache.chunks;
  const chunks: VisibleChunk[] = [];
  const stack: { tag: string; hidden: boolean }[] = [];
  const hiddenDepth = () => stack.some((s) => s.hidden);
  let outLen = 0;
  let inSpace = false;
  let started = false;
  const re =
    /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<\/?([a-zA-Z][\w:-]*)([^>]*)>|([^<]+)/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const [whole, , tagName, attrs, text] = m;
    if (text !== undefined) {
      if (!hiddenDepth()) {
        const decoded = normalizeChars(decodeEntities(text));
        let chunkStart = -1;
        let chunkEnd = -1;
        for (const tok of decoded.match(/\S+|\s+/g) ?? []) {
          if (/^\s+$/.test(tok)) {
            if (started) inSpace = true;
          } else {
            if (inSpace) {
              outLen += 1;
              inSpace = false;
            }
            if (chunkStart < 0) chunkStart = outLen;
            started = true;
            outLen += tok.length;
            chunkEnd = outLen;
          }
        }
        if (chunkStart >= 0 && chunkEnd > chunkStart) {
          chunks.push([m.index, m.index + whole.length, chunkStart, chunkEnd]);
        }
      }
      continue;
    }
    if (started) inSpace = true;
    if (!tagName) continue;
    const tag = tagName.toLowerCase();
    if (whole.startsWith("</")) {
      const idx = stack.map((s) => s.tag).lastIndexOf(tag);
      if (idx >= 0) stack.length = idx;
      continue;
    }
    if (VOID_TAGS.has(tag) || whole.endsWith("/>")) continue;
    const cls = /\bclass\s*=\s*["']([^"']*)["']/i.exec(attrs ?? "")?.[1]?.split(/\s+/) ?? [];
    const style = /\bstyle\s*=\s*["']([^"']*)["']/i.exec(attrs ?? "")?.[1] ?? "";
    stack.push({
      tag,
      hidden:
        cls.some((c) => (HIDDEN_CLASSES as readonly string[]).includes(c)) ||
        HIDDEN_STYLE.test(style),
    });
  }
  lastVisibleChunkCache = { html, chunks };
  return chunks;
}

/** Converts an HTML offset span (at tag boundaries) to its exact visible-text span, or null if empty. */
function htmlSpanToVisibleSpan(chunks: VisibleChunk[], [hs, he]: Span): Span | null {
  let lo = 0;
  let hi = chunks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((chunks[mid]?.[0] ?? 0) < hs) lo = mid + 1;
    else hi = mid;
  }
  let visStart = -1;
  let visEnd = -1;
  for (let i = lo; i < chunks.length; i++) {
    const c = chunks[i];
    if (!c || c[0] >= he) break;
    if (c[1] > he) continue;
    if (visStart < 0) visStart = c[2];
    visEnd = c[3];
  }
  return visStart >= 0 && visEnd > visStart ? [visStart, visEnd] : null;
}

function roStripClassSpans(html: string, [start, end]: Span, cls: string): Span[] | null {
  const out: Span[] = [];
  const re = new RegExp(
    `<span\\b[^>]*\\bclass\\s*=\\s*["'][^"']*\\b${cls}\\b[^"']*["'][^>]*>`,
    "gi",
  );
  re.lastIndex = start;
  let pos = start;
  for (let m = re.exec(html); m && m.index < end; m = re.exec(html)) {
    if (m.index < pos) continue;
    if (m.index > pos) out.push([pos, m.index]);
    const blockEnd = roSpanBlockEnd(html, m.index);
    if (blockEnd < 0 || blockEnd > end) return null;
    pos = blockEnd;
    re.lastIndex = blockEnd;
  }
  if (pos < end) out.push([pos, end]);
  return out;
}

/**
 * Splits a `legislatie.just.ro` HTML span into either its `(la ...)` amendment-note `<span class="S_PAR">`
 * spans (`wantAmendmentNotes = true`) or the operative spans outside those amendment notes (`false`).
 */
function roPartitionAmendmentNotes(
  html: string,
  [start, end]: Span,
  wantAmendmentNotes: boolean,
): Span[] | null {
  const notes: Span[] = [];
  const body: Span[] = [];
  const re = /<span\b[^>]*\bclass\s*=\s*["'][^"']*\bS_PAR\b[^"']*["'][^>]*>/gi;
  re.lastIndex = start;
  let pos = start;
  for (let m = re.exec(html); m && m.index < end; m = re.exec(html)) {
    if (m.index < pos) continue;
    const blockEnd = roSpanBlockEnd(html, m.index);
    if (blockEnd < 0 || blockEnd > end) return null;
    if (htmlToVisibleText(html.slice(m.index, blockEnd)).startsWith("(la ")) {
      if (m.index > pos) body.push([pos, m.index]);
      notes.push([m.index, blockEnd]);
      pos = blockEnd;
      re.lastIndex = blockEnd;
    }
  }
  if (pos < end) body.push([pos, end]);
  return wantAmendmentNotes ? notes : body;
}

function roFindStructuralBlocks(
  html: string,
  [start, end]: Span,
  blockClass: string,
  titleClass: string,
  wantTitle: string,
): Span[] {
  const res: Span[] = [];
  const re = new RegExp(
    `<span\\b[^>]*\\bclass\\s*=\\s*["'][^"']*\\b(?:${blockClass}|S_NTA)\\b[^"']*["'][^>]*>`,
    "gi",
  );
  const ttlRe = new RegExp(
    `<span\\b[^>]*\\bclass\\s*=\\s*["'][^"']*\\b${titleClass}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/span>`,
    "i",
  );
  re.lastIndex = start;
  for (let m = re.exec(html); m && m.index < end; m = re.exec(html)) {
    const blockEnd = roSpanBlockEnd(html, m.index);
    if (blockEnd < 0 || blockEnd > end) continue;
    if (/\bclass\s*=\s*["'][^"']*\bS_NTA\b/.test(m[0])) {
      re.lastIndex = blockEnd;
      continue;
    }
    const ttl = ttlRe.exec(html.slice(m.index, blockEnd));
    if (ttl?.[1] !== undefined && htmlToVisibleText(ttl[1]) === wantTitle) {
      res.push([m.index, blockEnd]);
    }
    re.lastIndex = blockEnd;
  }
  return res;
}

function roLegislationSpans(
  html: string | undefined,
  artNum: string,
  paraNum: string,
  letter?: string,
  amendmentNote = false,
): Span[] | null {
  if (html === undefined || !/\bclass\s*=\s*["'][^"']*\bS_ART\b/.test(html)) return null;
  const full: Span = [0, html.length];
  const arts = roFindStructuralBlocks(html, full, "S_ART", "S_ART_TTL", `Articolul ${artNum}`);
  const chunks = htmlVisibleChunks(html);
  const spans: Span[] = [];
  for (const artSpan of arts) {
    const alns = roFindStructuralBlocks(html, artSpan, "S_ALN", "S_ALN_TTL", `(${paraNum})`);
    const targets = letter
      ? alns.flatMap((aln) => roFindStructuralBlocks(html, aln, "S_LIT", "S_LIT_TTL", `${letter})`))
      : alns;
    for (const target of targets) {
      const withoutNota = roStripClassSpans(html, target, "S_NTA");
      if (!withoutNota) return null;
      const scoped: Span[] = [];
      if (amendmentNote && !letter) {
        for (const p of withoutNota) {
          const stripped = roStripClassSpans(html, p, "S_LIT");
          if (!stripped) return null;
          scoped.push(...stripped);
        }
      } else {
        scoped.push(...withoutNota);
      }
      for (const chunk of scoped) {
        const partitioned = roPartitionAmendmentNotes(html, chunk, amendmentNote);
        if (!partitioned) return null;
        for (const htmlPart of partitioned) {
          const vis = htmlSpanToVisibleSpan(chunks, htmlPart);
          if (vis) spans.push(vis);
        }
      }
    }
  }
  return spans;
}

/** Austrian "(1a)" paragraph and "3." item headings. */
const paragraphHeading = (p: string) => new RegExp(`(?:^| )\\(${escapeRe(p)}\\) `, "g");
const ANY_PARAGRAPH_HEADING = / \(\d+[a-z]?\) /;
const itemHeading = (n: string) => new RegExp(`(?:^| )${escapeRe(n)}\\. (?=\\S)`, "g");
const nextItemHeading = (n: string) => {
  const next = String(Number.parseInt(n, 10) + 1);
  return new RegExp(` ${next}\\. (?=\\S)`);
};

/**
 * eCFR renders each paragraph designation in its own element, so the visible text shows a
 * designation as "( c )" with spaces, while cross-references in running text read "(c)(1)". Only
 * the spaced form is a paragraph heading. A paragraph runs to its next sibling's designation (or
 * the end of its parent); "( i )" may be a letter or a roman numeral, so either successor ends it.
 * A wrong guess can only end a span early, which fails the check rather than passing it.
 */
function cfrSpans(text: string, section: string, path: string): Span[] {
  const start = text.indexOf(`§ ${section} `);
  if (start < 0) return [];
  // The section ends at its source note, "[ 41 FR 6896 , …]".
  const note = text.slice(start).search(/ \[ \d+ FR /);
  let spans: Span[] = [[start, note < 0 ? text.length : start + note]];
  for (const [, p] of path.matchAll(/\(([a-z0-9]+)\)/g)) {
    if (!p) return [];
    const ends = cfrSuccessors(p).map((n) => `\\( ${escapeRe(n)} \\) `);
    const endRe = new RegExp(` (?:${ends.join("|")})`);
    spans = spans.flatMap((sp) =>
      headingSpans(text, sp, new RegExp(`(?:^| )\\( ${escapeRe(p)} \\) `, "g"), endRe),
    );
  }
  return spans;
}

const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii"];

/** Designations that can follow `p` at the same level. */
function cfrSuccessors(p: string): string[] {
  if (/^\d+$/.test(p)) return [String(Number(p) + 1)];
  const next: string[] = [];
  const r = ROMAN.indexOf(p);
  if (r >= 0 && r + 1 < ROMAN.length) next.push(ROMAN[r + 1] as string);
  if (/^[a-z]$/.test(p) && p !== "z") next.push(String.fromCharCode(p.charCodeAt(0) + 1));
  return next;
}

/** A Federal Register page in GPO's text edition: "[[Page N]]" up to "[[Page N+1]]". */
function federalRegisterPageSpans(text: string, page: number): Span[] | null {
  const first = /\[Pages? (\d+)(?:-\d+)?\]/.exec(text);
  if (!first?.[1]) return null;
  const marker = (n: number) => text.indexOf(`[[Page ${n}]]`);
  const start = page === Number(first[1]) ? first.index : marker(page);
  if (start < 0) return [];
  const end = marker(page + 1);
  return [[start, end < 0 ? text.length : end]];
}

/**
 * The part of a web page under `heading`: from each place the heading's text appears, in page
 * order, to the place the next heading appears. `headings` are the page's h1–h6 texts in order.
 */
function headingSectionSpans(text: string, headings: readonly string[], heading: string): Span[] {
  // Locate from the end: pages often repeat their headings earlier as a table of contents, and
  // the real heading is the last occurrence that still comes before the next heading.
  const located: { text: string; at: number }[] = [];
  let cursor = text.length;
  for (const h of [...headings].reverse()) {
    const at = text.lastIndexOf(h, cursor - h.length);
    if (at < 0) continue;
    located.unshift({ text: h, at });
    cursor = at;
  }
  const want = normalizeText(heading);
  return located.flatMap((h, i) =>
    h.text === want ? [[h.at, located[i + 1]?.at ?? text.length] as Span] : [],
  );
}

/**
 * The page outline `section ‘…’` uses, in document order: the visible text of each h1–h6
 * element and of each paragraph that holds nothing but bold text (`<p><strong>Labeling</strong></p>`,
 * the way fda.gov marks the sections of many pages).
 */
export function htmlHeadings(html: string): string[] {
  const re =
    /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>|<p\b[^>]*>\s*(?:<a\b[^>]*>\s*<\/a>\s*)?<(strong|b)\b[^>]*>((?:(?!<\/?(?:p|strong|b)\b)[\s\S])*)<\/\2\s*>\s*<\/p\s*>/gi;
  return [...html.matchAll(re)]
    .map((m) => htmlToVisibleText(m[1] ?? m[3] ?? ""))
    .filter((t) => t.length > 0);
}

/**
 * Resolves an OSCOLA pinpoint to the spans of `text` its quote must fall in. Supported forms:
 *
 * - EU acts: `art N…` and `art N(P)…` (the first `art` in the pinpoint, so
 *   `art 1(1)(a), inserting … art 1(24)` resolves to point (1) of the amending Article 1;
 *   P is a numbered paragraph "P." or, in amending and definition articles, a point "(P)"),
 *   `recital N`.
 * - Austrian statutes (RIS): `s N(P)`, `s N(P) no K`, `annex N item K`, and `annex N items K–L`
 *   (the whole annex body, since such a quote includes the annex heading).
 * - Austrian Federal Law Gazette (BGBl): `Z K` (amendment item K).
 * - Romanian statutes (legislatie.just.ro), cited in the Romanian form without full stops:
 *   `art N alin (P)` and `art N alin (P) lit L)`, where N, P and L may carry an index
 *   (`art 315^3 alin (4)`, `art 293 alin (1) lit d^1)`). Needs the page's HTML: resolved strictly
 *   within the `S_ART` → `S_ALN` → `S_LIT` structure, with editorial `Notă` (`S_NTA`) blocks
 *   excluded so reproduced statutes inside notes never match. Text after the pinpoint
 *   (", amendment note") is ignored; in-paragraph amendment notes (`S_PAR`) lie inside its span.
 * - `… document metadata`: the RIS header above the statute text (validity dates).
 * - `corrigendum, …`: the corrections of an EUR-Lex corrigendum ("On page N, …" up to its ELI).
 * - Finnish statutes (Finlex), cited in the Finnish form without full stops: `84 §`, `85 a §`,
 *   `85 § 1 mom`, `85 § 1 mom 6 kohta`, `…, amendment note` and `entry into force, 5.7.2024/462`.
 *   Needs the page's HTML; former and not-yet-in-force wordings are left out (pinpoints-finlex.ts).
 * - National statutes and guidance (ES, PT, GB, IE, CA, …): the forms in pinpoints-national.ts,
 *   chosen by the source's jurisdiction.
 * - US Code of Federal Regulations (eCFR renderer): `s 801.410`, `s 801.410(c)(1)`, to any depth.
 * - US Federal Register (GPO text): a page number, `48138`, from "[[Page 48138]]" to the next page.
 * - Web pages: `section ‘Heading’`, from that heading to the next heading of the page (needs the
 *   page's HTML, to extract its outline with `htmlHeadings`).
 * - Israeli tariff book: `First Addition, item AA.BB (discount code AABBNNNNNN)` or
 *   `First Addition, item AA.BB, discount code AABBNNNNNN`: the text of the item with that code,
 *   whose first four digits must be the item number. With `, customs rate` appended: the customs
 *   rates table, which the page shows only for its own item, so the code must be that item's.
 * - gov.il guides: `ch N`: the chapter the page shows. Needs the page's HTML: entry N of the
 *   chapter menu must be the current page, and the chapter text must start with its heading.
 * - gov.il pages with an in-page table of contents: `section "<heading>" (<gloss>)`: from that
 *   heading to the next one. Needs the HTML (the contents' links and their anchors).
 * - gov.il VAT history: `list of rate changes`: from the first dated rate change to the last.
 *
 * Returns null for a pinpoint it cannot resolve; the evidence check fails on null, so every
 * pinpoint is either located or rejected. Limits: sub-paragraph letters (`(a)`, `lit b`) are
 * not resolved further than their paragraph or item, and numbered items match on their number,
 * so a quote is only proven to lie between item K and item K+1 (or the end of the enclosing
 * paragraph). *
 * What the build checks of a displayed claim, and what it cannot: numbers, amounts and dates
 * must appear in a quote; enum and boolean cells must equal `derivedDisplay` of their data;
 * status cells must follow `effectiveTo` and contain a `mustQuote` phrase; each "per <unit>"
 * must appear in a quote; every `mustQuote` phrase must appear in a quote that lies in its
 * pinpoint. Free prose beyond that (a scope summary, a rule name, an exception) is not matched
 * word by word: a reviewer must read it against its quotes and translations. A changed word
 * that keeps every number, unit and `mustQuote` phrase can still pass.
 */
export function pinpointSpans(
  text: string,
  pinpoint: string,
  html?: string,
  jurisdiction?: string,
): Span[] | null {
  const tariffSpans = tariffPinpointSpans(text, pinpoint);
  if (tariffSpans !== undefined) return tariffSpans;
  const finlex = finlexPinpointHtmlSpans(html, pinpoint);
  if (finlex !== undefined) {
    if (finlex === null || html === undefined) return null;
    const chunks = htmlVisibleChunks(html);
    return finlex.map((s) => htmlSpanToVisibleSpan(chunks, s)).filter((s): s is Span => s !== null);
  }
  // A web page heading works the same on every jurisdiction's pages (GOV.UK guidance included).
  const heading = /^section [‘']([^’']+)[’']$/.exec(pinpoint);
  if (heading?.[1]) return html ? headingSectionSpans(text, htmlHeadings(html), heading[1]) : null;
  // National statutes on goods-rate pages have their own forms (pinpoints-national.ts).
  const national = jurisdiction
    ? nationalPinpointSpans(text, pinpoint, jurisdiction, html)
    : undefined;
  if (national !== undefined) return national;
  const cfr = /^s (\d+\.\d+[a-z]?)((?:\([a-z0-9]+\))*)/.exec(pinpoint);
  if (cfr?.[1]) return cfrSpans(text, cfr[1], cfr[2] ?? "");
  const frPage = /^(\d{3,6})$/.exec(pinpoint);
  if (frPage?.[1]) return federalRegisterPageSpans(text, Number(frPage[1]));
  if (/^corrigendum\b/.test(pinpoint)) {
    const start = text.search(/ On page \d+, /);
    const end = text.search(/ ELI: /);
    return start < 0 || end < start ? null : [[start, end]];
  }
  if (/document metadata/.test(pinpoint)) {
    const end = text.search(/ Text /);
    return end < 0 ? null : [[0, end]];
  }
  const recital = /^recital (\d+)$/.exec(pinpoint);
  if (recital?.[1]) {
    const enacting = text.search(/HAS ADOPTED THIS (?:REGULATION|DIRECTIVE|DECISION)/);
    const n = recital[1];
    return headingSpans(
      text,
      [0, enacting < 0 ? text.length : enacting],
      new RegExp(` \\(${n}\\) `, "g"),
      new RegExp(` \\(${Number(n) + 1}\\) `),
    );
  }
  if (/^art\b.*\balin\b/.test(pinpoint)) {
    const ro =
      /^art (\d+(?:\^\d+)?) alin \((\d+(?:\^\d+)?)\)(?: lit ([a-z](?:\^\d+)?)\))?(, amendment note)?$/.exec(
        pinpoint,
      );
    return ro?.[1] && ro[2] ? roLegislationSpans(html, ro[1], ro[2], ro[3], Boolean(ro[4])) : null;
  }
  const art = /\bart (\d+[a-z]?)(?:\((\d+)\))?/.exec(pinpoint);
  if (art?.[1]) {
    const enacting = text.search(/HAS ADOPTED THIS (?:REGULATION|DIRECTIVE|DECISION)/);
    const articles = headingSpans(
      text,
      [Math.max(0, enacting), text.length],
      articleHeading(art[1]),
      ANY_ARTICLE_HEADING,
    );
    const para = art[2];
    if (!para) return articles;
    // "art 2(2)": paragraph "2. …" up to "3. …"; in amending and definition articles, point
    // "(2) …" up to "(3) …".
    const next = Number(para) + 1;
    return articles.flatMap((a) => [
      ...headingSpans(text, a, itemHeading(para), new RegExp(` ${next}\\. (?=\\S)`)),
      ...headingSpans(
        text,
        a,
        new RegExp(`(?:^| )\\(${para}\\) (?=[A-Z‘])`, "g"),
        new RegExp(` \\(${next}\\) (?=[A-Z‘])`),
      ),
    ]);
  }
  const gazette = /^Z (\d+)\b/.exec(pinpoint);
  if (gazette?.[1]) {
    const start = text.search(/wird wie folgt geändert:/);
    if (start < 0) return null;
    return headingSpans(
      text,
      [start, text.length],
      itemHeading(gazette[1]),
      nextItemHeading(gazette[1]),
    );
  }
  const body = (): Span => {
    const start = text.search(/ Text /);
    const end = text.search(/ (?:Schlagworte|Im RIS seit|Anmerkung) /);
    return [Math.max(0, start), end < 0 ? text.length : end];
  };
  const annexRange = /^annex \d+ items (\d+)[–-](\d+)$/.exec(pinpoint);
  if (annexRange?.[1] && annexRange[2]) {
    // A run of items is quoted with the annex's heading line, so the span is the annex body.
    return [body()];
  }
  const annexItem = /^annex \d+ item (\d+)/.exec(pinpoint);
  if (annexItem?.[1]) {
    return headingSpans(text, body(), itemHeading(annexItem[1]), nextItemHeading(annexItem[1]));
  }
  const tariff =
    /^First Addition, item (\d\d)\.(\d\d)(?: \(discount code (\d{10})\)|, discount code (\d{10}))(, customs rate)?$/.exec(
      pinpoint,
    );
  if (tariff)
    return tariffItemSpans(
      text,
      `${tariff[1]}${tariff[2]}`,
      tariff[3] ?? tariff[4] ?? "",
      Boolean(tariff[5]),
    );
  const chapter = /^ch (\d+)$/.exec(pinpoint);
  if (chapter?.[1])
    return html === undefined ? null : guideChapterSpans(text, html, Number(chapter[1]));
  const tocSection = /^section "([^"]+)"(?: \([^()]+\))?$/.exec(pinpoint);
  if (tocSection?.[1]) {
    return html === undefined ? null : tocSectionSpans(text, html, normalizeText(tocSection[1]));
  }
  if (pinpoint === "list of rate changes") {
    const page = govIlBody(text);
    if (!page) return null;
    const changes = [
      ...text
        .slice(page[0], page[1])
        .matchAll(/\d{1,2}\.\d{1,2}\.\d{2} (?:עלה|ירד) המע"מ ל-? ?\d+(?:\.\d+)?%/g),
    ];
    const first = changes[0];
    const last = changes[changes.length - 1];
    if (!first || !last) return null;
    return [[page[0] + first.index, page[0] + last.index + last[0].length]];
  }
  const roHgPoint = /^art I pct (\d+) \(p (\d+)\)$/.exec(pinpoint);
  if (roHgPoint?.[1] && roHgPoint[2]) {
    const artIMatch = /(?:^| )Art\.\s*I(?=\s|-)/.exec(text);
    if (!artIMatch) return null;
    const artIStart = artIMatch.index;
    const artIIRel = text.slice(artIStart).search(/ Art\.\s*II\b/);
    if (artIIRel < 0) return null;
    const artIEnd = artIStart + artIIRel;
    const artISlice = text.slice(artIStart, artIEnd);
    const n = Number(roHgPoint[1]);
    const itemHeadingRe = new RegExp(`(?:^| )${n}\\. (?:La |După |Punctul |Anexa )`);
    const itemMatch = itemHeadingRe.exec(artISlice);
    if (!itemMatch) return null;
    const itemStart = artIStart + itemMatch.index;
    const rest = artISlice.slice(itemMatch.index + itemMatch[0].length);
    const nextRel = rest.search(new RegExp(` ${n + 1}\\. (?:La |După |Punctul |Anexa )`));
    const itemEnd = nextRel < 0 ? artIEnd : itemStart + itemMatch[0].length + nextRel;

    const marker = `[[PAGE ${roHgPoint[2]}]]`;
    const pageStart = text.indexOf(marker);
    if (pageStart < 0) return null;
    const afterMarker = pageStart + marker.length;
    const nextPage = text.indexOf("[[PAGE ", afterMarker);
    const pageEnd = nextPage < 0 ? text.length : nextPage;

    const start = Math.max(itemStart, afterMarker);
    const end = Math.min(itemEnd, pageEnd);
    return start < end ? [[start, end]] : null;
  }
  const pdfSections = /^ss (\d+)[–-](\d+) \(p (\d+)\)$/.exec(pinpoint);
  if (pdfSections?.[1] && pdfSections[2] && pdfSections[3]) {
    const marker = `[[PAGE ${pdfSections[3]}]]`;
    const pageStart = text.indexOf(marker);
    if (pageStart < 0) return null;
    const afterMarker = pageStart + marker.length;
    const nextPage = text.indexOf("[[PAGE ", afterMarker);
    const pageEnd = nextPage < 0 ? text.length : nextPage;
    const pageSlice = text.slice(afterMarker, pageEnd);
    const startRe = new RegExp(`(?:^| )${pdfSections[1]} \\. `);
    const startMatch = startRe.exec(pageSlice);
    if (!startMatch) return null;
    const start = afterMarker + startMatch.index;
    const nextSec = Number(pdfSections[2]) + 1;
    const rest = pageSlice.slice(startMatch.index + startMatch[0].length);
    const endRel = rest.search(new RegExp(` (?:${nextSec} \\. |י"ח באדר|שר האוצר)`));
    return [[start, endRel < 0 ? pageEnd : start + startMatch[0].length + endRel]];
  }
  const ilLawSection = /^s (\d+)\(([a-z])\)(?:[–-]\(([a-z])\))? \(p (\d+)\)$/.exec(pinpoint);
  if (ilLawSection?.[1] && ilLawSection[2] && ilLawSection[4]) {
    const hebrewSub = ["א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט"];
    const startIdx = ilLawSection[2].charCodeAt(0) - 97;
    const endIdx = (ilLawSection[3] ?? ilLawSection[2]).charCodeAt(0) - 97;
    const sub = hebrewSub[startIdx];
    const nextSub = hebrewSub[endIdx + 1];
    if (!sub || endIdx < startIdx) return null;
    const marker = `[[PAGE ${ilLawSection[4]}]]`;
    const pageStart = text.indexOf(marker);
    if (pageStart < 0) return null;
    const afterMarker = pageStart + marker.length;
    const nextPage = text.indexOf("[[PAGE ", afterMarker);
    const pageEnd = nextPage < 0 ? text.length : nextPage;
    const pageSlice = text.slice(afterMarker, pageEnd);
    const startRe = new RegExp(`(?:^| )${ilLawSection[1]} \\. \\( ${sub} \\) `);
    const m = startRe.exec(pageSlice);
    if (!m) return null;
    const start = afterMarker + m.index;
    const rest = pageSlice.slice(m.index + m[0].length);
    const nextNum = Number(ilLawSection[1]) + 1;
    const stopParts = [
      ...(nextSub ? [`\\( ${nextSub} \\) `] : []),
      `${ilLawSection[1]} א \\. `,
      `${nextNum} \\. `,
    ];
    const endRel = rest.search(new RegExp(` (?:${stopParts.join("|")})`));
    return [[start, endRel < 0 ? pageEnd : start + m[0].length + endRel]];
  }
  const section = /^s \d+[a-z]?\((\d+[a-z]?)\)(?: no (\d+))?/.exec(pinpoint);
  if (section?.[1]) {
    const paragraphs = headingSpans(
      text,
      body(),
      paragraphHeading(section[1]),
      ANY_PARAGRAPH_HEADING,
    );
    const item = section[2];
    if (!item) return paragraphs;
    return paragraphs.flatMap((p) =>
      headingSpans(text, p, itemHeading(item), nextItemHeading(item)),
    );
  }
  return null;
}

/** The JSON value starting at `start` (an object or array), up to its matching bracket. */
function jsonValueSpan(text: string, start: number): Span | null {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return [start, i + 1];
    }
  }
  return null;
}

const ROMANS = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];

/** The label after `label`: a letter (k) → (l), or a roman numeral (ii) → (iii). */
function nextSubdivision(label: string, roman: boolean): string {
  if (roman) return ROMANS[ROMANS.indexOf(label) + 1] ?? "xiii";
  return String.fromCharCode(label.charCodeAt(0) + 1);
}

/**
 * Spans of ` (label) ` inside `within`, each up to the next sibling label or the end. A lettered
 * subdivision of an HTSUS note starts a sentence ("(k) As provided"), so a capital must follow;
 * this skips references such as "subdivisions (b) through (k)".
 */
function subdivisionSpans(text: string, within: Span, label: string, roman: boolean): Span[] {
  const after = roman ? "" : "(?=[A-Z]|\\[\\[PAGE \\d+\\]\\])";
  return headingSpans(
    text,
    within,
    new RegExp(` \\(${escapeRe(label)}\\) ${after}`, "g"),
    new RegExp(` \\(${escapeRe(nextSubdivision(label, roman))}\\) ${after}`),
  );
}

/** The JSON objects of `text` that start with `prefix` (e.g. `{"id":"20057869"`). */
function jsonObjectsStartingWith(text: string, prefix: string): Span[] {
  const spans: Span[] = [];
  for (let at = text.indexOf(prefix); at >= 0; at = text.indexOf(prefix, at + 1)) {
    const span = jsonValueSpan(text, at);
    if (span) spans.push(span);
  }
  return spans;
}

/** The JSON object containing the member `member` (e.g. `"htsno" : "9004.10.00.00"`). */
function jsonObjectsContaining(text: string, member: string): Span[] {
  const spans: Span[] = [];
  for (let at = text.indexOf(member); at >= 0; at = text.indexOf(member, at + 1)) {
    // The nearest enclosing object: walk back past nested objects that close before `at`.
    for (
      let start = text.lastIndexOf("{", at);
      start >= 0;
      start = text.lastIndexOf("{", start - 1)
    ) {
      const span = jsonValueSpan(text, start);
      if (span && span[1] > at) {
        spans.push(span);
        break;
      }
    }
  }
  return spans;
}

/**
 * Pinpoints of tariff sources. Returns undefined when the pinpoint is not a tariff form.
 *
 * - TARIC measures (one goods code and reference date per page, both in the archived URL):
 *   `goods code NNNNNNNNNN` and `measure M, conditions`: the whole page. The tests check that the
 *   source's URL names the goods code.
 * - UK Trade Tariff API (JSON, UK or XI): `commodity NNNNNNNNNN` (the whole response, which is
 *   about that commodity) and `commodity NNNNNNNNNN, measure M`: the JSON objects whose id is M
 *   or starts with "M-" (the measure and its duty expression).
 * - USITC HTS export (JSON): `heading 9903.05.74`, `subheading 9004.10.00` or `statistical
 *   reporting number 9004.90.00.90`: the object whose "htsno" is that number.
 * - USITC release list (JSON): `release NAME`: that release's object.
 * - HTSUS (PDF text layer): `ch 99 subch III US note 52(k)`, `… US note 20(s)(i)`: that
 *   subdivision of the note, up to the next subdivision of the same level.
 * - Federal Register full text: `DATES` (the DATES caption up to the next caption).
 * - A protocol published as PDF: `Protocol art N(P)`: paragraph P of the body article N.
 */
function tariffPinpointSpans(text: string, pinpoint: string): Span[] | null | undefined {
  if (/^goods code \d{10}$|^measure \d+, conditions$/.test(pinpoint)) {
    return [[0, text.length]];
  }
  const uk = /^commodity \d{10}(?:, measure (-?\d+))?$/.exec(pinpoint);
  if (uk) {
    const id = uk[1];
    if (!id) return [[0, text.length]];
    return [
      ...jsonObjectsStartingWith(text, `{"id":"${id}",`),
      ...jsonObjectsStartingWith(text, `{"id":"${id}-`),
    ];
  }
  const hts = /^(?:heading|subheading|statistical reporting number) (\d{4}(?:\.\d{2}){1,3})$/.exec(
    pinpoint,
  );
  if (hts?.[1]) return jsonObjectsContaining(text, `"htsno" : "${hts[1]}"`);
  const release = /^release (\w+)$/.exec(pinpoint);
  if (release?.[1]) return jsonObjectsContaining(text, `"name" : "${release[1]}"`);
  const note = /^ch (\d+) subch [IVX]+ US note (\d+)\(([a-z])\)(?:\(([ivx]+)\))?$/.exec(pinpoint);
  if (note?.[2] && note[3]) {
    const n = Number(note[2]);
    const notes = headingSpans(
      text,
      [0, text.length],
      new RegExp(` ${n}\\. \\(a\\) `, "g"),
      new RegExp(` ${n + 1}\\. \\(a\\) |Rates of Duty Unit of Quantity Article Description`),
    );
    const subs = notes.flatMap((s) => subdivisionSpans(text, s, note[3] ?? "", false));
    const inner = note[4];
    return inner ? subs.flatMap((s) => subdivisionSpans(text, s, inner, true)) : subs;
  }
  // Body articles of a protocol in a PDF text layer, set in small capitals ("A RTICLE 17").
  const protocolArt = /^Protocol art (\d+)\((\d+)\)$/.exec(pinpoint);
  if (protocolArt?.[1] && protocolArt[2]) {
    const [n, para] = [Number(protocolArt[1]), Number(protocolArt[2])];
    const articles = headingSpans(
      text,
      [0, text.length],
      new RegExp(`A ?RTICLE ${n} (?=[A-Z])`, "g"),
      new RegExp(`A ?RTICLE ${n + 1} (?=[A-Z])`),
    );
    return articles.flatMap((a) =>
      headingSpans(text, a, new RegExp(` ${para}\\. `, "g"), new RegExp(` ${para + 1}\\. `)),
    );
  }
  if (pinpoint === "DATES") {
    return headingSpans(text, [0, text.length], / DATES: /g, / [A-Z][A-Z ]{6,}[A-Z]: /);
  }
  return undefined;
}

/** gov.il pages: the body, between the share row ("שתפו:") and the related links or footer. */
function govIlBody(text: string): Span | null {
  const marker = " שתפו: ";
  const at = text.indexOf(marker);
  if (at < 0) return null;
  const start = at + marker.length;
  const end = text.slice(start).search(/ (?:עוד באותו נושא|מידע שימושי) /);
  return end < 0 ? null : [start, start + end];
}

/**
 * A gov.il guide chapter: the guide's chapter menu (nav "Guide chapters") lists the chapters in
 * order, and marks the one the page shows with aria-current="page". Chapter N is resolved only
 * if menu entry N is the current one; its span runs from its heading, after the menu, to the end
 * of the body, so a menu entry never counts as chapter text.
 */
function guideChapterSpans(text: string, html: string, n: number): Span[] | null {
  const nav = /<nav\b[^>]*aria-label="[^"]*Guide chapters"[^>]*>([\s\S]*?)<\/nav>/.exec(html);
  if (!nav?.[1]) return null;
  const entries = [
    ...nav[1].matchAll(/<li\b[^>]*aria-posinset="(\d+)"[^>]*>([\s\S]*?)<\/li>/g),
  ].map((m) => ({
    pos: Number(m[1]),
    heading: htmlToVisibleText(m[2] ?? ""),
    current: /\baria-current="page"/.test(m[2] ?? ""),
  }));
  const current = entries.filter((e) => e.current);
  if (current.length !== 1 || current[0]?.pos !== n || !current[0].heading) return null;
  const page = govIlBody(text);
  if (!page) return null;
  const menu = entries.map((e) => e.heading).join(" ");
  const chapterStart = page[0] + menu.length + 1;
  if (!text.startsWith(`${menu} ${current[0].heading} `, page[0])) return null;
  return [[chapterStart, page[1]]];
}

/**
 * A section of a gov.il page that opens with a table of contents: links to in-page anchors
 * (`<a href="#x">`) whose targets are `<a id="x">` headings. The contents must be the first text
 * of the body; the section runs from its heading, after the contents, to the next heading.
 */
function tocSectionSpans(text: string, html: string, heading: string): Span[] | null {
  const anchorText = (id: string) => {
    for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
      if (/\bid="([^"]*)"/.exec(m[1] ?? "")?.[1] === id) return htmlToVisibleText(m[2] ?? "");
    }
    return null;
  };
  const toc = [...html.matchAll(/<a\b[^>]*\bhref="#([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].flatMap(
    (m) => {
      const target = anchorText(decodeEntities(m[1] ?? ""));
      return target ? [{ link: htmlToVisibleText(m[2] ?? ""), heading: target }] : [];
    },
  );
  const page = govIlBody(text);
  if (!page || toc.length === 0) return null;
  const contents = toc.map((t) => t.link).join(" ");
  if (!text.startsWith(`${contents} `, page[0])) return null;
  const starts: number[] = [];
  let from = page[0] + contents.length;
  for (const t of toc) {
    const at = text.indexOf(` ${t.heading} `, from);
    if (at < 0 || at >= page[1]) return null;
    starts.push(at + 1);
    from = at + 1 + t.heading.length;
  }
  const i = toc.findIndex((t) => t.heading === heading);
  const start = starts[i];
  if (start === undefined) return null;
  return [[start, starts[i + 1] ?? page[1]]];
}

/**
 * Israeli tariff book (Shaar Olami) item page: each item is "-<10-digit code>[/check digit]"
 * followed by its text; the page's own item is the last one before its rates tables (customs,
 * then purchase tax). An item's text runs to the next code or to the rates.
 */
function tariffItemSpans(
  text: string,
  item: string,
  code: string,
  customsRate: boolean,
): Span[] | null {
  if (!code.startsWith(item)) return null;
  const rates = text.indexOf(" שיעורי מס מכס ");
  if (rates < 0) return null;
  const codes = [...text.slice(0, rates).matchAll(/ -(\d{10})(?:\/\d)?(?= )/g)];
  const at = codes.findIndex((m) => m[1] === code);
  const own = codes[codes.length - 1];
  if (at < 0 || !own) return null;
  if (customsRate) {
    if (own[1] !== code) return null;
    const purchaseTax = text.indexOf(" מס קניה ", rates);
    return purchaseTax < 0 ? null : [[rates, purchaseTax]];
  }
  const start = codes[at]?.index ?? 0;
  return [[start, codes[at + 1]?.index ?? rates]];
}

/** True if `quote` (normalised) lies wholly inside one of the pinpoint's spans. */
export function quoteInPinpoint(
  text: string,
  pinpoint: string,
  quote: string,
  html?: string,
  jurisdiction?: string,
): boolean | null {
  const spans = pinpointSpans(text, pinpoint, html, jurisdiction);
  if (spans === null) return null;
  const q = normalizeText(quote);
  return spans.some(([s, e]) => text.slice(s, e).includes(q));
}

/**
 * Every evidence ref a page shows: each claim's evidence, then the corrigenda of the sources those
 * claims cite. The capture tool, the tests and the pages all use this list.
 */
export function claimRefs(
  claims: Record<string, Claim>,
  sources: Record<string, EvidenceSource | undefined>,
): EvidenceRef[] {
  const refs = Object.values(claims).flatMap((c) => c.evidence);
  const cited = [...new Set(refs.map((r) => r.sourceId))];
  return [...refs, ...cited.flatMap((id) => sources[id]?.correctedBy ?? [])];
}

export function countryRefs(
  doc: EvidenceDoc,
  sources: Record<string, EvidenceSource | undefined>,
): EvidenceRef[] {
  return claimRefs(doc.claims, sources);
}

// ---------------------------------------------------------------------------
// Where the site serves evidence. The pages, the API, the build and the tests use these paths.
// ---------------------------------------------------------------------------

/**
 * URL path of an archived snapshot, named by the SHA-256 of the fetched bytes (the file is
 * their gzip). A path never changes meaning: a new fetch of a source gets a new path.
 */
export function archivePath(sha256: string, format: EvidenceSource["format"] = "html"): string {
  return `/evidence/archive/${sha256}.${format}.gz`;
}

/** URL path of the JSON the viewer reads for one source: its citation, snapshot and quotes. */
export function sourceIndexPath(sourceId: string): string {
  return `/evidence/sources/${sourceId}.json`;
}

/** URL path of the page showing one quote highlighted in its source's archived copy. */
export function viewerPath(ref: EvidenceRef): string {
  return `/evidence/view/?ref=${evidenceKey(ref)}`;
}

/**
 * The live page with a text fragment (`#:~:text=`) on the start of the quote, so a reader can
 * compare today's version. Browsers without text fragments open the page at the top.
 */
export function liveQuoteUrl(url: string, quote: string): string {
  const words = normalizeText(quote).split(" ");
  let start = "";
  for (const w of words) {
    const next = start ? `${start} ${w}` : w;
    if (start && next.length > 60) break;
    start = next;
  }
  // `-`, `&` and `,` have a meaning in a text directive.
  const encoded = encodeURIComponent(start).replace(/-/g, "%2D");
  return `${url}${url.includes("#") ? "" : "#"}:~:text=${encoded}`;
}

/** One source as the site serves it: its archived snapshot and the quotes pages cite from it. */
export interface ServedSource {
  source: EvidenceSource;
  snapshot: CapturesManifest["snapshots"][string];
  /** Every quote some page shows from this source, keyed by evidenceKey(). */
  refs: Record<string, EvidenceRef>;
  /** Site path of the screenshot kept for a quote, by evidenceKey() (PDF sources always). */
  screenshots: Record<string, string>;
}

/**
 * Every source the evidenced pages (country pages, goods-rate pages, tariff pages, and guides)
 * cite, with its snapshot. The site serves exactly these archives and source indexes. A ref whose
 * source or snapshot is missing is left out here; the evidence check and the page build fail on it.
 */
export function servedEvidence(
  docs: readonly EvidenceDoc[],
  sources: Record<string, EvidenceSource | undefined>,
  captures: CapturesManifest,
): Record<string, ServedSource> {
  const served: Record<string, ServedSource> = {};
  for (const doc of docs) {
    for (const ref of claimRefs(doc.claims, sources)) {
      const source = sources[ref.sourceId];
      const snapshot = captures.snapshots[ref.sourceId];
      if (!source || !snapshot) continue;
      const entry = served[ref.sourceId] ?? { source, snapshot, refs: {}, screenshots: {} };
      const key = evidenceKey(ref);
      entry.refs[key] = ref;
      const image = captures.images[key];
      if (image) entry.screenshots[key] = image.path.replace(/^apps\/web\/public/, "");
      served[ref.sourceId] = entry;
    }
  }
  return Object.fromEntries(Object.entries(served).sort(([a], [b]) => a.localeCompare(b)));
}

/** The JSON at sourceIndexPath(): everything the viewer shows besides the archived copy. */
export function sourceIndex({ source, snapshot, refs, screenshots }: ServedSource) {
  return {
    sourceId: source.id,
    oscola: source.oscola,
    authority: source.authority,
    url: source.url,
    language: source.language,
    format: source.format,
    versionInForce: source.versionInForce,
    snapshot: {
      sha256: snapshot.sha256,
      fetchedAt: snapshot.fetchedAt,
      finalUrl: snapshot.finalUrl,
      href: archivePath(snapshot.sha256, source.format),
    },
    hidden: [...HIDDEN_CLASSES],
    /** HIDDEN_STYLE: inline styles that hide an element, as markQuote()'s `hiddenStyle`. */
    hiddenStyle: HIDDEN_STYLE.source,
    // Sorted by key: several countries can cite one source, and the index must not depend on the
    // order in which their pages are read.
    refs: Object.fromEntries(
      Object.entries(refs)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, ref]) => [
          key,
          {
            pinpoint: ref.pinpoint,
            quote: ref.quote,
            emphasis: ref.emphasis,
            translation: ref.translation ?? null,
            liveUrl: source.format === "pdf" ? source.url : liveQuoteUrl(source.url, ref.quote),
            screenshot: screenshots[key] ?? null,
          },
        ]),
    ),
  };
}
export type SourceIndex = ReturnType<typeof sourceIndex>;
