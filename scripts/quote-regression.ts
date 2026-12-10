/**
 * Quote regression harness: runs a broad matrix of quote requests through two engines and
 * reports every difference in the full responses. Use it to prove a refactor of the quote engine
 * changes no output.
 *
 *   bun scripts/quote-regression.ts --baseline <checkout of the base commit>
 *     [--ignore <path>]... [--limit N] [--show N] [--coverage] [--causes] [--d1]
 *
 * The baseline is another checkout of this repository (for example `git worktree add --detach
 * ../base origin/main`, with `node_modules` linked or installed). Both engines run in this process,
 * each with the rule data of its own checkout. Responses are compared as the API serialises them
 * (JSON), key order included. `--ignore $.rulesetVersion` skips a path, e.g. after a data release.
 * Exits 1 on any other difference. `--causes` groups the differing quotes by what changed: the
 * unknowns[] codes and trace steps one engine returns and the other does not, and which totals
 * moved, so an intended change can be told apart from a side effect.
 *
 * The matrix: every destination in the rule data x representative HS codes (the eyewear codes,
 * excise and excluded goods, goods with reduced rates) x values just below, at and above every
 * threshold (in its own currency, with and without shipping) x B2C/B2B x DDP/DAP x dates around
 * each rule change. IOSS status, GB VAT registration, buyer VAT numbers, origins and routes, proof
 * of origin, cart shapes, discounts, gross prices and brokerage vary across the cases.
 *
 * `--d1`: the candidate engine reads its duty data from a D1 database (the production migrations
 * over SQLite) holding the bundled tariffs, through the API's D1 read path (duty/d1.ts), instead of
 * compiling rules/tariffs in memory. With `--baseline .` this proves the D1 path changes no quote.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface Engine {
  quoteLandedCost: (input: unknown, options?: { rulePack: unknown }) => unknown;
}

interface Countries {
  countries: Record<
    string,
    {
      iso2: string;
      currency: string;
      tariffJurisdiction: string | null;
      deMinimis: Record<string, { amount: number; currency: string; basis: string } | null>;
    }
  >;
}

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const baselineRoot = flag("--baseline");
if (!baselineRoot) {
  console.error(
    "usage: bun scripts/quote-regression.ts --baseline <checkout> [--limit N] [--show N]",
  );
  process.exit(2);
}
const limit = Number(flag("--limit") ?? Number.POSITIVE_INFINITY);
const show = Number(flag("--show") ?? 5);
/** Paths whose differences are expected, e.g. `$.rulesetVersion` after a data release. */
const ignored = new Set(args.flatMap((a, i) => (args[i - 1] === "--ignore" ? [a] : [])));

const here = fileURLToPath(new URL("..", import.meta.url));
const load = async (root: string): Promise<Engine> =>
  (await import(resolve(root, "apps/api/src/customs/quote.ts"))) as Engine;
const candidate = await load(here);
/** --d1: the rule pack whose duty sets are read from D1 (SQLite with the production migrations). */
let candidatePack: unknown;
if (args.includes("--d1")) {
  // bun:sqlite (the harness runs under Bun); a variable specifier keeps tsc from resolving it.
  const bunSqlite = "bun:sqlite";
  const { Database } = (await import(bunSqlite)) as {
    Database: new (path: string) => import("./lib/sqlite-d1.js").SyncSqlite;
  };
  const { SqliteD1 } = await import("./lib/sqlite-d1.js");
  const d1 = await import(resolve(here, "apps/api/src/customs/duty/d1.ts"));
  const { compileTariffFile } = await import(resolve(here, "apps/api/src/customs/duty/legacy.ts"));
  const { loadDefaultRulePack } = await import(resolve(here, "apps/api/src/customs/rulepack.ts"));
  const db = new SqliteD1(new Database(":memory:")).migrate(
    resolve(here, "apps/ingest-worker/migrations"),
  );
  const pack = loadDefaultRulePack();
  const dutySets: Record<string, unknown> = {};
  for (const [jur, file] of Object.entries(pack.tariffs) as [
    string,
    { defaultCurrency: string },
  ][]) {
    await db.batch(d1.bundledStatements(db.asD1(), compileTariffFile(file)));
    dutySets[jur] = await d1.dutySetFromD1(db.asD1(), jur, "bundled", file.defaultCurrency);
  }
  candidatePack = { ...pack, dutySets };
}
const baseline = await load(resolve(baselineRoot));
const overlay = (await import(resolve(here, "rules/overlays/vat-and-deminimis.json"), {
  with: { type: "json" },
})) as { default: Countries };
const countries = Object.values(overlay.default.countries);

const HS = [
  "900150",
  "900140",
  "900311",
  "900319",
  "900410",
  "900490",
  "900390",
  "610910",
  "851713",
  "220300",
  "240220",
  "854340",
  "100630",
  "490199",
];
const DATES = [
  "2020-12-31",
  "2021-06-30",
  "2021-07-01",
  "2026-06-30",
  "2026-07-01",
  "2026-10-31",
  "2026-11-01",
  "2026-12-09",
  "2028-06-30",
  "2028-07-01",
  "2026-07-20",
];
/** [origin of the goods, country shipped from] */
const ROUTES: [string, string][] = [
  ["CN", "CN"],
  ["DE", "DE"],
  ["DE", "CH"],
  ["CH", "CH"],
  ["US", "US"],
  ["GB", "GB"],
  ["JP", "JP"],
  ["KR", "KR"],
  ["IN", "IN"],
  ["GB", "US"],
];
const EYEWEAR = [
  { category: "sunglasses", lensMaterial: "plastic", lensOpticallyWorked: false },
  { category: "sunglasses", isPrescription: true, lensMaterial: "plastic" },
  { category: "rx_spectacles", lensMaterial: "polycarbonate" },
  { category: "frames_only", frameMaterial: "plastic" },
  { category: "rx_lenses", lensMaterial: "glass", lensDesign: "single_vision" },
  { category: "reading_glasses" },
];

/** Values (minor units, currency) just below, at and above every threshold, plus plain values. */
function valuesFor(dest: Countries["countries"][string]): [number, string][] {
  const out: [number, string][] = [
    [1000, "EUR"],
    [14999, "EUR"],
    [15000, "EUR"],
    [15001, "EUR"],
    [13500, "GBP"],
    [13501, "GBP"],
    [90000, "EUR"],
    [250000, dest.currency],
  ];
  for (const t of Object.values(dest.deMinimis)) {
    if (!t || t.basis === "tax_amount") continue;
    for (const d of [-1, 0, 1]) out.push([t.amount + d, t.currency]);
  }
  // Minimum-collection thresholds test the tax, so pick goods values that put the tax around them.
  if (Object.values(dest.deMinimis).some((t) => t?.basis === "tax_amount")) {
    for (const v of [5000, 6100, 6200, 30000]) out.push([v, dest.currency]);
  }
  const seen = new Set<string>();
  return out.filter(([a, c]) => {
    const k = `${a}${c}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** A deterministic hash of a case number and a salt, so that the varied dimensions do not move together. */
const h = (i: number, salt: number): number => {
  let x = (i * 0x9e3779b1 + salt * 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
};
const pick = <T>(xs: readonly T[], i: number, salt: number): T => xs[h(i, salt) % xs.length] as T;
const chance = (i: number, salt: number, inN: number) => h(i, salt) % inN === 0;

const SHAPES = ["single", "single", "grouped", "gross", "eyewear", "code", "unclassified"] as const;

function* cases(): Generator<{ id: string; req: Record<string, unknown> }> {
  let i = 0;
  const destinations = [
    ...countries.map((c) => c),
    { ...countries[0], iso2: "ZZ" },
  ] as Countries["countries"][string][];
  for (const dest of destinations) {
    const eu = dest.tariffJurisdiction === "EU";
    const gbFlags = dest.iso2 === "GB" ? [undefined, true, false] : [undefined];
    for (const hs of HS) {
      for (const [value, currency] of valuesFor(dest)) {
        for (const buyerType of ["B2C", "B2B"]) {
          for (const incoterms of ["DDP", "DAP"]) {
            for (const asOf of DATES) {
              for (const gbSellerVatRegistered of gbFlags) {
                i++;
                const [originCountry, shippedFrom] = pick(ROUTES, i, 1);
                const shape = pick(SHAPES, i, 2);
                const euIossImport = eu
                  ? pick([undefined, true, false], i, 3)
                  : pick([undefined, undefined, true], i, 4);
                const line = (id: string, unit: number, extra: Record<string, unknown> = {}) => ({
                  id,
                  hs6: hs,
                  description: "frames",
                  originCountry,
                  quantity: 1,
                  unitPrice: { amount: unit, currency },
                  ...extra,
                });
                const items: Record<string, unknown>[] = [];
                if (shape === "single") {
                  items.push(line("l1", value));
                } else if (shape === "code") {
                  // A declarable code, sometimes with a contradicting hs6.
                  const code = `${hs}${pick(["1000", "9000", "0000", "1900", "9100"], i, 5)}`;
                  items.push(
                    line("l1", value, {
                      nationalCode: code,
                      ...(chance(i, 6, 4) && { hs6: "900311" }),
                    }),
                  );
                } else if (shape === "grouped") {
                  const a = Math.floor(value / 4);
                  items.push(line("l1", a, { quantity: 2 }));
                  items.push(line("l2", a, { originCountry: pick(["VN", "CN", "DE"], i, 7) }));
                  items.push(
                    line("l3", value - 3 * a, {
                      hs6: pick(["220300", "900410", "610910", "854340"], i, 8),
                      description: "other",
                      ...(chance(i, 9, 3) && { preferentialOriginProof: !chance(i, 10, 2) }),
                    }),
                  );
                } else if (shape === "gross") {
                  items.push(line("l1", value, { taxMode: "gross" }));
                  items.push(
                    line("l2", Math.max(1, Math.floor(value / 3)), {
                      taxMode: "gross",
                      originCountry: null,
                    }),
                  );
                } else if (shape === "eyewear") {
                  items.push({
                    id: "l1",
                    vertical: "eyewear",
                    verticalAttrs: pick(EYEWEAR, i, 11),
                    originCountry,
                    quantity: pick([1, 3], i, 12),
                    unitPrice: { amount: value, currency },
                  });
                } else {
                  // No HS code and no vertical: the line cannot be priced.
                  items.push({
                    id: "l1",
                    originCountry,
                    quantity: 1,
                    unitPrice: { amount: value, currency },
                  });
                  items.push(line("l2", 2000));
                }
                const req: Record<string, unknown> = {
                  asOf,
                  origin: { country: shippedFrom },
                  destination: { country: dest.iso2 },
                  incoterms,
                  buyerType,
                  currency: pick([currency, currency, "EUR", dest.currency], i, 13),
                  items,
                };
                if (chance(i, 14, 3))
                  req.shipping = { amount: pick([500, 1500, 4000], i, 15), currency };
                if (chance(i, 16, 6)) req.discount = { amount: pick([100, 2000], i, 17), currency };
                if (chance(i, 18, 4)) req.preferentialOriginProof = false;
                if (chance(i, 19, 4)) {
                  req.carrierBrokerage = {
                    contractual: { amount: 1200, currency: "EUR" },
                    ...(chance(i, 20, 2) && {
                      observedVariable: {
                        min: { amount: 500, currency: "EUR" },
                        max: { amount: 2500, currency: "EUR" },
                        median: { amount: 1000, currency: "EUR" },
                        sampleSize: 12,
                      },
                      contingent: [
                        {
                          code: "STORAGE",
                          description: "storage",
                          amount: { amount: 900, currency: "EUR" },
                        },
                      ],
                    }),
                  };
                }
                if (euIossImport !== undefined) req.euIossImport = euIossImport;
                if (gbSellerVatRegistered !== undefined)
                  req.gbSellerVatRegistered = gbSellerVatRegistered;
                if (!chance(i, 21, 3)) {
                  req.buyerIdsProvided = {
                    vat_number: pick(
                      ["GB123456789", "GB12345", "DE123456789", " GB987654321 ", ""],
                      i,
                      22,
                    ),
                  };
                }
                if (chance(i, 23, 8)) (req.origin as Record<string, unknown>).originVatRate = 19;
                yield {
                  id: `${dest.iso2}|${hs}|${value}${currency}|${buyerType}|${incoterms}|${asOf}|${gbSellerVatRegistered}|#${i}`,
                  req,
                };
              }
            }
          }
        }
      }
    }
  }
}

function run(engine: Engine, req: unknown, rulePack?: unknown): unknown {
  try {
    const options = rulePack ? { rulePack } : undefined;
    // Compare what the API serialises: keys with undefined values drop out.
    return JSON.parse(JSON.stringify(engine.quoteLandedCost(structuredClone(req), options)));
  } catch (e) {
    return { thrown: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
}

/** Paths at which two JSON values differ, with array indices kept. */
function diff(a: unknown, b: unknown, path: string, out: string[]): void {
  if (Object.is(a, b)) return;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    out.push(path);
    return;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    out.push(path);
    return;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const ka = Object.keys(a).join(",");
  const kb = Object.keys(b).join(",");
  if (!Array.isArray(a) && ka !== kb && [...keys].every((k) => k in a && k in b)) {
    out.push(`${path} (key order)`);
  }
  for (const k of keys) {
    diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, out);
  }
}

let total = 0;
let differing = 0;
let thrown = 0;
const byPath = new Map<string, number>();
const examples: string[] = [];
/** --causes: differing quotes per signature (codes and steps added or removed, totals moved). */
const causes = new Map<string, number>();
/** --causes: the first quote id of each signature, to reproduce it. */
const causeExample = new Map<string, string>();
type Res = {
  trace?: { step: string }[];
  unknowns?: { code: string }[];
  totals?: Record<string, { amount: number }>;
};
function signature(want: Res, got: Res): string {
  const delta = (a: string[], b: string[]) => [
    ...[...new Set(b)].filter((x) => !a.includes(x)).map((x) => `+${x}`),
    ...[...new Set(a)].filter((x) => !b.includes(x)).map((x) => `-${x}`),
  ];
  const parts = [
    ...delta(
      (want.unknowns ?? []).map((u) => u.code),
      (got.unknowns ?? []).map((u) => u.code),
    ),
    ...delta(
      (want.trace ?? []).map((t) => `step ${t.step}`),
      (got.trace ?? []).map((t) => `step ${t.step}`),
    ),
    ...["duty", "importTax", "salesVat", "unionHandlingFee"]
      .filter((k) => want.totals?.[k]?.amount !== got.totals?.[k]?.amount)
      .map((k) => {
        const d = (got.totals?.[k]?.amount ?? 0) - (want.totals?.[k]?.amount ?? 0);
        return `${k} ${d > 0 ? "up" : "down"}`;
      }),
  ];
  return parts.sort().join(", ") || "(text, links or order only)";
}
/** Coverage: how many baseline quotes show each trace step, unknown code and duty method. */
const seen = new Map<string, number>();
const started = Date.now();
for (const { id, req } of cases()) {
  if (total >= limit) break;
  total++;
  const want = run(baseline, req);
  const got = run(candidate, req, candidatePack);
  if ((want as { thrown?: string }).thrown) thrown++;
  else {
    const res = want as {
      trace: { step: string }[];
      unknowns: { code: string }[];
      lines: { dutyMethod: string }[];
    };
    for (const s of new Set(res.trace.map((t) => `step ${t.step}`)))
      seen.set(s, (seen.get(s) ?? 0) + 1);
    for (const u of new Set(res.unknowns.map((u) => `unknown ${u.code}`)))
      seen.set(u, (seen.get(u) ?? 0) + 1);
    for (const m of new Set(res.lines.map((l) => `dutyMethod ${l.dutyMethod}`)))
      seen.set(m, (seen.get(m) ?? 0) + 1);
  }
  const paths: string[] = [];
  diff(want, got, "$", paths);
  for (let p = paths.length - 1; p >= 0; p--)
    if (ignored.has(paths[p] as string)) paths.splice(p, 1);
  if (paths.length === 0) continue;
  differing++;
  if (args.includes("--causes")) {
    const sig = signature(want as Res, got as Res);
    causes.set(sig, (causes.get(sig) ?? 0) + 1);
    if (!causeExample.has(sig)) causeExample.set(sig, id);
  }
  for (const p of new Set(paths.map((p) => p.replace(/\.\d+(?=\.|$)/g, "[]")))) {
    byPath.set(p, (byPath.get(p) ?? 0) + 1);
  }
  if (examples.length < show) {
    const first = paths[0] ?? "$";
    const at = (v: unknown) =>
      first
        .split(".")
        .slice(1)
        .filter((s) => !s.includes(" "))
        .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], v);
    examples.push(
      `${id}\n  at ${first}\n  baseline:  ${JSON.stringify(at(want))}\n  candidate: ${JSON.stringify(at(got))}\n  request: ${JSON.stringify(req)}`,
    );
  }
}

console.log(
  `${total} quotes (${thrown} rejected by the baseline), ${differing} differ, ${((Date.now() - started) / 1000).toFixed(1)} s`,
);
if (args.includes("--coverage")) {
  for (const [k, c] of [...seen].sort()) console.log(`  covers ${k}: ${c}`);
}
for (const [p, c] of [...byPath].sort((a, b) => b[1] - a[1])) console.log(`  ${c}\t${p}`);
if (args.includes("--causes")) {
  console.log("\nBy cause:");
  for (const [sig, c] of [...causes].sort((a, b) => b[1] - a[1]))
    console.log(`  ${c}\t${sig}\n  \te.g. ${causeExample.get(sig)}`);
}
for (const e of examples) console.log(`\n${e}`);
process.exit(differing > 0 ? 1 : 0);
