/**
 * Footnotes for a page with claim-level evidence: one per distinct piece of evidence, numbered in
 * reading order. Country pages and guides share this, so both fail the build the same way.
 */
import { type Claim, type EvidenceRef, evidenceKey } from "../../../api/src/customs/evidence";
import { EVIDENCE_CAPTURES, EVIDENCE_SOURCES } from "./rules";

export interface Footnote {
  num: number;
  key: string;
  ref: EvidenceRef;
  claims: { id: string; label: string; display: string }[];
}

export interface PolicyNote {
  id: string;
  label: string;
  display: string;
  note: string;
}

/**
 * A page that says "every value footnoted" must never render with a value, source or snapshot
 * missing: fail the build instead of dropping the footnote.
 */
export function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Evidence page: ${what}. Run bun run check:evidence.`);
  }
  return value;
}

/** Numbers the evidence of `order` (claim ids in reading order; repeats are skipped). */
export function buildFootnotes(order: readonly string[], claims: Record<string, Claim>) {
  const footnotes: Footnote[] = [];
  const claimNotes = new Map<string, number[]>();
  const policyClaims: PolicyNote[] = [];
  for (const id of order) {
    const claim = required(claims[id], `claim ${id} is displayed but not defined`);
    if (claimNotes.has(id)) continue;
    if (claim.kind === "policy") {
      policyClaims.push({
        id,
        label: claim.label,
        display: claim.display,
        note: claim.policyNote ?? "",
      });
      claimNotes.set(id, []);
      continue;
    }
    const nums: number[] = [];
    for (const ref of claim.evidence) {
      const key = evidenceKey(ref);
      required(EVIDENCE_SOURCES[ref.sourceId], `unknown source ${ref.sourceId}`);
      required(EVIDENCE_CAPTURES.snapshots[ref.sourceId], `no snapshot for ${ref.sourceId}`);
      let fn = footnotes.find((f) => f.key === key);
      if (!fn) {
        fn = { num: footnotes.length + 1, key, ref, claims: [] };
        footnotes.push(fn);
      }
      fn.claims.push({ id, label: claim.label, display: claim.display });
      nums.push(fn.num);
    }
    claimNotes.set(
      id,
      [...new Set(nums)].sort((a, b) => a - b),
    );
  }
  return { footnotes, claimNotes, policyClaims };
}
