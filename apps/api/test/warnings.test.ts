/**
 * The warning registry is the only definition of what the engine tells merchants. These checks
 * keep emit sites, the registry and the generated docs in step. Never weaken or skip them to make
 * a build pass: fix the registry or the call site instead.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolvePath } from "../src/customs/evidence.js";
import { COUNTRY_EVIDENCE, claimsForOutput } from "../src/customs/evidence-pack.js";
import { getCountryRule, loadDefaultRulePack } from "../src/customs/rulepack.js";
import { llmsWarningLines, warningCatalog } from "../src/customs/warning-docs.js";
import {
  codeOf,
  WARNINGS,
  type WarningDef,
  type WarningKey,
  warn,
} from "../src/customs/warnings.js";
import { buildOpenApiSpec } from "../src/openapi.js";

const SRC = resolve(import.meta.dirname, "../src");
const REGISTRY_FILES = new Set(["customs/warnings.ts", "customs/warning-docs.ts"]);
const KEYS = Object.keys(WARNINGS) as WarningKey[];
const entries = KEYS.map((key) => [key, WARNINGS[key] as WarningDef] as const);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sourceFiles(join(dir, e.name))
      : e.name.endsWith(".ts")
        ? [join(dir, e.name)]
        : [],
  );
}
const sources = sourceFiles(SRC)
  .filter((f) => !REGISTRY_FILES.has(relative(SRC, f)))
  .map((f) => ({ file: relative(SRC, f), text: readFileSync(f, "utf8") }));

/** The argument text of every `<name>(` call, by matching parentheses. */
function callArguments(text: string, name: string): string[] {
  const args: string[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(`${name}(`, from);
    if (at < 0) return args;
    const start = at + name.length + 1;
    let depth = 1;
    let i = start;
    while (depth > 0 && i < text.length) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")") depth--;
      i++;
    }
    args.push(text.slice(start, i - 1));
    from = i;
  }
}

/**
 * Keys bound in the calculation rule data (rules/calculation): a rule type emits the key its data
 * names for each warning it can raise (`warnings` objects and `warning` fields).
 */
function dataBoundKeys(value: unknown, inWarnings = false): string[] {
  if (typeof value === "string") return inWarnings ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((v) => dataBoundKeys(v, false));
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([k, v]) =>
    dataBoundKeys(v, inWarnings || k === "warnings" || k === "warning"),
  );
}

describe("warning registry: emit sites", () => {
  const called = new Map<string, string[]>();
  for (const { file, text } of sources) {
    for (const m of text.matchAll(/\bwarn\(\s*"([^"]+)"/g)) {
      called.set(m[1] as string, [...(called.get(m[1] as string) ?? []), file]);
    }
  }
  for (const file of loadDefaultRulePack().calculation) {
    for (const key of dataBoundKeys(file)) {
      const site = `rules/calculation/${file.jurisdiction}.json`;
      called.set(key, [...(called.get(key) ?? []), site]);
    }
  }

  it("every code the engine emits is in the registry", () => {
    const unknown = [...called.keys()].filter((k) => !(k in WARNINGS));
    expect(unknown).toEqual([]);
  });

  it("every registry entry is emitted somewhere", () => {
    const unreached = KEYS.filter((k) => !called.has(k));
    expect(unreached).toEqual([]);
  });

  it("every unknowns[] and blockers[] entry is built with warn()", () => {
    const bypass: string[] = [];
    for (const { file, text } of sources) {
      for (const name of ["unknowns.push", "blockers.push"]) {
        for (const arg of callArguments(text, name)) {
          // Forwarding already-built blockers or unknowns from a helper adds nothing new.
          if (
            /^\s*(?:\.\.\.[^\n]*\.(?:blockers|unknowns)(?:\.filter\([\s\S]*\))?|u),?\s*$/.test(arg)
          )
            continue;
          if (!/\bwarn\(/.test(arg)) bypass.push(`${file}: ${name}(${arg.trim().slice(0, 60)}`);
        }
      }
    }
    expect(bypass).toEqual([]);
  });

  it("an unknown stating law that claims may prove sets verification or claims at its call site", () => {
    const unlabelled: string[] = [];
    for (const { file, text } of sources) {
      for (const arg of callArguments(text, "unknowns.push")) {
        for (const m of arg.matchAll(/\bwarn\(\s*"([^"]+)"/g)) {
          const def = WARNINGS[m[1] as WarningKey] as WarningDef | undefined;
          const claimable = def?.basis.kind === "law" && def.basis.claimPaths.length > 0;
          if (claimable && !/\b(verification|claims)\b/.test(arg))
            unlabelled.push(`${file}: ${m[1]}`);
        }
      }
    }
    expect(unlabelled).toEqual([]);
  });
});

describe("warning registry: entries", () => {
  it("codes are stable upper snake case, and only blockers have a remediation", () => {
    for (const [key, def] of entries) {
      expect(codeOf(key)).toMatch(/^[A-Z][A-Z0-9_]*(\{[A-Z0-9_]+\}[A-Z0-9_]*)*$/);
      expect(key).toMatch(/^[^:]+(:[a-z][a-z0-9_]*)?$/);
      expect(def.remediation !== undefined, key).toBe(def.output === "blockers");
      if (def.output === "blockers") expect(def.severity, key).toBe("blocking");
      expect(def.since, key).toMatch(/^\d+\.\d+\.\d+(-rc\.\d+)?$/);
      expect(def.when.length, key).toBeGreaterThan(0);
    }
  });

  it("templates name no country outside their slots", () => {
    const countries = loadDefaultRulePack().vatAndDeMinimis.countries;
    // Built from the country data, plus the common short names the data does not hold.
    const names = [...Object.values(countries).map((c) => c.name), "UK", "USA"];
    const codes = Object.keys(countries);
    const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const nameRe = new RegExp(`\\b(${names.map(escapeRe).join("|")})\\b`, "i");
    const codeRe = new RegExp(`\\b(${codes.join("|")})\\b`);
    const hits: string[] = [];
    for (const [key, def] of entries) {
      for (const template of [def.message, def.remediation ?? ""]) {
        const text = template.replace(/\{[A-Za-z0-9_]+\}/g, "");
        const hit = text.match(nameRe) ?? text.match(codeRe);
        if (hit) hits.push(`${key}: "${hit[0]}"`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("a law-kind unknown without claim paths is labelled unverified; policy and engine ones are not", () => {
    for (const [key, def] of entries) {
      if (def.output !== "unknowns") continue;
      const params = new Proxy({}, { get: () => "x" });
      const out = (warn as (k: string, p: object) => Record<string, unknown>)(key, params);
      const unevidenced = def.basis.kind === "law" && def.basis.claimPaths.length === 0;
      expect(out.verification, key).toBe(unevidenced ? "unverified" : undefined);
      expect(out.severity, key).toBe(def.severity);
    }
  });

  it("fills every slot, in the code too, and refuses a missing one", () => {
    const out = warn("INVALID_BUYER_ID_{FIELD}", {
      FIELD: "PCCC",
      label: "Personal Customs Clearance Code",
      provided: "P1",
      pattern: "^P\\d{12}$",
    });
    expect(out).toEqual({
      code: "INVALID_BUYER_ID_PCCC",
      message:
        'Provided Personal Customs Clearance Code ("P1") does not match required format ^P\\d{12}$.',
      remediation: "Prompt buyer to enter a valid Personal Customs Clearance Code.",
    });
    expect(() => (warn as (k: string, p: object) => unknown)("MISSING_HS6", {})).toThrow(
      /no value for \{line\}/,
    );
  });
});

/** Expands each `[key=*]` selector to every element of that array in `context`. */
function expandPaths(context: unknown, path: string): string[] {
  const m = path.match(/^(.*?)\[(\w+)=\*\](.*)$/);
  if (!m) return [path];
  const [, head, key, tail] = m as unknown as [string, string, string, string];
  const list = resolvePath(context, head);
  if (!Array.isArray(list)) return [];
  return list.flatMap((el) =>
    expandPaths(context, `${head}[${key}=${String((el as Record<string, unknown>)[key])}]${tail}`),
  );
}

describe("warning registry: evidence", () => {
  const pack = loadDefaultRulePack();
  const evidenced = Object.keys(COUNTRY_EVIDENCE);

  it("has at least one country with a claims file to check against", () => {
    expect(evidenced.length).toBeGreaterThan(0);
  });

  it("a law-kind warning's data is bound by a claim in every claims file", () => {
    const missing: string[] = [];
    for (const [key, def] of entries) {
      if (def.basis.kind !== "law") continue;
      for (const iso2 of evidenced) {
        const doc = COUNTRY_EVIDENCE[iso2];
        const context = { country: getCountryRule(pack, iso2) };
        for (const path of def.basis.claimPaths.flatMap((p) => expandPaths(context, p))) {
          if (resolvePath(context, path) === undefined) continue;
          // As the API links claims (evidence-pack.ts `bindsPath`): a bind on the value or on a
          // value enclosing it, such as a whole list whose `equals` fixes every element.
          const bound = Object.values(doc?.claims ?? {}).some((c) =>
            c.binds.some((b) => b.path === path || path.startsWith(`${b.path}.`)),
          );
          if (!bound) missing.push(`${key} ${iso2} ${path}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("the claims the API links to a buyer-ID blocker are the registry's", () => {
    for (const key of ["MISSING_BUYER_ID_{FIELD}", "INVALID_BUYER_ID_{FIELD}"] as const) {
      const basis = WARNINGS[key].basis;
      for (const iso2 of evidenced) {
        for (const spec of getCountryRule(pack, iso2)?.checkoutBuyerIds ?? []) {
          const code = codeOf(key).replace("{FIELD}", spec.field.toUpperCase());
          const linked = claimsForOutput(iso2, code).map((c) => c.id);
          const context = { country: getCountryRule(pack, iso2) };
          const paths = basis.claimPaths.flatMap((p) => expandPaths(context, p));
          const expected = Object.entries(COUNTRY_EVIDENCE[iso2]?.claims ?? {})
            .filter(([, c]) =>
              c.binds.some(
                (b) => paths.includes(b.path) && b.path.includes(`field=${spec.field}]`),
              ),
            )
            .map(([id]) => id);
          expect(linked.length, code).toBeGreaterThan(0);
          expect(linked, code).toEqual(expected);
        }
      }
    }
  });
});

describe("warning registry: generated docs", () => {
  const catalog = warningCatalog();

  it("the catalog holds every registry entry once", () => {
    expect(catalog.flatMap((d) => d.variants.map((v) => v.key))).toEqual(KEYS);
  });

  it("OpenAPI documents every code of unknowns[] and blockers[] with a description", () => {
    const schemas = buildOpenApiSpec().components.schemas;
    for (const [schema, output] of [
      [schemas.UnknownCode, "unknowns"],
      [schemas.BlockerCode, "blockers"],
    ] as const) {
      const documented = schema.oneOf.map((s) => ("const" in s ? s.const : s.title));
      const expected = catalog.filter((d) => d.outputs.includes(output)).map((d) => d.code);
      expect(documented).toEqual(expected);
      for (const s of schema.oneOf) {
        expect(s.description.length).toBeGreaterThan(0);
        if ("pattern" in s && s.pattern && s.title) {
          expect(new RegExp(s.pattern).test(s.title.replace(/\{[A-Z0-9_]+\}/g, "X"))).toBe(true);
        }
      }
    }
  });

  it("llms.txt lists every trigger", () => {
    const lines = llmsWarningLines();
    for (const doc of catalog) {
      for (const v of doc.variants) {
        expect(
          lines.some((l) =>
            l.startsWith(`- ${doc.code} (${v.output}${v.variant ? `, ${v.variant}` : ""})`),
          ),
          v.key,
        ).toBe(true);
      }
    }
    expect(lines.filter((l) => l.startsWith("- "))).toHaveLength(KEYS.length);
  });
});
