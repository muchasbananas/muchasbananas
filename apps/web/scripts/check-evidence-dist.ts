/**
 * Runs after `astro build`: proves the built site serves every quote's evidence where the viewer
 * looks for it, and fits Cloudflare Workers static-asset limits. Fails the build otherwise.
 *
 * - every source index the viewer reads (/evidence/sources/<id>.json) is built and equals
 *   sourceIndex() of the current data;
 * - every archived snapshot is built at archivePath(sha256), byte for byte the committed file,
 *   and decompresses to the bytes its SHA-256 names;
 * - every viewer link in a built page names a quote in its source's index;
 * - no file exceeds 25 MiB and the site has at most 20,000 files.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import capturesJson from "../../../rules/evidence/captures.json" with { type: "json" };
import sourcesJson from "../../../rules/evidence/sources.json" with { type: "json" };
import {
  archivePath,
  CalculationEvidenceSchema,
  CapturesManifestSchema,
  CountryEvidenceSchema,
  type EvidenceDoc,
  EvidenceSourceSchema,
  GuideEvidenceSchema,
  type SourceIndex,
  servedEvidence,
  sourceIndex,
  sourceIndexPath,
  TariffEvidenceSchema,
} from "../../api/src/customs/evidence.ts";

const ROOT = resolve(import.meta.dir, "../../..");
const DIST = resolve(import.meta.dir, "../dist");
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 20_000;

const sources = Object.fromEntries(
  Object.entries(sourcesJson.sources).map(([id, s]) => [id, EvidenceSourceSchema.parse(s)]),
);
const captures = CapturesManifestSchema.parse(capturesJson);
const readDocs = (dir: string) =>
  readdirSync(resolve(ROOT, dir))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(ROOT, dir, f), "utf8")));
const docs: EvidenceDoc[] = [
  ...readDocs("rules/evidence/claims").map((j) => CountryEvidenceSchema.parse(j)),
  ...readDocs("rules/goods-rates").map((j) => CountryEvidenceSchema.parse(j)),
  ...readDocs("rules/evidence/tariffs").map((j) => TariffEvidenceSchema.parse(j)),
  ...readDocs("rules/evidence/guides").map((j) => GuideEvidenceSchema.parse(j)),
  ...readDocs("rules/evidence/calculation").map((j) => CalculationEvidenceSchema.parse(j)),
];
const served = servedEvidence(docs, sources, captures);

const problems: string[] = [];
const distFile = (urlPath: string) => join(DIST, decodeURIComponent(urlPath));
const read = (urlPath: string): Buffer | null => {
  try {
    return readFileSync(distFile(urlPath));
  } catch {
    problems.push(`not built: ${urlPath}`);
    return null;
  }
};

read("/evidence/view/index.html");
const indexes = new Map<string, SourceIndex>();
let archiveBytes = 0;
for (const [id, entry] of Object.entries(served)) {
  const json = read(sourceIndexPath(id));
  if (json) {
    const built = JSON.parse(json.toString("utf8")) as SourceIndex;
    if (JSON.stringify(built) !== JSON.stringify(sourceIndex(entry))) {
      problems.push(`${sourceIndexPath(id)} differs from the current evidence data`);
    }
    indexes.set(id, built);
  }
  const href = archivePath(entry.snapshot.sha256, entry.source.format);
  const gz = read(href);
  if (!gz) continue;
  archiveBytes += gz.length;
  if (!gz.equals(readFileSync(resolve(ROOT, entry.snapshot.path)))) {
    problems.push(`${href} is not the committed ${entry.snapshot.path}`);
  }
  if (entry.source.screenshot) {
    for (const key of Object.keys(entry.refs)) {
      const img = captures.images[key];
      if (!img) {
        problems.push(`${key}: source requires screenshot but captures.images has none`);
      } else {
        read(img.path.replace(/^apps\/web\/public/, ""));
      }
    }
  }
  let page: Buffer;
  try {
    page = gunzipSync(gz);
  } catch (err) {
    problems.push(`${href} is not a valid gzip: ${err instanceof Error ? err.message : err}`);
    continue;
  }
  const sha = createHash("sha256").update(page).digest("hex");
  if (sha !== entry.snapshot.sha256) problems.push(`${href} decompresses to SHA-256 ${sha}`);
}

const files: string[] = [];
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(DIST);
let viewerLinks = 0;
for (const f of files) {
  const size = statSync(f).size;
  if (size > MAX_FILE_BYTES) problems.push(`${f}: ${size} bytes exceeds the 25 MiB asset limit`);
  if (!f.endsWith(".html")) continue;
  for (const [, key] of readFileSync(f, "utf8").matchAll(/\/evidence\/view\/\?ref=([^"&<\s]+)/g)) {
    viewerLinks++;
    const sourceId = /^([a-z0-9-]+)--[0-9a-f]{14}$/.exec(key ?? "")?.[1] ?? "";
    if (!indexes.get(sourceId)?.refs[key ?? ""]) {
      problems.push(`${f}: viewer link ${key} names no served quote`);
    }
  }
}
if (files.length > MAX_FILES) problems.push(`${files.length} files exceeds ${MAX_FILES}`);

if (problems.length > 0) {
  console.error(`Evidence is not served as the viewer expects:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log(
  `Evidence served: ${Object.keys(served).length} sources, ${archiveBytes} bytes of archives, ` +
    `${viewerLinks} viewer links, ${files.length} files.`,
);
