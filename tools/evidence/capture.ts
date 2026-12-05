/**
 * Captures evidence for a page (a country page or a compliance guide): fetches every cited source
 * once, archives the exact bytes with their SHA-256, and proves that every quote is in the archived
 * copy: in the build's visible text, in the section its pinpoint names, and in the DOM the evidence
 * viewer (/evidence/view/) highlights it in. Readers see the quote highlighted in that archived
 * copy, rendered on demand.
 *
 *   bun tools/evidence/capture.ts AT                  capture all evidence for the AT page
 *   bun tools/evidence/capture.ts us-fda-eyewear      capture all evidence for a guide
 *   bun tools/evidence/capture.ts AT --screenshots    also store a PNG of every highlighted quote
 *   bun tools/evidence/capture.ts --dump <sourceId>   print a source's visible text (to pick quotes)
 *
 * Screenshots are optional. A source marked `screenshot: true` in rules/evidence/sources.json
 * (one whose archived copy cannot be rendered meaningfully) always gets them; `--screenshots`
 * takes them for every source in the run. A screenshot renders the archived response (not a
 * second live fetch), so it shows exactly the snapshot it is captioned with.
 *
 * All or nothing: every file is written to a staging directory first. On any failure the tool
 * exits non-zero and leaves the snapshots, images and rules/evidence/captures.json untouched.
 * Publishing writes content-addressed files, switches the manifest by rename, and deletes old
 * files last, so an interruption never leaves the manifest pointing at a missing or changed file.
 * A source shared by several pages is recaptured for all of them, so no image is ever paired with
 * a snapshot it was not rendered from.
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
  type Claim,
  CountryEvidenceSchema,
  claimRefs,
  type EvidenceRef,
  EvidenceSourceSchema,
  evidenceKey,
  GuideEvidenceSchema,
  HIDDEN_CLASSES,
  htmlHeadings,
  htmlToVisibleText,
  normalizeText,
  quoteInPinpoint,
} from "../../apps/api/src/customs/evidence.ts";
import { type MarkQuoteArgs, markQuote } from "../../apps/web/src/lib/evidence-highlight.ts";

const ROOT = resolve(import.meta.dir, "../..");
const SOURCES_PATH = resolve(ROOT, "rules/evidence/sources.json");
const CAPTURES_PATH = resolve(ROOT, "rules/evidence/captures.json");
const today = new Date().toISOString().slice(0, 10);

const sources = Object.fromEntries(
  Object.entries(
    JSON.parse(readFileSync(SOURCES_PATH, "utf8")).sources as Record<string, unknown>,
  ).map(([id, s]) => [id, EvidenceSourceSchema.parse(s)]),
);

/**
 * Runs markQuote() in `page` on `html` parsed with DOMParser, exactly as the viewer does, and
 * returns its result. The function is sent as source text, so it runs without bundling.
 */
async function markInViewerDom(page: Page, html: string, args: MarkQuoteArgs) {
  return (await page.evaluate(
    `(() => {
      const markQuote = ${markQuote.toString()};
      const doc = new DOMParser().parseFromString(${JSON.stringify(html)}, "text/html");
      return markQuote(doc, ${JSON.stringify(args)});
    })()`,
  )) as ReturnType<typeof markQuote>;
}

/** Runs in the page after markQuote(): the screenshot clip around the marks and their blocks. */
function clipAroundMarks() {
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    const pos = getComputedStyle(el).position;
    if (pos === "fixed" || pos === "sticky") el.style.visibility = "hidden";
  }
  const marks = [...document.querySelectorAll<HTMLElement>("mark[data-evidence]")];
  marks[marks.length - 1]?.scrollIntoView({ block: "center" });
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
  for (const w of marks) {
    add(w.getBoundingClientRect());
    const block = w.closest("p, li, td, dd, div");
    const br = block?.getBoundingClientRect();
    if (br && br.height < 900 && br.width < 1300) add(br);
  }
  if (!Number.isFinite(minX)) return null;
  const pad = 20;
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  return {
    x,
    y,
    width: Math.min(document.documentElement.scrollWidth - x, maxX - minX + 2 * pad),
    height: Math.min(1600, maxY - minY + 2 * pad),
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
  const html = body.toString("utf8");
  return {
    source,
    body,
    contentType: res.headers()["content-type"] ?? "text/html; charset=utf-8",
    visible: htmlToVisibleText(html),
    headings: htmlHeadings(html),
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

/** A page with claim-level evidence: a country (its ISO2) or a guide (its slug). */
interface EvidencedPage {
  id: string;
  claims: Record<string, Claim>;
}

const readDir = (rel: string) => {
  const dir = resolve(ROOT, rel);
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as unknown)
    : [];
};
const loadPages = (): EvidencedPage[] => [
  ...readDir("rules/evidence/claims").map((json) => {
    const doc = CountryEvidenceSchema.parse(json);
    return { id: doc.country, claims: doc.claims };
  }),
  ...readDir("rules/evidence/guides").map((json) => {
    const doc = GuideEvidenceSchema.parse(json);
    return { id: doc.slug, claims: doc.claims };
  }),
];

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

async function capture(pageId: string, allScreenshots: boolean) {
  const docs = loadPages();
  const doc = docs.find((d) => d.id === pageId);
  if (!doc) {
    throw new Error(`No rules/evidence/claims/${pageId}.json or guide with slug ${pageId}`);
  }
  const manifest: CapturesManifest = CapturesManifestSchema.parse(
    existsSync(CAPTURES_PATH)
      ? JSON.parse(readFileSync(CAPTURES_PATH, "utf8"))
      : { snapshots: {}, images: {} },
  );

  // Every source this page cites, with the refs of every page that cites it.
  const touched = new Set(claimRefs(doc.claims, sources).map((ref) => ref.sourceId));
  const refsBySource = new Map<string, Map<string, EvidenceRef>>();
  for (const d of docs) {
    for (const ref of claimRefs(d.claims, sources)) {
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
      const viewerPage = await context.newPage();
      try {
        const { source, body, contentType, visible, headings, finalUrl } = await fetchSource(
          page,
          sourceId,
        );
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

        const html = body.toString("utf8");
        const screenshots = allScreenshots || source.screenshot;
        // Screenshots render the archived bytes: the document request is answered from `body`,
        // so the capture shows exactly the snapshot whose hash and date it is captioned with.
        const documentUrl = new URL(source.captureUrl).href;
        if (screenshots) {
          await page.route(
            (url) => url.href === documentUrl,
            (route) => route.fulfill({ status: 200, contentType, body }),
          );
        }
        for (const [key, ref] of refs) {
          if (!visible.includes(normalizeText(ref.quote))) {
            failures.push(`${key}: quote not in archived page text: "${ref.quote.slice(0, 80)}…"`);
            continue;
          }
          if (quoteInPinpoint(visible, ref.pinpoint, ref.quote, headings) !== true) {
            failures.push(`${key}: quote not in the section for pinpoint "${ref.pinpoint}"`);
            continue;
          }
          const args: MarkQuoteArgs = {
            quote: ref.quote,
            emphasis: ref.emphasis,
            hidden: [...HIDDEN_CLASSES],
          };
          const inViewer = await markInViewerDom(viewerPage, html, args);
          if (!inViewer.ok) {
            failures.push(`${key}: the viewer cannot highlight it: ${inViewer.error}`);
            continue;
          }
          if (!screenshots) {
            console.log(`  [verified] ${ref.pinpoint}`);
            continue;
          }
          // Fresh DOM for every quote so earlier highlights never leak into a capture.
          await page.goto(documentUrl, { waitUntil: "load", timeout: 90_000 });
          const marked = (await page.evaluate(
            `(${markQuote.toString()})(document, ${JSON.stringify(args)})`,
          )) as ReturnType<typeof markQuote>;
          const clip = marked.ok ? await page.evaluate(clipAroundMarks) : null;
          if (!clip) {
            failures.push(`${key}: ${marked.error ?? "highlight has no layout box"}`);
            continue;
          }
          const imageRel = imagePathFor(key, sha256);
          const imageTmp = join(staging, `${key}.png`);
          await page.screenshot({ path: imageTmp, clip, fullPage: true });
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
        await viewerPage.close();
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
const page = args.find((a) => /^(?:[A-Z]{2}|[a-z0-9]+(?:-[a-z0-9]+)*)$/.test(a));
const unknown = args.filter((a) => a !== page && a !== "--screenshots");
if (args[0] === "--dump" && args[1]) {
  await dump(args[1]);
} else if (page && unknown.length === 0) {
  await capture(page, args.includes("--screenshots"));
} else {
  console.error(
    "Usage: bun tools/evidence/capture.ts <ISO2 | guide slug> [--screenshots] | --dump <sourceId>",
  );
  process.exit(2);
}
