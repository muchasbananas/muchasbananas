/**
 * Gates for recurring review findings that no other check catches. Each one maps to a row in
 * docs/review-findings.md. Never weaken or skip these to make a build pass: fix the data instead.
 *
 * The checks read every evidenced claim by shape (an object with a `label` or `display` and an
 * `evidence[]` of quotes), so they cover country pages and any later page type without changes.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");

interface Quote {
  quote: string;
  translation?: string;
}
interface ShownClaim {
  where: string;
  shown: string[];
  evidence: Quote[];
}

/** Every object shaped like an evidenced claim, wherever it sits in a page's JSON. */
function shownClaims(json: unknown, where: string): ShownClaim[] {
  const found: ShownClaim[] = [];
  const walk = (node: unknown, path: string) => {
    if (Array.isArray(node)) {
      for (const [i, v] of node.entries()) walk(v, `${path}[${i}]`);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    const shown = [o.label, o.display].filter((s): s is string => typeof s === "string");
    if (shown.length > 0 && Array.isArray(o.evidence) && o.evidence.length > 0) {
      found.push({ where: path, shown, evidence: o.evidence as Quote[] });
    }
    for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
  };
  walk(json, where);
  return found;
}

const PAGE_DIRS = ["rules/evidence/claims", "rules/evidence/guides"];
const pages = PAGE_DIRS.filter((d) => existsSync(resolve(ROOT, d))).flatMap((d) =>
  readdirSync(resolve(ROOT, d))
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({
      file: `${d}/${f}`,
      json: JSON.parse(readFileSync(resolve(ROOT, d, f), "utf8")) as unknown,
    })),
);
const allClaims = pages.flatMap((p) => shownClaims(p.json, p.file));

// ---------------------------------------------------------------------------------------------
// Guidance "should" shown as a legal requirement (#42 B3)
// ---------------------------------------------------------------------------------------------

const SHOWN_OBLIGATION = /\b(must|required|requires|mandatory)\b/i;
const QUOTED_OBLIGATION =
  /\b(must|shall|required|requires?|mandatory|obligatory|obliged|ha(?:s|ve) to|needs? to)\b/i;
const QUOTED_SHOULD = /\bshould\b/i;

/**
 * A claim that tells the reader something "must" be done, or is "required", while its quotes
 * only say it "should" be done: guidance recommending a practice, shown as a legal duty.
 * For a non-English quote, the translation is read.
 */
function obligationOverreach(shown: string[], evidence: Quote[]): string | null {
  const said = shown.find((s) => SHOWN_OBLIGATION.test(s));
  if (!said) return null;
  const quoted = evidence.map((e) => `${e.quote} ${e.translation ?? ""}`);
  if (quoted.some((q) => QUOTED_OBLIGATION.test(q))) return null;
  if (!quoted.some((q) => QUOTED_SHOULD.test(q))) return null;
  const word = said.match(SHOWN_OBLIGATION)?.[0];
  return `shows "${word}" but its quotes only say "should"`;
}

// ---------------------------------------------------------------------------------------------
// Currency symbols and words next to an amount (#39, "75 shekels" and "₪75")
// ---------------------------------------------------------------------------------------------

/**
 * How each currency is written. `shown` are the symbols and words a display may use; any form
 * in `quoted` (which includes every shown form) proves it. ISO codes are only quote forms here:
 * the ISO-code display check lives with the amount gate in evidence.test.ts.
 */
const CURRENCIES: Record<string, { shown: string[]; quoted: string[] }> = {
  dollar: {
    shown: ["US$", "$", "dollars", "dollar"],
    quoted: ["USD", "דולר", "Dollar"],
  },
  shekel: {
    shown: ["₪", "shekels", "shekel", "sheqalim", "sheqel"],
    quoted: ["ILS", "NIS", 'ש"ח', "ש״ח", "שקלים", "שקל", "שקלים חדשים"],
  },
  pound: { shown: ["£", "pounds sterling", "pounds", "pound"], quoted: ["GBP"] },
  euro: { shown: ["€", "euros", "euro"], quoted: ["EUR", "Euro", "eurų"] },
  yen: { shown: ["¥", "yen"], quoted: ["JPY", "円"] },
  franc: { shown: ["Swiss francs", "Swiss franc", "francs", "franc"], quoted: ["CHF", "Franken"] },
  rupee: { shown: ["₹", "rupees", "rupee"], quoted: ["INR"] },
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NUMBER = String.raw`\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?`;

/** "13,785" and "1.000" are thousands; "4.9" and "4,9" are decimals. */
function amountValue(raw: string): number {
  const grouped = raw.replace(/[.,](?=\d{3}(?:\D|$))/g, "");
  return Number(grouped.replace(",", "."));
}

/** Every amount written next to one of `forms`, before or after the number. */
function amountsWith(text: string, forms: string[]): number[] {
  const alt = [...forms]
    .sort((a, b) => b.length - a.length)
    .map(escapeRe)
    .join("|");
  const re = new RegExp(
    `(?<![\\p{L}\\d])(?:${alt}) ?(${NUMBER})(?!\\d)|(?<![\\d.,])(${NUMBER}) ?(?:${alt})(?![\\p{L}])`,
    "gu",
  );
  return [...text.matchAll(re)].map((m) => amountValue(m[1] ?? m[2] ?? ""));
}

/**
 * Amounts a display gives with a currency symbol or word ("₪75", "75 shekels", "$2,500") that
 * no quote states with the same currency. "₪75" is not proven by "75$".
 */
function unprovenCurrencyAmounts(shown: string[], quotes: string[]): string[] {
  const missing: string[] = [];
  for (const [name, { shown: forms, quoted }] of Object.entries(CURRENCIES)) {
    const proving = new Set(quotes.flatMap((q) => amountsWith(q, [...forms, ...quoted])));
    for (const s of shown) {
      for (const n of amountsWith(s, forms)) {
        if (!proving.has(n)) missing.push(`${name} ${n}`);
      }
    }
  }
  return missing;
}

describe("recurring review findings (docs/review-findings.md)", () => {
  it("reads the evidenced claims of every page", () => {
    expect(pages.length).toBeGreaterThan(0);
    expect(allClaims.length).toBeGreaterThan(10);
  });

  describe("guidance 'should' is not shown as a legal requirement", () => {
    it("passes every published claim", () => {
      const problems = allClaims.flatMap((c) => {
        const p = obligationOverreach(c.shown, c.evidence);
        return p ? [`${c.where}: ${p}`] : [];
      });
      expect(problems).toEqual([]);
    });

    it("fails a 'must' or 'required' display whose quotes only say 'should'", () => {
      const should = [{ quote: "A certificate should accompany each lot." }];
      expect(obligationOverreach(["A certificate must accompany each lot."], should)).toMatch(
        /"must"/,
      );
      expect(obligationOverreach(["Certificate required for each lot"], should)).toMatch(
        /"required"/,
      );
      expect(obligationOverreach(["FDA requires a certificate"], should)).toMatch(/"requires"/);
      // A translated quote is read through its translation.
      expect(
        obligationOverreach(
          ["Sellers must register."],
          [
            {
              quote: "Verkäufer sollten sich registrieren.",
              translation: "Sellers should register.",
            },
          ],
        ),
      ).not.toBeNull();
    });

    it("passes a requirement its quotes state, and guidance shown as guidance", () => {
      const mixed = [
        { quote: "A certificate should accompany each lot." },
        { quote: "The importer shall keep the test results." },
      ];
      expect(obligationOverreach(["The importer must keep the results."], mixed)).toBeNull();
      expect(
        obligationOverreach(
          ["FDA guidance says a certificate should accompany each lot."],
          [{ quote: "A certificate should accompany each lot." }],
        ),
      ).toBeNull();
    });

    it("fails when a published claim is mutated to overstate its quote", () => {
      const claim = allClaims.find((c) => c.where.includes("AT.lv.fee.status"));
      expect(claim).toBeDefined();
      if (!claim) return;
      const mutated = {
        shown: ["Every seller must pay the handling fee."],
        evidence: [{ quote: "The handling fee should be paid per item." }],
      };
      expect(obligationOverreach(claim.shown, claim.evidence)).toBeNull();
      expect(obligationOverreach(mutated.shown, mutated.evidence)).not.toBeNull();
    });
  });

  describe("an amount shown with a currency symbol or word is quoted in that currency", () => {
    it("passes every published claim", () => {
      const problems = allClaims.flatMap((c) =>
        unprovenCurrencyAmounts(
          c.shown,
          c.evidence.map((e) => e.quote),
        ).map((m) => `${c.where}: ${m} is in no quote with that currency`),
      );
      expect(problems).toEqual([]);
    });

    it("fails a shekel amount proven only by a dollar amount", () => {
      const dollars = ["שערכם הכולל עד 75$ - פטור"];
      expect(unprovenCurrencyAmounts(["up to ₪75"], dollars)).toEqual(["shekel 75"]);
      expect(unprovenCurrencyAmounts(["up to €45"], ["neviršija 45 eurų"])).toEqual([]);
      expect(unprovenCurrencyAmounts(["up to €45"], ["neviršija 45 USD"])).toEqual(["euro 45"]);
      expect(unprovenCurrencyAmounts(["up to 75 shekels"], dollars)).toEqual(["shekel 75"]);
      expect(unprovenCurrencyAmounts(["up to $75"], dollars)).toEqual([]);
      expect(unprovenCurrencyAmounts(["up to 75 dollars"], ['עולה על 75 דולר ארה"ב'])).toEqual([]);
      expect(unprovenCurrencyAmounts(["up to ₪75"], ['עד 75 ש"ח'])).toEqual([]);
    });

    it("reads thousands separators and decimals, and never a longer number", () => {
      expect(unprovenCurrencyAmounts(["$13,785"], ["the fee is $13,785"])).toEqual([]);
      expect(unprovenCurrencyAmounts(["$2,500"], ["valued at USD 2500"])).toEqual([]);
      expect(unprovenCurrencyAmounts(["$800"], ["$800.00 or less"])).toEqual([]);
      expect(unprovenCurrencyAmounts(["$800"], ["$8000 or less"])).toEqual(["dollar 800"]);
      expect(unprovenCurrencyAmounts(["£135"], ["not exceeding GBP 135"])).toEqual([]);
      expect(unprovenCurrencyAmounts(["£135"], ["not exceeding €135"])).toEqual(["pound 135"]);
      expect(unprovenCurrencyAmounts(["€150"], ["150 Euro nicht übersteigt"])).toEqual([]);
    });

    it("fails when a published amount is mutated to another currency", () => {
      const claim = allClaims.find((c) => c.where.includes("AT.lv.fee.status"));
      expect(claim).toBeDefined();
      if (!claim) return;
      const quotes = claim.evidence.map((e) => e.quote);
      expect(claim.shown.some((s) => s.includes("€2"))).toBe(true);
      expect(unprovenCurrencyAmounts(claim.shown, quotes)).toEqual([]);
      const mutated = claim.shown.map((s) => s.replaceAll("€2", "£2"));
      expect(unprovenCurrencyAmounts(mutated, quotes)).toEqual(["pound 2"]);
    });
  });
});
