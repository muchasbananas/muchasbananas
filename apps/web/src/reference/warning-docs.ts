import catalog from "./warning-catalog.json";

export const WARNINGS_PAGE_URL = "https://muchasbananas.com/docs/warnings";

interface WarningVariant {
  basis:
    | { kind: "law"; claimPaths: readonly string[] }
    | { kind: "policy" | "engine"; note: string };
  output: string;
  variant: string | null;
  severity: string;
  audience: string;
  when: string;
  since: string;
  message: string;
  remediation?: string;
}

interface WarningCodeDoc {
  code: string;
  variants: WarningVariant[];
}

export function warningCatalog(): WarningCodeDoc[] {
  return catalog as WarningCodeDoc[];
}

/** How a warning's statement is grounded, in words. */
export function basisLabel(def: WarningVariant): string {
  switch (def.basis.kind) {
    case "law":
      return def.basis.claimPaths.length > 0
        ? `Law. Proven by the destination's claims on ${def.basis.claimPaths.join(", ")} where its page has claim-level evidence; unverified elsewhere.`
        : "Law. Unverified: no claim-level evidence yet.";
    case "policy":
      return `Muchas Bananas policy, not a legal requirement: ${def.basis.note}`;
    case "engine":
      return `Engine limit: ${def.basis.note}`;
  }
}

function variantSummary(v: WarningVariant): string {
  return `${v.severity}, for the ${v.audience}: ${v.when} ${basisLabel(v)}`;
}

/** The llms.txt section: one line per trigger. */
export function llmsWarningLines(): string[] {
  return [
    "## Warnings and Blockers",
    `Every code in unknowns[] and blockers[], with who must act and what it rests on: ${WARNINGS_PAGE_URL}`,
    ...warningCatalog().flatMap((doc) =>
      doc.variants.map(
        (v) =>
          `- ${doc.code} (${v.output}${v.variant ? `, ${v.variant}` : ""}): ${variantSummary(v)}`,
      ),
    ),
  ];
}
