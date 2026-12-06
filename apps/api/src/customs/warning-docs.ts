/**
 * Documentation generated from the warning registry: the OpenAPI code schemas, the llms.txt
 * section and the /docs/warnings page all read warningCatalog(), so none can drift from it.
 */

import { codeOf, WARNINGS, type WarningDef, type WarningKey } from "./warnings.js";

export const WARNINGS_PAGE_URL = "https://muchasbananas.com/docs/warnings";

export interface WarningVariant extends WarningDef {
  key: WarningKey;
  /** The part after `:` in the key, or null for the code's only or default trigger. */
  variant: string | null;
}

export interface WarningCodeDoc {
  /** The emitted code; an upper-case `{SLOT}` stands for part of a code family. */
  code: string;
  /** Matches every code of a family; null for a fixed code. */
  pattern: string | null;
  outputs: Array<WarningDef["output"]>;
  variants: WarningVariant[];
}

/** One entry per code, in registry order, with its triggers. */
export function warningCatalog(): WarningCodeDoc[] {
  const byCode = new Map<string, WarningCodeDoc>();
  for (const key of Object.keys(WARNINGS) as WarningKey[]) {
    const def: WarningDef = WARNINGS[key];
    const code = codeOf(key);
    const doc = byCode.get(code) ?? {
      code,
      pattern: code.includes("{") ? `^${code.replace(/\{[A-Z0-9_]+\}/g, "[A-Z0-9_]+")}$` : null,
      outputs: [],
      variants: [],
    };
    if (!doc.outputs.includes(def.output)) doc.outputs.push(def.output);
    doc.variants.push({
      ...def,
      key,
      variant: key.includes(":") ? (key.split(":")[1] ?? null) : null,
    });
    byCode.set(code, doc);
  }
  return [...byCode.values()];
}

/** How a warning's statement is grounded, in words. */
export function basisLabel(def: WarningDef): string {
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

function codeSchema(doc: WarningCodeDoc) {
  const description = doc.variants.map(variantSummary).join(" | ");
  return doc.pattern
    ? { type: "string", pattern: doc.pattern, title: doc.code, description }
    : { type: "string", const: doc.code, description };
}

/** OpenAPI components for unknowns[] and blockers[] entries, their codes described. */
export function openApiWarningSchemas() {
  const catalog = warningCatalog();
  const codesOf = (output: WarningDef["output"]) =>
    catalog.filter((d) => d.outputs.includes(output)).map(codeSchema);
  return {
    UnknownCode: {
      description: `Every code unknowns[] can carry. See ${WARNINGS_PAGE_URL}.`,
      oneOf: codesOf("unknowns"),
    },
    BlockerCode: {
      description: `Every code blockers[] can carry. See ${WARNINGS_PAGE_URL}.`,
      oneOf: codesOf("blockers"),
    },
    UnknownItem: {
      type: "object",
      required: ["code", "message", "severity"],
      properties: {
        code: { $ref: "#/components/schemas/UnknownCode" },
        lineId: { type: "string" },
        field: { type: "string" },
        message: { type: "string" },
        severity: { type: "string", enum: ["warning", "blocking"] },
        verification: {
          type: "string",
          enum: ["unverified"],
          description: "Set when the message states law that has no claim-level evidence yet.",
        },
      },
    },
    Blocker: {
      type: "object",
      required: ["code", "message", "remediation"],
      properties: {
        code: { $ref: "#/components/schemas/BlockerCode" },
        lineId: { type: "string" },
        message: { type: "string" },
        remediation: { type: "string" },
        citation: { type: "string" },
        sourceUrl: { type: "string", format: "uri" },
        claims: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              kind: { type: "string", enum: ["fact", "policy"] },
              url: { type: "string", format: "uri" },
            },
          },
        },
      },
    },
  };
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
