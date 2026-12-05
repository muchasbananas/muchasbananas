/**
 * Checks the built country pages: every claim shown (card, table cell or note) is followed by
 * its marks, "[P]" for a policy claim and at least one footnote for a fact. A page that shows a
 * policy value without "[P]" presents our policy as law, so the build fails.
 *
 *   bun scripts/check-claim-marks.ts [distDir]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { COUNTRY_EVIDENCE } from "../../api/src/customs/evidence-pack";

export function claimMarkProblems(html: string, iso2: string): string[] {
  const doc = COUNTRY_EVIDENCE[iso2];
  if (!doc) return [`${iso2}: no evidence`];
  const problems: string[] = [];
  const shown = [
    ...doc.cards.map((c) => c.claim),
    ...doc.tables.flatMap((t) => [...t.rows.flat(), ...t.notes]),
  ];
  const opened = [...html.matchAll(/\bdata-claim="([^"]+)"/g)];
  const counts = new Map<string, number>();
  for (const id of shown) counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const [id, n] of counts) {
    const found = opened.filter((m) => m[1] === id).length;
    if (found !== n) problems.push(`${iso2} ${id}: shown ${n} time(s), rendered ${found}`);
  }
  opened.forEach((m, i) => {
    const id = m[1] ?? "";
    const claim = doc.claims[id];
    const end = opened[i + 1]?.index ?? html.length;
    const region = html.slice(m.index, end);
    const marks =
      /<sup\b[^>]*\bdata-marks-for="([^"]*)"[^>]*\bdata-marks-kind="(\w+)"[^>]*>([\s\S]*?)<\/sup>/.exec(
        region,
      );
    if (!claim) {
      problems.push(`${iso2} ${id}: rendered but not defined`);
    } else if (!marks || marks[1] !== id) {
      problems.push(`${iso2} ${id}: shown without its marks`);
    } else if (marks[2] !== claim.kind) {
      problems.push(`${iso2} ${id}: marked ${marks[2]}, but the claim is ${claim.kind}`);
    } else if (claim.kind === "policy" && !/href="#policy"[^>]*>\[P\]</.test(marks[3] ?? "")) {
      problems.push(`${iso2} ${id}: policy claim shown without [P]`);
    } else if (claim.kind === "fact" && !/href="#ref-\d+"/.test(marks[3] ?? "")) {
      problems.push(`${iso2} ${id}: fact shown without a footnote`);
    }
  });
  return problems;
}

if (import.meta.main) {
  const dist = resolve(process.argv[2] ?? "dist");
  const problems = Object.keys(COUNTRY_EVIDENCE).flatMap((iso2) =>
    claimMarkProblems(
      readFileSync(resolve(dist, `customs/countries/${iso2.toLowerCase()}/index.html`), "utf8"),
      iso2,
    ),
  );
  if (problems.length > 0) {
    console.error(`Claim marks missing on built pages:\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log(`Claim marks OK on ${Object.keys(COUNTRY_EVIDENCE).length} evidenced pages`);
}
