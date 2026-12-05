/**
 * Captures evidence for a country page or a tariff jurisdiction: fetches every cited source once,
 * archives the exact bytes
 * with their SHA-256, and proves that every quote is in the archived copy: in the build's visible
 * text, in the section its pinpoint names, and in the DOM the evidence viewer (/evidence/view/)
 * highlights it in. Readers see the quote highlighted in that archived copy, rendered on demand.
 *
 *   bun tools/evidence/capture.ts AT                  capture all evidence for AT
 *   bun tools/evidence/capture.ts AT --screenshots    also store a PNG of every highlighted quote
 *   bun tools/evidence/capture.ts --tariff US         capture all evidence for the US tariff
 *   bun tools/evidence/capture.ts --dump <sourceId>   print a source's text (to pick quotes)
 *
 * Formats (`format` in sources.json): HTML is archived and rendered as served. A frame (TARIC
 * measures, `frameUrl`) is archived from the response its parent page loads. JSON is archived as
 * served and shown as text (jsonAsHtml). A PDF is archived as served and read through its text
 * layer (pdf-text.ts); the viewer cannot render it, so PDF sources keep a screenshot of that text
 * around each quote.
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
  archivedText,
  type CapturesManifest,
  CapturesManifestSchema,
  CountryEvidenceSchema,
  countryRefs,
  type EvidenceDoc,
  type EvidenceRef,
  type EvidenceSource,
  EvidenceSourceSchema,
  evidenceKey,
  HIDDEN_CLASSES,
  normalizeText,
  pinpointSpans,
  quoteInPinpoint,
  snapshotPath,
  TariffEvidenceSchema,
} from "../../apps/api/src/customs/evidence.ts";
import {
  jsonAsHtml,
  type MarkQuoteArgs,
  markQuote,
} from "../../apps/web/src/lib/evidence-highlight.ts";
import { pdfText } from "./pdf-text.ts";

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
  // TARIC sometimes never loads the frame; a fresh attempt does.
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchOnce(page, id);
    } catch (e) {
      if (attempt >= 3 || !sources[id]?.frameUrl) throw e;
      console.log(`  [retry] ${id}: ${(e as Error).message.split("\n")[0]}`);
      await page.goto("about:blank");
    }
  }
}

async function fetchOnce(page: Page, id: string) {
  const source = sources[id];
  if (!source) throw new Error(`Unknown source ${id}`);
  if (source.format !== "html") {
    // JSON exports and PDFs: the bytes as served, fetched without a browser rendering them.
    // (Bun's fetch: the USITC API redirects to a relative Location Playwright's client rejects.)
    const res = await fetch(source.captureUrl, {
      headers: { "user-agent": await page.evaluate(() => navigator.userAgent) },
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${source.captureUrl}`);
    const body = Buffer.from(await res.arrayBuffer());
    const visible =
      source.format === "pdf" ? await pdfText(body) : archivedText("json", body.toString("utf8"));
    const contentType = res.headers.get("content-type") ?? "";
    return { source, body, contentType, visible, finalUrl: res.url };
  }
  // A frame (TARIC measures) is loaded by its parent page with a session token in its URL: open
  // the parent and archive the frame's own response.
  const frame = source.frameUrl
    ? page.waitForResponse(
        // A redirect (HTTP 302) is not the frame: wait for the response it leads to.
        (r) => r.url().startsWith(source.frameUrl ?? "") && (r.status() < 300 || r.status() >= 400),
        { timeout: 90_000 },
      )
    : null;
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
  if (frame) res = await frame;
  if (!res?.ok() || res.status() === 202) {
    throw new Error(`HTTP ${res?.status()} for ${source.captureUrl}`);
  }
  const body = await res.body();
  return {
    source,
    body,
    contentType: res.headers()["content-type"] ?? "text/html; charset=utf-8",
    visible: archivedText("html", body.toString("utf8")),
    finalUrl: res.url(),
  };
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * For a PDF source's screenshot: the text layer the checks read, around `ref`'s quote inside its
 * pinpoint, headed with the archive it comes from.
 */
function pdfExcerptPage(
  source: EvidenceSource,
  visible: string,
  ref: EvidenceRef,
  sha256: string,
): string {
  const q = normalizeText(ref.quote);
  let at = 0;
  for (const [s, e] of pinpointSpans(visible, ref.pinpoint) ?? []) {
    const i = visible.slice(s, e).indexOf(q);
    if (i >= 0) {
      at = s + i;
      break;
    }
  }
  const from = Math.max(0, at - 600);
  const to = Math.min(visible.length, at + q.length + 600);
  const caption = `Text layer of the archived PDF ${source.captureUrl}, fetched ${today}, SHA-256 ${sha256}; characters ${from} to ${to} of ${visible.length}.`;
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#fff">
<div style="font:600 13px system-ui;padding:12px 16px;background:#f1f3f5;border-bottom:1px solid #ccc">${escapeHtml(caption)}</div>
<p style="font:13px/1.6 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:0;padding:16px;max-width:1100px">${from > 0 ? "… " : ""}${escapeHtml(visible.slice(from, to))}${to < visible.length ? " …" : ""}</p></body></html>`;
}

async function dump(ids: string[]) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const id of ids) {
    const { visible, finalUrl } = await fetchSource(page, id);
    if (ids.length > 1) console.log(`=== ${id} ${finalUrl}`);
    console.log(visible);
  }
  await browser.close();
}

const readDir = (dir: string): unknown[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")))
    : [];
/** Every evidence document, keyed "AT" for a country page and "tariff:US" for a tariff. */
const loadDocs = (): Map<string, EvidenceDoc> =>
  new Map<string, EvidenceDoc>([
    ...readDir(resolve(ROOT, "rules/evidence/claims")).map((j) => {
      const d = CountryEvidenceSchema.parse(j);
      return [d.country, d] as const;
    }),
    ...readDir(resolve(ROOT, "rules/evidence/tariffs")).map((j) => {
      const d = TariffEvidenceSchema.parse(j);
      return [`tariff:${d.jurisdiction}`, d] as const;
    }),
  ]);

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

async function capture(docKey: string, allScreenshots: boolean) {
  const docs = loadDocs();
  const doc = docs.get(docKey);
  if (!doc) throw new Error(`No evidence document ${docKey}`);
  const manifest: CapturesManifest = CapturesManifestSchema.parse(
    existsSync(CAPTURES_PATH)
      ? JSON.parse(readFileSync(CAPTURES_PATH, "utf8"))
      : { snapshots: {}, images: {} },
  );

  // Every source this country cites, with the refs of every country that cites it.
  const touched = new Set(countryRefs(doc, sources).map((ref) => ref.sourceId));
  const refsBySource = new Map<string, Map<string, EvidenceRef>>();
  for (const d of docs.values()) {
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
      const viewerPage = await context.newPage();
      try {
        const { source, body, contentType, visible, finalUrl } = await fetchSource(page, sourceId);
        const sha256 = createHash("sha256").update(body).digest("hex");
        const snapshotRel = snapshotPath(source, sha256);
        const snapshotTmp = join(staging, snapshotRel.split("/").pop() ?? sourceId);
        writeFileSync(snapshotTmp, gzipSync(body, { level: 9 }));
        staged.push({ from: snapshotTmp, to: resolve(ROOT, snapshotRel) });
        next.snapshots[sourceId] = { path: snapshotRel, sha256, fetchedAt: today, finalUrl };
        if (source.versionQuote && !visible.includes(normalizeText(source.versionQuote))) {
          failures.push(`${sourceId}: versionQuote not found: "${source.versionQuote}"`);
        }
        if (source.versionInUrl && !finalUrl.includes(source.versionInUrl)) {
          failures.push(`${sourceId}: versionInUrl "${source.versionInUrl}" not in ${finalUrl}`);
        }
        console.log(`[fetched] ${sourceId} ${sha256.slice(0, 12)} (${refs.size} quotes)`);

        // What the viewer parses: the HTML as served, or the JSON as text. PDFs it cannot show.
        const html =
          source.format === "json"
            ? jsonAsHtml(body.toString("utf8"))
            : source.format === "html"
              ? body.toString("utf8")
              : null;
        const screenshots = allScreenshots || source.screenshot || source.format === "pdf";
        // Screenshots render the archived bytes: the document request is answered from `body`,
        // so the capture shows exactly the snapshot whose hash and date it is captioned with.
        const documentUrl = new URL(source.frameUrl ? finalUrl : source.captureUrl).href;
        if (screenshots && source.format === "html") {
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
          if (quoteInPinpoint(visible, ref.pinpoint, ref.quote) !== true) {
            failures.push(`${key}: quote not in the section for pinpoint "${ref.pinpoint}"`);
            continue;
          }
          const args: MarkQuoteArgs = {
            quote: ref.quote,
            emphasis: ref.emphasis,
            hidden: [...HIDDEN_CLASSES],
          };
          const inViewer = html === null ? null : await markInViewerDom(viewerPage, html, args);
          if (inViewer && !inViewer.ok) {
            failures.push(`${key}: the viewer cannot highlight it: ${inViewer.error}`);
            continue;
          }
          if (!screenshots) {
            console.log(`  [verified] ${ref.pinpoint}`);
            continue;
          }
          // Fresh DOM for every quote so earlier highlights never leak into a capture.
          if (source.format === "html") {
            await page.goto(documentUrl, { waitUntil: "load", timeout: 90_000 });
          } else if (source.format === "json") {
            await page.setContent(html ?? "");
          } else {
            await page.setContent(pdfExcerptPage(source, visible, ref, sha256));
          }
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
const tariff = args[0] === "--tariff" ? args[1] : undefined;
const country = tariff ? undefined : args.find((a) => /^[A-Z]{2}$/.test(a));
const unknown = args.filter(
  (a) => a !== country && a !== "--screenshots" && a !== "--tariff" && a !== tariff,
);
if (args[0] === "--dump" && args[1]) {
  await dump(args.slice(1));
} else if (tariff && /^[A-Z]{2}$/.test(tariff) && unknown.length === 0) {
  await capture(`tariff:${tariff}`, args.includes("--screenshots"));
} else if (country && unknown.length === 0) {
  await capture(country, args.includes("--screenshots"));
} else {
  console.error(
    "Usage: bun tools/evidence/capture.ts <ISO2> [--screenshots] | --tariff <EU|GB|US> [--screenshots] | --dump <sourceId>...",
  );
  process.exit(2);
}
