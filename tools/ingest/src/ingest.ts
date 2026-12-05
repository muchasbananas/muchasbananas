import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { type Manifest, ManifestSchema } from "../../../apps/api/src/customs/schemas.js";
import { type DiffEntry, diffJson, formatDiffSummary } from "./diff.js";
import { evaluateFeedHealth } from "./health.js";
import { ingestCanadaCbsa } from "./sources/canada-cbsa.js";
import { ingestEuXi } from "./sources/eu-xi.js";
import { ingestFxRates } from "./sources/fx.js";
import { ingestJapanHtml } from "./sources/japan-html.js";
import { ingestOpenFdaEyewear } from "./sources/openfda.js";
import { ingestUkGt } from "./sources/uk-gt.js";
import { ingestUsitcBase, ingestUsitcCh99Snapshot } from "./sources/usitc.js";
import {
  DEFAULT_HS6_CODES,
  type FetchFn,
  type IngestContext,
  type SourceIngestResult,
} from "./types.js";

export type SourceName =
  | "eu-xi"
  | "uk-gt"
  | "usitc"
  | "usitc-ch99"
  | "openfda"
  | "japan-html"
  | "canada-cbsa"
  | "fx";

const ALL_SOURCES: readonly SourceName[] = [
  "eu-xi",
  "uk-gt",
  "usitc",
  "usitc-ch99",
  "openfda",
  "japan-html",
  "canada-cbsa",
  "fx",
];

const SOURCE_RUNNERS: Record<SourceName, (ctx: IngestContext) => Promise<SourceIngestResult>> = {
  "eu-xi": ingestEuXi,
  "uk-gt": ingestUkGt,
  usitc: ingestUsitcBase,
  "usitc-ch99": ingestUsitcCh99Snapshot,
  openfda: ingestOpenFdaEyewear,
  "japan-html": ingestJapanHtml,
  "canada-cbsa": ingestCanadaCbsa,
  fx: ingestFxRates,
};

export interface RunIngestOptions {
  dryRun?: boolean;
  sources?: SourceName[];
  hsCodes?: string[];
  repoRoot?: string;
  nowIso?: string;
  fetchFn?: FetchFn;
}

export interface SourceRunSummary {
  sourceId: SourceName;
  ok: boolean;
  targetPath?: string;
  diffs: DiffEntry[];
  warnings: string[];
  error?: string;
}

export interface RunIngestReport {
  dryRun: boolean;
  readDate: string;
  knownAt: string;
  results: SourceRunSummary[];
  hasErrors: boolean;
}

function readJsonIfExists(absPath: string): unknown | null {
  if (!existsSync(absPath)) return null;
  return JSON.parse(readFileSync(absPath, "utf8")) as unknown;
}

export async function runIngest(options: RunIngestOptions = {}): Promise<RunIngestReport> {
  const dryRun = options.dryRun ?? false;
  const repoRoot = options.repoRoot ?? process.cwd();
  const knownAt = options.nowIso ?? new Date().toISOString();
  const readDate = knownAt.slice(0, 10);
  const sources =
    options.sources && options.sources.length > 0 ? options.sources : [...ALL_SOURCES];
  const hsCodes =
    options.hsCodes && options.hsCodes.length > 0 ? options.hsCodes : [...DEFAULT_HS6_CODES];

  const ctx: IngestContext = {
    readDate,
    knownAt,
    fetchFn: options.fetchFn ?? fetch,
    hsCodes,
  };

  const results: SourceRunSummary[] = [];
  const manifestPath = resolve(repoRoot, "rules/manifest.json");
  const existingManifestRaw = readJsonIfExists(manifestPath);
  const manifest: Manifest | null = existingManifestRaw
    ? ManifestSchema.parse(existingManifestRaw)
    : null;

  for (const sourceId of sources) {
    const runner = SOURCE_RUNNERS[sourceId];
    try {
      const res = await runner(ctx);
      const absTarget = resolve(repoRoot, res.targetPath);
      const existing = readJsonIfExists(absTarget);
      const diffs = existing
        ? diffJson(existing, res.data)
        : [{ path: "$", kind: "added" as const }];

      if (!dryRun) {
        mkdirSync(dirname(absTarget), { recursive: true });
        writeFileSync(absTarget, `${JSON.stringify(res.data, null, 2)}\n`, "utf8");
      }

      if (manifest?.feedHealth[sourceId]) {
        manifest.feedHealth[sourceId] = {
          status: "ok",
          lastUpdated: knownAt,
          sourceUrl: res.sourceUrl,
        };
      }

      results.push({
        sourceId,
        ok: true,
        targetPath: res.targetPath,
        diffs,
        warnings: res.warnings,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (manifest?.feedHealth[sourceId]) {
        manifest.feedHealth[sourceId] = {
          ...manifest.feedHealth[sourceId],
          status: "error",
        };
      }
      results.push({
        sourceId,
        ok: false,
        diffs: [],
        warnings: [],
        error: message,
      });
    }
  }

  if (!dryRun && manifest) {
    manifest.rulesetVersion = readDate.replace(/-/g, ".");
    manifest.knownAt = knownAt;
    const validated = ManifestSchema.parse(manifest);
    writeFileSync(manifestPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  }

  return {
    dryRun,
    readDate,
    knownAt,
    results,
    hasErrors: results.some((r) => !r.ok),
  };
}

function parseCliArgs(argv: string[]): RunIngestOptions {
  let dryRun = false;
  let sources: SourceName[] | undefined;
  let hsCodes: string[] | undefined;

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--source=")) {
      const raw = arg.slice("--source=".length);
      sources = raw
        .split(",")
        .map((s) => s.trim())
        .filter((s): s is SourceName => (ALL_SOURCES as readonly string[]).includes(s));
    } else if (arg.startsWith("--hs=")) {
      hsCodes = arg
        .slice("--hs=".length)
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^\d{6}$/.test(s));
    }
  }

  return { dryRun, sources, hsCodes };
}

if (import.meta.main) {
  const opts = parseCliArgs(process.argv.slice(2));
  const report = await runIngest(opts);

  console.log(
    `Muchas Bananas Ingest (${report.dryRun ? "DRY RUN" : "WRITE"}) — ${report.readDate} (${report.knownAt})`,
  );

  for (const item of report.results) {
    if (item.ok && item.targetPath) {
      console.log(`[OK] ${item.sourceId}`);
      console.log(formatDiffSummary(item.targetPath, item.diffs));
    } else {
      console.error(`[ERROR] ${item.sourceId}: ${item.error ?? "unknown error"}`);
    }
    for (const w of item.warnings) {
      console.warn(`  [WARN] ${w}`);
    }
  }

  const manifestPath = resolve(process.cwd(), "rules/manifest.json");
  if (existsSync(manifestPath)) {
    const manifest = ManifestSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
    const health = evaluateFeedHealth(manifest, report.knownAt);
    console.log(
      `Feed health: ${health.healthy ? "HEALTHY" : `UNHEALTHY (stale: ${health.staleFeeds.join(",") || "none"}, error: ${health.errorFeeds.join(",") || "none"})`}`,
    );
  }

  if (report.hasErrors) {
    process.exit(1);
  }
}
