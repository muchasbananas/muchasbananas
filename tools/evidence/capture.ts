/**
 * Captures evidence for a country page: fetches every cited source once, archives the exact bytes
 * with their SHA-256, then renders that archived response (not a second live fetch), highlights
 * each quote and screenshots it.
 *
 *   bun tools/evidence/capture.ts AT                  capture all evidence for AT
 *   bun tools/evidence/capture.ts --dump <sourceId>   print a source's visible text (to pick quotes)
 *
 * All or nothing: every file is written to a staging directory first. On any failure the tool
 * exits non-zero and leaves the snapshots, images and rules/evidence/captures.json untouched.
 * Publishing writes content-addressed files, switches the manifest by rename, and deletes old
 * files last, so an interruption never leaves the manifest pointing at a missing or changed file.
 * A source shared by several countries is recaptured for all of them, so no image is ever paired
 * with a snapshot it was not rendered from.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium, type Page } from "playwright";
import {
  type CapturesManifest,
  CapturesManifestSchema,
  type CountryEvidence,
  CountryEvidenceSchema,
  countryRefs,
  type EvidenceRef,
  EvidenceSourceSchema,
  evidenceKey,
  HIDDEN_CLASSES,
  htmlToVisibleText,
  normalizeText,
  quoteInPinpoint,
} from "../../apps/api/src/customs/evidence.ts";

const ROOT = resolve(import.meta.dir, "../..");
const SOURCES_PATH = resolve(ROOT, "rules/evidence/sources.json");
const CAPTURES_PATH = resolve(ROOT, "rules/evidence/captures.json");
const today = new Date().toISOString().slice(0, 10);

const sources = Object.fromEntries(
  Object.entries(
    JSON.parse(readFileSync(SOURCES_PATH, "utf8")).sources as Record<string, unknown>,
  ).map(([id, s]) => [id, EvidenceSourceSchema.parse(s)]),
);

interface HighlightResult {
  ok: boolean;
  error?: string;
  clip?: { x: number; y: number; width: number; height: number };
}

/** Runs in the page. Must match normalizeText() and HIDDEN_CLASSES in evidence.ts. */
function highlightInPage(args: {
  quote: string;
  emphasis: string[];
  hidden: string[];
}): HighlightResult {
  const norm = (s: string) => s.replace(/[   ]/g, " ").replace(/­/g, "").replace(/\s+/g, " ").trim();
  const isHidden = (el: Element | null): boolean => {
    for (let e = el; e; e = e.parentElement) {
      if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(e.tagName)) return true;
      if (args.hidden.some((c) => e.classList.contains(c))) return true;
    }
    return false;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!isHidden(n.parentElement)) nodes.push(n as Text);
  }
  // Concatenate with a virtual space between nodes, collapsing whitespace, keeping a map back.
  let text = "";
  const map: ({ node: number; offset: number } | null)[] = [];
  const push = (ch: string, pos: { node: number; offset: number } | null) => {
    if (/\s/.test(ch)) {
      if (text.length === 0 || text.endsWith(" ")) return;
      text += " ";
      map.push(pos);
      return;
    }
    text += ch;
    map.push(pos);
  };
  nodes.forEach((node, ni) => {
    push(" ", null);
    const data = node.data;
    for (let i = 0; i < data.length; i++) {
      const raw = data[i] ?? "";
      if (raw === "­") continue;
      push(/[   ]/.test(raw) ? " " : raw, { node: ni, offset: i });
    }
  });
  const q = norm(args.quote);
  const start = text.indexOf(q);
  if (start < 0) return { ok: false, error: "quote not found in visible text" };
  const emph = new Array<boolean>(q.length).fill(false);
  for (const e of args.emphasis) {
    const at = q.indexOf(norm(e));
    if (at < 0) return { ok: false, error: `emphasis not in quote: ${e}` };
    for (let i = at; i < at + norm(e).length; i++) emph[i] = true;
  }
  // Runs of characters per node with the same emphasis flag.
  type Run = { node: number; from: number; to: number; emph: boolean };
  const runs: Run[] = [];
  for (let i = 0; i < q.length; i++) {
    const pos = map[start + i];
    if (!pos) continue;
    const last = runs[runs.length - 1];
    if (last && last.node === pos.node && last.to === pos.offset && last.emph === emph[i]) {
      last.to = pos.offset + 1;
    } else if (last && last.node === pos.node && last.emph === emph[i] && pos.offset > last.to) {
      // Collapsed whitespace inside one node: extend over it.
      last.to = pos.offset + 1;
    } else {
      runs.push({ node: pos.node, from: pos.offset, to: pos.offset + 1, emph: !!emph[i] });
    }
  }
  const wrappers: HTMLElement[] = [];
  // Wrap from the end so earlier offsets in the same node stay valid.
  for (const r of [...runs].reverse()) {
    const node = nodes[r.node];
    if (!node) continue;
    const range = document.createRange();
    range.setStart(node, r.from);
    range.setEnd(node, r.to);
    const w = document.createElement(r.emph ? "mark" : "span");
    w.setAttribute("data-evidence", "");
    w.style.background = r.emph ? "#ffd43b" : "#fff3bf";
    w.style.color = "#000";
    if (r.emph) w.style.fontWeight = "700";
    w.style.boxShadow = r.emph ? "0 0 0 1px #f08c00" : "none";
    range.surroundContents(w);
    wrappers.push(w);
  }
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    const pos = getComputedStyle(el).position;
    if (pos === "fixed" || pos === "sticky") el.style.visibility = "hidden";
  }
  wrappers[wrappers.length - 1]?.scrollIntoView({ block: "center" });
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = 0;
  let maxY = 0;
  const add = (r: DOMRect) => {
    if (r.width === 0 && r.height === 0) return;
    minX = Math.min(minX, r.left + scrollX);
    minY = Math.min(minY, r.top + scrollY);
    maxX = Math.max(maxX, r.right + scrollX);
    maxY = Math.max(maxY, r.bottom + scrollY);
  };
  for (const w of wrappers) {
    add(w.getBoundingClientRect());
    const block = w.closest("p, li, td, dd, div");
    const br = block?.getBoundingClientRect();
    if (br && br.height < 900 && br.width < 1300) add(br);
  }
  if (!Number.isFinite(minX)) return { ok: false, error: "highlight has no layout box" };
  const pad = 20;
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  return {
    ok: true,
    clip: {
      x,
      y,
      width: Math.min(document.documentElement.scrollWidth - x, maxX - minX + 2 * pad),
      height: Math.min(1600, maxY - minY + 2 * pad),
    },
  };
}

async function fetchSource(page: Page, id: string) {
  const source = sources[id];
  if (!source) throw new Error(`Unknown source ${id}`);
  // Official sites rate-limit (RIS answers 503, EUR-Lex 429) or answer with a bot challenge
  // (EUR-Lex: HTTP 202 and a JavaScript page that sets a cookie). Wait and fetch again; never
  // archive a challenge page (the versionQuote check would also reject it).
  let res = await page.goto(source.captureUrl, { waitUntil: "load", timeout: 90_000 });
  for (const wait of [10_000, 30_000, 60_000, 120_000]) {
    const status = res?.status() ?? 0;
    if (status !== 202 && (res?.ok() || ![429, 503].includes(status))) break;
    console.log(`  [retry] ${id} HTTP ${status}, waiting ${wait / 1000}s`);
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(wait);
    res = await page.goto(source.captureUrl, { waitUntil: "load", timeout: 90_000 });
  }
  if (!res?.ok() || res.status() === 202) {
    throw new Error(`HTTP ${res?.status()} for ${source.captureUrl}`);
  }
  const body = await res.body();
  return {
    source,
    body,
    contentType: res.headers()["content-type"] ?? "text/html; charset=utf-8",
    visible: htmlToVisibleText(body.toString("utf8")),
    finalUrl: res.url(),
  };
}

async function dump(id: string) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const { visible } = await fetchSource(page, id);
  console.log(visible);
  await browser.close();
}

const CLAIMS_DIR = resolve(ROOT, "rules/evidence/claims");
const loadCountries = (): CountryEvidence[] =>
  readdirSync(CLAIMS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => CountryEvidenceSchema.parse(JSON.parse(readFileSync(join(CLAIMS_DIR, f), "utf8"))));

/** Content-addressed: the snapshot hash is in the name, so a new capture never overwrites a
 * file the current manifest points to (except a re-render of the same snapshot, written by
 * atomic rename). */
const imagePathFor = (key: string, snapshotSha256: string) => {
  const [dir, file] = key.split("--");
  return `apps/web/public/evidence/${dir}/${file}-${snapshotSha256.slice(0, 12)}.png`;
};

/** Writes `to` by rename, so readers see the old file or the complete new one. */
function publishFile(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  const tmp = `${to}.tmp-${process.pid}`;
  writeFileSync(tmp, readFileSync(from));
  renameSync(tmp, to);
}

async function capture(country: string) {
  const docs = loadCountries();
  const doc = docs.find((d) => d.country === country);
  if (!doc) throw new Error(`No rules/evidence/claims/${country}.json`);
  const manifest: CapturesManifest = CapturesManifestSchema.parse(
    existsSync(CAPTURES_PATH)
      ? JSON.parse(readFileSync(CAPTURES_PATH, "utf8"))
      : { snapshots: {}, images: {} },
  );

  // Every source this country cites, with the refs of every country that cites it.
  const touched = new Set(countryRefs(doc, sources).map((ref) => ref.sourceId));
  const refsBySource = new Map<string, Map<string, EvidenceRef>>();
  for (const d of docs) {
    for (const ref of countryRefs(d, sources)) {
      if (!touched.has(ref.sourceId)) continue;
      const bucket = refsBySource.get(ref.sourceId) ?? new Map<string, EvidenceRef>();
      bucket.set(evidenceKey(ref), ref);
      refsBySource.set(ref.sourceId, bucket);
    }
  }

  const staging = mkdtempSync(join(tmpdir(), "evidence-capture-"));
  const staged: { from: string; to: string }[] = [];
  const next: CapturesManifest = { snapshots: {}, images: {} };
  const failures: string[] = [];

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 900 },
      deviceScaleFactor: 1.5,
      locale: "en-GB",
    });
    for (const [sourceId, refs] of refsBySource) {
      const page = await context.newPage();
      try {
        const { source, body, contentType, visible, finalUrl } = await fetchSource(page, sourceId);
        const sha256 = createHash("sha256").update(body).digest("hex");
        const snapshotRel = `rules/evidence/snapshots/${sourceId}-${sha256.slice(0, 16)}.html.gz`;
        const snapshotTmp = join(staging, `${sourceId}.html.gz`);
        writeFileSync(snapshotTmp, gzipSync(body, { level: 9 }));
        staged.push({ from: snapshotTmp, to: resolve(ROOT, snapshotRel) });
        next.snapshots[sourceId] = { path: snapshotRel, sha256, fetchedAt: today, finalUrl };
        if (!visible.includes(normalizeText(source.versionQuote))) {
          failures.push(`${sourceId}: versionQuote not found: "${source.versionQuote}"`);
        }
        console.log(`[fetched] ${sourceId} ${sha256.slice(0, 12)} (${refs.size} quotes)`);

        // Screenshots render the archived bytes: the document request is answered from `body`,
        // so the capture shows exactly the snapshot whose hash and date it is captioned with.
        const documentUrl = new URL(source.captureUrl).href;
        await page.route(
          (url) => url.href === documentUrl,
          (route) => route.fulfill({ status: 200, contentType, body }),
        );
        for (const [key, ref] of refs) {
          if (!visible.includes(normalizeText(ref.quote))) {
            failures.push(`${key}: quote not in archived page text: "${ref.quote.slice(0, 80)}…"`);
            continue;
          }
          if (quoteInPinpoint(visible, ref.pinpoint, ref.quote) !== true) {
            failures.push(`${key}: quote not in the section for pinpoint "${ref.pinpoint}"`);
            continue;
          }
          // Fresh DOM for every quote so earlier highlights never leak into a capture.
          await page.goto(documentUrl, { waitUntil: "load", timeout: 90_000 });
          const result = await page.evaluate(highlightInPage, {
            quote: ref.quote,
            emphasis: ref.emphasis,
            hidden: [...HIDDEN_CLASSES],
          });
          if (!result.ok || !result.clip) {
            failures.push(`${key}: ${result.error}`);
            continue;
          }
          const imageRel = imagePathFor(key, sha256);
          const imageTmp = join(staging, `${key}.png`);
          await page.screenshot({ path: imageTmp, clip: result.clip, fullPage: true });
          staged.push({ from: imageTmp, to: resolve(ROOT, imageRel) });
          next.images[key] = {
            path: imageRel,
            sourceId,
            capturedAt: today,
            snapshotSha256: sha256,
            sha256: createHash("sha256").update(readFileSync(imageTmp)).digest("hex"),
          };
          console.log(`  [captured] ${ref.pinpoint} -> ${imageRel}`);
        }
      } catch (err) {
        failures.push(`${sourceId}: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    rmSync(staging, { recursive: true, force: true });
    console.error(`\n${failures.length} failure(s); nothing was written:\n${failures.join("\n")}`);
    process.exit(1);
  }

  // Publish in three steps, so an interruption at any point leaves a consistent evidence set:
  // 1. write the new files under new names (the current manifest does not reference them);
  // 2. replace the manifest in one rename (the switch);
  // 3. only then delete files the new manifest no longer references.
  for (const { from, to } of staged) publishFile(from, to);
  rmSync(staging, { recursive: true, force: true });

  const previous = [
    ...Object.entries(manifest.snapshots)
      .filter(([id]) => touched.has(id))
      .map(([, snap]) => snap.path),
    ...Object.values(manifest.images)
      .filter((image) => touched.has(image.sourceId))
      .map((image) => image.path),
  ];
  for (const [key, image] of Object.entries(manifest.images)) {
    if (touched.has(image.sourceId)) delete manifest.images[key];
  }
  Object.assign(manifest.snapshots, next.snapshots);
  Object.assign(manifest.images, next.images);
  const sorted = {
    snapshots: Object.fromEntries(Object.entries(manifest.snapshots).sort()),
    images: Object.fromEntries(Object.entries(manifest.images).sort()),
  };
  const tmpManifest = `${CAPTURES_PATH}.tmp-${process.pid}`;
  writeFileSync(tmpManifest, `${JSON.stringify(sorted, null, 2)}\n`);
  renameSync(tmpManifest, CAPTURES_PATH);

  const live = new Set([
    ...Object.values(sorted.snapshots).map((snap) => snap.path),
    ...Object.values(sorted.images).map((image) => image.path),
  ]);
  for (const path of previous) {
    if (!live.has(path)) rmSync(resolve(ROOT, path), { force: true });
  }
  console.log(`\nWrote ${staged.length} files and ${CAPTURES_PATH}`);
}

const args = process.argv.slice(2);
if (args[0] === "--dump" && args[1]) {
  await dump(args[1]);
} else if (args[0] && /^[A-Z]{2}$/.test(args[0])) {
  await capture(args[0]);
} else {
  console.error("Usage: bun tools/evidence/capture.ts <ISO2> | --dump <sourceId>");
  process.exit(2);
}
