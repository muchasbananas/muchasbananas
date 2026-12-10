/**
 * Captures evidence for a page (country pages, goods-rate pages, or compliance guides): fetches
 * every cited source once, archives the exact bytes with their SHA-256, and proves that every quote
 * is in the archived copy: in the build's visible text, in the section its pinpoint names, and in
 * the DOM the evidence viewer (/evidence/view/) highlights it in. Readers see the quote highlighted
 * in that archived copy, rendered on demand.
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
  CalculationEvidenceSchema,
  type CapturesManifest,
  CapturesManifestSchema,
  type Claim,
  CountryEvidenceSchema,
  claimRefs,
  type EvidenceRef,
  type EvidenceSource,
  EvidenceSourceSchema,
  evidenceKey,
  GuideEvidenceSchema,
  HIDDEN_CLASSES,
  HIDDEN_STYLE,
  htmlHeadings,
  htmlToVisibleText,
  normalizeText,
  quoteInPinpoint,
  snapshotPath,
  TariffEvidenceSchema,
} from "../../apps/api/src/customs/evidence.ts";
import { type MarkQuoteArgs, markQuote } from "../../apps/web/src/lib/evidence-highlight.ts";
import { type PdfHighlightRect, pdfQuotePage, pdfQuoteRects, pdfText } from "./pdf-text.ts";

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

const ASIDE = process.env.ASIDE_BIN ?? `${process.env.HOME}/.local/bin/aside`;

/**
 * Fetches a page through a real browser session (the Aside browser), for sites that refuse
 * automated clients. Archives the DOM the browser rendered: that is the text a reader saw. It
 * waits until the page's text shows `versionQuote` (the page date the archive must prove), not
 * for a fixed time, so a slow page is not archived half-rendered.
 */
function fetchViaBrowser(url: string, versionQuote: string) {
  const script = `const ev = await openTab(${JSON.stringify(url)});
await ev.waitForFunction((q) => {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const parts = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (!["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(n.parentElement?.tagName ?? "")) parts.push(n.nodeValue);
  }
  return parts.join(" ").replace(/[\\s\\u00a0]+/g, " ").includes(q);
}, ${JSON.stringify(normalizeText(versionQuote))}, { timeout: 90000 });
const evHtml = await ev.content();
console.log("<<<EVIDENCE " + ev.url() + " " + Buffer.from(evHtml, "utf8").toString("base64") + " EVIDENCE>>>");
await closeTab(ev);`;
  const run = Bun.spawnSync([ASIDE, "repl", script], { stdout: "pipe", stderr: "pipe" });
  const out = run.stdout.toString();
  const m = /<<<EVIDENCE (\S+) ([A-Za-z0-9+/=]+) EVIDENCE>>>/.exec(out);
  if (run.exitCode !== 0 || !m?.[1] || !m[2]) {
    throw new Error(
      `browser fetch failed for ${url}: ${out.slice(0, 300)} ${run.stderr.toString()}`,
    );
  }
  const body = Buffer.from(m[2], "base64");
  if (
    /<title>[^<]*(?:Just a moment|Attention Required|page not found|לא נמצא)/i.test(
      body.toString("utf8"),
    )
  ) {
    throw new Error(`browser fetch of ${url} returned a challenge or error page`);
  }
  return { body, finalUrl: m[1] };
}

async function fetchSource(page: Page, id: string) {
  const source = sources[id];
  if (!source) throw new Error(`Unknown source ${id}`);
  if (source.format === "pdf") {
    const res = await fetch(source.captureUrl, {
      headers: { "user-agent": await page.evaluate(() => navigator.userAgent) },
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${source.captureUrl}`);
    const body = Buffer.from(await res.arrayBuffer());
    const finalUrl = /[?&]X-Amz-/.test(res.url) ? source.captureUrl : res.url;
    return {
      source,
      body,
      contentType: res.headers.get("content-type") ?? "application/pdf",
      visible: await pdfText(body),
      finalUrl,
    };
  }
  if (source.fetchedVia === "browser") {
    const { body, finalUrl } = fetchViaBrowser(source.captureUrl, source.versionQuote);
    return {
      source,
      body,
      contentType: "text/html; charset=utf-8",
      visible: htmlToVisibleText(body.toString("utf8")),
      finalUrl,
    };
  }
  // Official sites rate-limit (RIS answers 503, EUR-Lex 429) or answer with a bot challenge
  // (EUR-Lex: HTTP 202 and a JavaScript page that sets a cookie). Wait and fetch again; never
  // archive a challenge page (the versionQuote check would also reject it).
  // A framed document (TARIC measures): the page loads it with a session token in its URL.
  const frameUrl = source.frameUrl;
  const framed = frameUrl
    ? page
        .waitForResponse((r) => r.url().startsWith(frameUrl) && r.ok(), { timeout: 120_000 })
        .catch(() => null)
    : null;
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
  // Archive the frame's own response, not the outer page.
  if (framed) {
    const frame = await framed;
    if (!frame) throw new Error(`frame ${frameUrl} did not load for ${source.captureUrl}`);
    const frameBody = await frame.body();
    const frameHtml = frameBody.toString("utf8");
    return {
      source,
      body: frameBody,
      contentType: frame.headers()["content-type"] ?? "text/html; charset=utf-8",
      visible: htmlToVisibleText(frameHtml),
      headings: htmlHeadings(frameHtml),
      finalUrl: frame.url(),
    };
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

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const PDFJS_BUILD = resolve(import.meta.dir, "node_modules/pdfjs-dist/build");

/**
 * Renders the cited page of the archived PDF onto a canvas via pdf.js and overlays translucent
 * highlight marks over the exact PDF text bounding boxes that match `ref.quote`, then returns the
 * crop box around those marks.
 */
async function renderHighlightedPdfPage(
  page: Page,
  source: EvidenceSource,
  body: Buffer,
  ref: EvidenceRef,
  sha256: string,
  visible: string,
): Promise<{ x: number; y: number; width: number; height: number } | null> {
  const pageNum = pdfQuotePage(visible, ref.pinpoint, ref.quote, source.jurisdiction);
  if (!pageNum) return null;
  const scale = 2;
  const located = await pdfQuoteRects(
    body,
    pageNum,
    ref.quote,
    ref.emphasis,
    scale,
    ref.pinpoint,
    visible,
    source.jurisdiction,
  );
  if (!located) return null;

  const pdfJs = readFileSync(join(PDFJS_BUILD, "pdf.min.mjs"));
  const pdfWorker = readFileSync(join(PDFJS_BUILD, "pdf.worker.min.mjs"));
  const caption = `Archived PDF page ${pageNum} of ${source.captureUrl}, fetched ${today}, SHA-256 ${sha256}.`;
  const overlayHtml = located.rects
    .map(
      (r: PdfHighlightRect) =>
        `<mark data-evidence="${r.emphasis ? "emphasis" : "quote"}" style="position:absolute;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;background:${r.emphasis ? "rgba(255,167,38,0.45)" : "rgba(255,235,59,0.38)"};border-radius:2px;pointer-events:none;display:block"></mark>`,
    )
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#fff">
<div style="font:600 13px system-ui;padding:12px 16px;background:#f1f3f5;border-bottom:1px solid #ccc">${escapeHtml(caption)}</div>
<div style="position:relative;margin:16px;width:${Math.ceil(located.pageWidth)}px;height:${Math.ceil(located.pageHeight)}px">
  <canvas id="pdf-canvas" width="${Math.ceil(located.pageWidth)}" height="${Math.ceil(located.pageHeight)}" style="display:block"></canvas>
  ${overlayHtml}
</div>
<script type="module">
import * as pdfjsLib from "/pdf.min.mjs";
pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
const pdf = await pdfjsLib.getDocument("/doc.pdf").promise;
const pdfPage = await pdf.getPage(${pageNum});
const viewport = pdfPage.getViewport({ scale: ${scale} });
const canvas = document.getElementById("pdf-canvas");
canvas.width = Math.ceil(viewport.width);
canvas.height = Math.ceil(viewport.height);
await pdfPage.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
window.__pdfDone = true;
</script></body></html>`;

  const origin = "https://pdf-render.local";
  const handler = (route: import("playwright").Route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/index.html") {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    }
    if (pathname === "/pdf.min.mjs") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: pdfJs,
      });
    }
    if (pathname === "/pdf.worker.min.mjs") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: pdfWorker,
      });
    }
    if (pathname === "/doc.pdf") {
      return route.fulfill({ status: 200, contentType: "application/pdf", body });
    }
    return route.abort();
  };
  await page.route(`${origin}/**`, handler);
  try {
    await page.setViewportSize({
      width: Math.max(1200, Math.ceil(located.pageWidth) + 32),
      height: Math.ceil(located.pageHeight) + 96,
    });
    await page.goto(`${origin}/index.html`, { waitUntil: "load", timeout: 90_000 });
    await page.waitForFunction(() => (window as { __pdfDone?: boolean }).__pdfDone === true, {
      timeout: 60_000,
    });
    return await page.evaluate(clipAroundMarks);
  } finally {
    await page.unroute(`${origin}/**`, handler);
  }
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
  ...readDir("rules/goods-rates").map((json) => {
    const doc = CountryEvidenceSchema.parse(json);
    return { id: doc.country, claims: doc.claims };
  }),
  ...readDir("rules/evidence/guides").map((json) => {
    const doc = GuideEvidenceSchema.parse(json);
    return { id: doc.slug, claims: doc.claims };
  }),
  ...readDir("rules/evidence/tariffs").map((json) => {
    const doc = TariffEvidenceSchema.parse(json);
    return { id: doc.jurisdiction, claims: doc.claims };
  }),
  ...readDir("rules/evidence/calculation").map((json) => {
    const doc = CalculationEvidenceSchema.parse(json);
    return { id: doc.jurisdiction, claims: doc.claims };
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

async function capture(pageId: string, allScreenshots: boolean, onlySource?: string) {
  const docs = loadPages();
  const mine = docs.filter((d) => d.id === pageId);
  if (mine.length === 0) {
    throw new Error(
      `No rules/evidence/claims/${pageId}.json, rules/goods-rates/${pageId}.json, or guide with slug ${pageId}`,
    );
  }
  const manifest: CapturesManifest = CapturesManifestSchema.parse(
    existsSync(CAPTURES_PATH)
      ? JSON.parse(readFileSync(CAPTURES_PATH, "utf8"))
      : { snapshots: {}, images: {} },
  );

  // Every source this page cites (or just `onlySource`), with the refs of every page that cites it.
  const touched = new Set(
    mine
      .flatMap((doc) => claimRefs(doc.claims, sources))
      .map((ref) => ref.sourceId)
      .filter((id) => !onlySource || id === onlySource),
  );
  if (onlySource && !touched.has(onlySource)) {
    throw new Error(`${pageId} does not cite source ${onlySource}`);
  }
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
    const contextOptions = {
      viewport: { width: 1200, height: 900 },
      deviceScaleFactor: 1.5,
      locale: "en-GB",
    };
    const context = await browser.newContext(contextOptions);
    // A browser-archived page is the DOM after its scripts ran; running them again offline
    // would rebuild or blank it, so its screenshots render it as archived.
    const staticContext = await browser.newContext({ ...contextOptions, javaScriptEnabled: false });
    for (const [sourceId, refs] of refsBySource) {
      const page = await (sources[sourceId]?.fetchedVia === "browser"
        ? staticContext
        : context
      ).newPage();
      const viewerPage = await context.newPage();
      try {
        const { source, body, contentType, visible, finalUrl } = await fetchSource(page, sourceId);
        const sha256 = createHash("sha256").update(body).digest("hex");
        const snapshotRel = snapshotPath(source, sha256);
        const snapshotTmp = join(staging, `${sourceId}.${source.format}.gz`);
        writeFileSync(snapshotTmp, gzipSync(body, { level: 9 }));
        staged.push({ from: snapshotTmp, to: resolve(ROOT, snapshotRel) });
        next.snapshots[sourceId] = { path: snapshotRel, sha256, fetchedAt: today, finalUrl };
        if (source.versionQuote && !visible.includes(normalizeText(source.versionQuote))) {
          failures.push(`${sourceId}: versionQuote not found: "${source.versionQuote}"`);
        }
        if (source.versionInUrl && !finalUrl.includes(source.versionInUrl)) {
          failures.push(
            `${sourceId}: versionInUrl not in the archived URL: "${source.versionInUrl}"`,
          );
        }
        console.log(`[fetched] ${sourceId} ${sha256.slice(0, 12)} (${refs.size} quotes)`);

        const html = source.format === "pdf" ? undefined : body.toString("utf8");
        const screenshots = allScreenshots || source.screenshot;
        // Screenshots render the archived bytes: the document request is answered from `body`,
        // so the capture shows exactly the snapshot whose hash and date it is captioned with.
        const documentUrl = new URL(source.captureUrl).href;
        if (screenshots && source.format !== "pdf") {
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
          if (
            quoteInPinpoint(visible, ref.pinpoint, ref.quote, html, source.jurisdiction) !== true
          ) {
            failures.push(`${key}: quote not in the section for pinpoint "${ref.pinpoint}"`);
            continue;
          }
          const args: MarkQuoteArgs = {
            quote: ref.quote,
            emphasis: ref.emphasis,
            hidden: [...HIDDEN_CLASSES],
            hiddenStyle: HIDDEN_STYLE.source,
          };
          if (html !== undefined) {
            const inViewer = await markInViewerDom(viewerPage, html, args);
            if (!inViewer.ok) {
              failures.push(`${key}: the viewer cannot highlight it: ${inViewer.error}`);
              continue;
            }
          }
          if (!screenshots) {
            console.log(`  [verified] ${ref.pinpoint}`);
            continue;
          }
          // Fresh DOM for every quote so earlier highlights never leak into a capture.
          let clip: { x: number; y: number; width: number; height: number } | null;
          if (source.format === "pdf") {
            clip = await renderHighlightedPdfPage(page, source, body, ref, sha256, visible);
            if (!clip) {
              failures.push(`${key}: could not locate quote bounding boxes on PDF page`);
              continue;
            }
          } else {
            await page.goto(documentUrl, { waitUntil: "load", timeout: 90_000 });
            // A full-page screenshot widens the viewport to the page's width, which moves
            // right-aligned (Hebrew) text that overflows sideways; widen first so the clip
            // measured below is where the text is painted.
            for (let i = 0; i < 3; i++) {
              const wide = await page.evaluate(() => document.documentElement.scrollWidth);
              const view = page.viewportSize();
              if (!view || wide <= view.width) break;
              await page.setViewportSize({ width: wide, height: view.height });
            }
            const marked = (await page.evaluate(
              `(${markQuote.toString()})(document, ${JSON.stringify(args)})`,
            )) as ReturnType<typeof markQuote>;
            clip = marked.ok ? await page.evaluate(clipAroundMarks) : null;
            if (!clip) {
              failures.push(`${key}: ${marked.error ?? "highlight has no layout box"}`);
              continue;
            }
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
const sourceIdx = args.indexOf("--source");
const onlySource = sourceIdx >= 0 ? args[sourceIdx + 1] : undefined;
const page = args.find(
  (a, idx) =>
    (sourceIdx < 0 || idx !== sourceIdx + 1) && /^(?:[A-Z]{2}|[a-z0-9]+(?:-[a-z0-9]+)*)$/.test(a),
);
const unknown = args.filter(
  (a, idx) =>
    a !== page &&
    a !== "--screenshots" &&
    a !== "--source" &&
    (sourceIdx < 0 || idx !== sourceIdx + 1),
);
if (args[0] === "--dump" && args[1]) {
  await dump(args[1]);
} else if (page && unknown.length === 0 && (sourceIdx < 0 || Boolean(onlySource))) {
  await capture(page, args.includes("--screenshots"), onlySource);
} else {
  console.error(
    "Usage: bun tools/evidence/capture.ts <ISO2 | guide slug> [--screenshots] [--source <sourceId>] | --dump <sourceId>",
  );
  process.exit(2);
}
