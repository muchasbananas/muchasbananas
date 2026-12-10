/**
 * The evidence viewer (/evidence/view/) in a real browser, against the built site:
 * - every quote any built page links opens the viewer, which highlights exactly the quote in
 *   the archived copy, in text a reader sees, and scrolls to it, quickly enough under CPU
 *   throttling; a right-to-left quote is shown right to left;
 * - nothing in an archived copy runs, even when it is shown without being cleaned first;
 * - a snapshot that does not match its hash is refused.
 *
 * Run `bun run --cwd apps/web build` first, then `bun run test:viewer`.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CapturesManifestSchema,
  evidenceKey,
  normalizeText,
  quoteInPinpoint,
  type SourceIndex,
} from "../../../apps/web/src/reference/evidence.ts";
import {
  COUNTRY_EVIDENCE,
  GUIDE_EVIDENCE,
  TARIFF_EVIDENCE,
} from "../../../apps/web/src/reference/evidence-pack.ts";
import { GOODS_RATE_EVIDENCE } from "../../../apps/web/src/reference/goods-rates.ts";
import capturesJson from "../../../rules/evidence/captures.json" with { type: "json" };
import sourcesJson from "../../../rules/evidence/sources.json" with { type: "json" };
import { pdfQuotePage, pdfQuoteRects, pdfText } from "../pdf-text.ts";

const CAPTURES = CapturesManifestSchema.parse(capturesJson);

const DIST = resolve(import.meta.dirname, "../../../apps/web/dist");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".gz": "application/gzip",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

let server: Server;
let base: string;
let browser: Browser;

beforeAll(async () => {
  // Serves dist like Workers static assets: /a/ is /a/index.html.
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    let file = join(DIST, path);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!file.startsWith(DIST) || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  server.keepAliveTimeout = 0;
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await new Promise((done) => server?.close(done));
});

/**
 * CPU slowdown applied to every viewer page, so a page that is fast on a laptop but slow on a CI
 * runner fails here too. markQuote() was once quadratic: 50 s per quote on the largest archive
 * at this rate, against well under a second now.
 */
const CPU_THROTTLE = 4;
/** Longest a quote may take to render at CPU_THROTTLE, on the largest archive. */
const RENDER_TIMEOUT_MS = 20_000;

/** Milliseconds left before `deadline`; throws once it has passed, so no step gets extra time. */
function remaining(ref: string, deadline: number): number {
  const ms = deadline - Date.now();
  if (ms <= 0) {
    throw new Error(
      `${ref}: viewer did not finish within ${RENDER_TIMEOUT_MS} ms at ${CPU_THROTTLE}x CPU throttling`,
    );
  }
  return ms;
}

/**
 * Runs `work` and fails the moment `deadline` passes, whatever browser call is pending: the
 * page's isolated browser context is closed and awaited before rejecting, and any late resolution
 * of `work` after the deadline is discarded, so no browser work can outlive the budget.
 */
async function withinDeadline<T>(
  page: Page,
  ref: string,
  deadline: number,
  work: () => Promise<T>,
): Promise<T> {
  const deadlineError = () =>
    new Error(
      `${ref}: viewer did not finish within ${RENDER_TIMEOUT_MS} ms at ${CPU_THROTTLE}x CPU throttling`,
    );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let closePromise: Promise<void> | null = null;
  const settledWork = work().then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => {
        timedOut = true;
        // Disposing the isolated browser context aborts every pending and later browser call of
        // `work`. Await both the context close and `work` settlement before rejecting so nothing
        // keeps running after the deadline rejection.
        closePromise = page
          .context()
          .close()
          .catch(() => {});
        void closePromise.then(() => settledWork).finally(() => reject(deadlineError()));
      },
      Math.max(0, deadline - Date.now()),
    );
  });
  try {
    const result = await Promise.race([settledWork, expired]);
    if (timedOut) {
      await closePromise;
      throw deadlineError();
    }
    if (!result.ok) throw result.error;
    return result.value;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Opens the viewer in `page` and waits until it has rendered or refused. Navigation and the wait
 * share one budget that ends at `deadline`.
 */
async function openViewer(page: Page, ref: string, deadline = Date.now() + RENDER_TIMEOUT_MS) {
  try {
    await page.goto(`${base}/evidence/view/?ref=${ref}`, { timeout: remaining(ref, deadline) });
    await page.waitForSelector("#ev-status[data-state]", { timeout: remaining(ref, deadline) });
  } catch {
    throw new Error(
      `${ref}: viewer did not finish within ${RENDER_TIMEOUT_MS} ms at ${CPU_THROTTLE}x CPU throttling`,
    );
  }
  return page.locator("#ev-status").getAttribute("data-state");
}

async function throttledPage(): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
  return page;
}

function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? htmlFiles(join(dir, e.name))
      : e.name.endsWith(".html")
        ? [join(dir, e.name)]
        : [],
  );
}

if (!existsSync(join(DIST, "evidence/view/index.html"))) {
  throw new Error("No built site: run bun run --cwd apps/web build first");
}
const readIndex = (sourceId: string) =>
  JSON.parse(readFileSync(join(DIST, `evidence/sources/${sourceId}.json`), "utf8")) as SourceIndex;
/** Every quote a built page links to the viewer, from any page. */
const linkedRefs = [
  ...new Set(
    htmlFiles(DIST).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/\/evidence\/view\/\?ref=([^"&<\s]+)/g)].map(
        (m) => m[1] ?? "",
      ),
    ),
  ),
].sort();
/** Every HTML quote the site serves for the DOM viewer, from the source indexes. */
const servedRefs = readdirSync(join(DIST, "evidence/sources"))
  .flatMap((f) => {
    const idx = readIndex(f.replace(/\.json$/, ""));
    return idx.format === "pdf" ? [] : Object.keys(idx.refs);
  })
  .sort();
/** Every PDF quote served by the site (rendered as a highlighted PDF page excerpt PNG). */
const pdfRefs = readdirSync(join(DIST, "evidence/sources"))
  .flatMap((f) => {
    const idx = readIndex(f.replace(/\.json$/, ""));
    return idx.format === "pdf"
      ? Object.entries(idx.refs).map(([ref, data]) => ({ ref, idx, data }))
      : [];
  })
  .sort((a, b) => a.ref.localeCompare(b.ref));
const citingPagesForRef = (refKey: string): string[] => {
  const pages = new Set<string>();
  for (const doc of Object.values(COUNTRY_EVIDENCE)) {
    if (Object.values(doc.claims).some((c) => c.evidence.some((e) => evidenceKey(e) === refKey))) {
      pages.add(`customs/countries/${doc.country.toLowerCase()}/index.html`);
    }
  }
  for (const doc of Object.values(TARIFF_EVIDENCE)) {
    const jur = doc.jurisdiction.toLowerCase();
    for (const hs6 of doc.covers) {
      const prefix = `tariff.entries.${hs6}.`;
      const citedOnPage = Object.values(doc.claims).some(
        (c) =>
          c.binds.some((b) => b.path.startsWith(prefix) || b.path.startsWith("ch99.")) &&
          c.evidence.some((e) => evidenceKey(e) === refKey),
      );
      if (citedOnPage) pages.add(`customs/tariffs/${jur}/${hs6}/index.html`);
    }
  }
  for (const doc of Object.values(GOODS_RATE_EVIDENCE)) {
    if (Object.values(doc.claims).some((c) => c.evidence.some((e) => evidenceKey(e) === refKey))) {
      pages.add(`customs/goods-rates/${doc.country.toLowerCase()}/index.html`);
    }
  }
  for (const doc of Object.values(GUIDE_EVIDENCE)) {
    if (Object.values(doc.claims).some((c) => c.evidence.some((e) => evidenceKey(e) === refKey))) {
      pages.add(`customs/guides/${doc.slug}/index.html`);
    }
  }
  return [...pages].sort();
};

describe("evidence viewer", () => {
  it("links every served quote from a page, and serves every linked quote", () => {
    expect(linkedRefs.length).toBeGreaterThan(0);
    expect(linkedRefs).toEqual(servedRefs);
  });

  describe.each(linkedRefs)("%s", (ref) => {
    it("highlights the quote in its archived copy and scrolls to it", async () => {
      const sourceId = /^([a-z0-9-]+)--[0-9a-f]{14}$/.exec(ref)?.[1] ?? "";
      const index = readIndex(sourceId);
      const quote = index.refs[ref]?.quote ?? "";
      const page = await throttledPage();
      const deadline = Date.now() + RENDER_TIMEOUT_MS;
      const left = () => remaining(ref, deadline);
      try {
        await withinDeadline(page, ref, deadline, async () => {
          expect(
            await openViewer(page, ref, deadline),
            await page.locator("#ev-status").textContent(),
          ).toBe("ready");
          // Every browser call below is bounded by what is left of the deadline, and none starts
          // once it has passed.
          let src: string | null = null;
          while (!/^blob:.*#mb-quote$/.test(src ?? "")) {
            src = await page.locator("#ev-frame").getAttribute("src", { timeout: left() });
            if (!/^blob:.*#mb-quote$/.test(src ?? ""))
              await page.waitForTimeout(Math.min(100, left()));
          }
          const frame = page.frameLocator("#ev-frame");
          const marks = frame.locator("mark[data-evidence]");
          await marks.first().waitFor({ state: "attached", timeout: left() });
          // The marked text, with a space where marks are split by an element boundary (as in the
          // visible text the build matches) and none where they split one text node.
          const marked = await marks.evaluateAll((ms) =>
            ms
              .map((m, i) => (i > 0 && m.previousSibling === ms[i - 1] ? "" : " ") + m.textContent)
              .join(""),
          );
          expect(normalizeText(marked)).toBe(normalizeText(quote));
          // Every mark is rendered text, not a copy hidden in a display:none tooltip.
          expect(
            await marks.evaluateAll((ms) => ms.every((m) => m.getClientRects().length > 0)),
            `${ref}: highlight in hidden text`,
          ).toBe(true);
          expect(await frame.locator("#mb-quote").count()).toBe(1);
          // Visible and scrolled to: the first mark is inside the frame's viewport. Retried until
          // the deadline; left() throws once it has passed, so a late result never counts.
          const quoteMark = frame.locator("#mb-quote");
          for (;;) {
            const box = (await quoteMark.isVisible({ timeout: left() }))
              ? await quoteMark.boundingBox({ timeout: left() })
              : null;
            const frameBox = await page.locator("#ev-frame").boundingBox({ timeout: left() });
            left();
            if (box && frameBox && box.y >= frameBox.y && box.y < frameBox.y + frameBox.height)
              break;
            await page.waitForTimeout(Math.min(100, left()));
          }
        });

        const header = (await page.locator("#ev-header").textContent()) ?? "";
        expect(header).toContain("Archived copy, not the live page");
        expect(header).toContain(index.snapshot.sha256);
        expect(header).toContain("SHA-256 checked in your browser");
        expect(header).toContain(index.versionInForce);
        expect(header).toContain(index.refs[ref]?.pinpoint ?? "\u0000");
        const quoted = page.locator("#ev-quote > span[lang]");
        expect(await quoted.getAttribute("lang"), ref).toBe(index.language);
        expect(await quoted.getAttribute("dir"), ref).toBe(index.language === "he" ? "rtl" : "ltr");
        const live = await page.locator("#ev-live").getAttribute("href");
        expect(live?.startsWith(`${index.url}#:~:text=`)).toBe(true);
      } finally {
        await page
          .context()
          .close()
          .catch(() => {});
      }
    });
  });

  it("aborts in-flight browser calls and closes the context before rejecting past the deadline", async () => {
    const page = await throttledPage();
    let resolvedAfterDeadline = false;
    let settledBeforeReject = false;
    try {
      const deadline = Date.now() + 200;
      await expect(
        withinDeadline(page, "deadline-test", deadline, async () => {
          try {
            await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 10_000)));
            resolvedAfterDeadline = true;
          } finally {
            settledBeforeReject = true;
          }
        }),
      ).rejects.toThrow(/viewer did not finish within/);
      expect(page.isClosed()).toBe(true);
      expect(settledBeforeReject).toBe(true);
      expect(resolvedAfterDeadline).toBe(false);
    } finally {
      await page
        .context()
        .close()
        .catch(() => {});
    }
  });

  describe("with a crafted archived copy", () => {
    const sourceId = "test-hostile";
    const ref = `${sourceId}--00000000000000`;
    const quote = "The quoted words are here for the test.";
    const hostile = `<!DOCTYPE html><html><head>
      <script>parent.postMessage("ran: head script", "*"); document.title = "pwned";</script>
      <meta http-equiv="refresh" content="0;url=https://example.org/">
      <base href="https://example.org/">
      <link rel="stylesheet" href="https://example.org/x.css">
      </head><body onload="parent.postMessage('ran: body onload', '*')">
      <p>Article 1 ${quote}</p>
      <img src="x" onerror="parent.postMessage('ran: img onerror', '*')">
      <svg><script>parent.postMessage("ran: svg script", "*")</script></svg>
      <iframe srcdoc="<script>top.postMessage('ran: srcdoc', '*')</script>"></iframe>
      <a id="js" href="javascript:parent.postMessage('ran: javascript link', '*')">link</a>
      <svg><a id="svglink" xlink:href="https://example.org/"><text>svg link</text></a></svg>
      <svg><a id="smillink"><set attributeName="href" to="https://example.org/set"/><animate attributeName="href" values="https://example.org/animate"/><text>smil link</text></a></svg>
      <div id="shadowhost"><template shadowrootmode="open"><a id="shadowlink" href="https://example.org/shadow">shadow link</a></template></div>
      <svg><symbol id="sym"><rect width="4" height="4"/></symbol><use id="localuse" href="#sym"/></svg>
      <form id="fact" action="https://example.org/submit"><button id="fbtn" formaction="https://example.org/">send</button></form>
      <a id="pinged" ping="https://example.org/ping">pinged</a>
      <script>document.body.setAttribute("data-pwned", "1")</script>
      </body></html>`;
    const bytes = Buffer.from(hostile, "utf8");
    const sha = createHash("sha256").update(bytes).digest("hex");

    async function hostilePage(snapshot: Buffer, recordedSha = sha) {
      const page = await browser.newPage();
      await page.addInitScript(() => {
        const w = window as unknown as { __messages: unknown[] };
        w.__messages = [];
        addEventListener("message", (e) => w.__messages.push(e.data));
      });
      const index = {
        sourceId,
        oscola: "Test Act",
        authority: "Test",
        url: "https://example.gov/act",
        language: "en",
        versionInForce: "Test version",
        snapshot: {
          sha256: recordedSha,
          fetchedAt: "2026-12-05",
          finalUrl: "https://example.gov/act",
          href: `/evidence/archive/${recordedSha}.html.gz`,
        },
        hidden: ["sr-only"],
        refs: {
          [ref]: {
            pinpoint: "art 1",
            quote,
            emphasis: ["quoted words"],
            translation: null,
            liveUrl: "https://example.gov/act#:~:text=The%20quoted",
          },
        },
      };
      await page.route(`**/evidence/sources/${sourceId}.json`, (route) =>
        route.fulfill({ contentType: "application/json", body: JSON.stringify(index) }),
      );
      await page.route(`**/evidence/archive/${recordedSha}.html.gz`, (route) =>
        route.fulfill({ contentType: "application/gzip", body: gzipSync(snapshot) }),
      );
      return page;
    }

    const messages = (page: Page) =>
      page.evaluate(() => (window as unknown as { __messages: unknown[] }).__messages);

    it("runs no script from the archived copy", async () => {
      const page = await hostilePage(bytes);
      expect(await openViewer(page, ref)).toBe("ready");
      const frame = page.frameLocator("#ev-frame");
      expect(await frame.locator("mark[data-evidence]").allTextContents()).toEqual([
        "The ",
        "quoted words",
        " are here for the test.",
      ]);
      await page.waitForTimeout(1_000);
      expect(await messages(page)).toEqual([]);
      expect(await page.title()).not.toBe("pwned");
      expect(await frame.locator("body[data-pwned]").count()).toBe(0);
      expect(await frame.locator("a#js").getAttribute("href")).toBeNull();
      // Nothing left that navigates, submits or pings. Attributes are read by name and by
      // namespace, because a CSS selector cannot see the namespaced SVG xlink:href.
      expect(
        await frame.locator("*").evaluateAll((els) =>
          els.flatMap((e) =>
            [...e.attributes]
              .filter((a) => /^(href|action|formaction|ping)$/i.test(a.localName))
              .filter((a) => !(e.localName === "use" && a.value.startsWith("#")))
              .map((a) => `${e.localName} ${a.name}=${a.value}`),
          ),
        ),
      ).toEqual([]);
      expect(await frame.locator("#svglink, #smillink, #fact, #fbtn, #pinged").count()).toBe(5);
      // SVG animation that could set a link target, and declarative shadow roots, are gone.
      expect(await frame.locator("set, animate, template").count()).toBe(0);
      expect(
        await frame
          .locator("#shadowhost")
          .evaluate((e) => e.shadowRoot?.querySelector("a")?.getAttribute("href") ?? null),
      ).toBeNull();
      // An in-document SVG reference cannot navigate and is kept so diagrams still render.
      expect(await frame.locator("#localuse").getAttribute("href")).toBe("#sym");
      const csp = await frame
        .locator('meta[http-equiv="Content-Security-Policy"]')
        .getAttribute("content");
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("form-action 'none'");
      expect(csp).toContain("base-uri 'none'");
      const sandbox = await page.locator("#ev-frame").getAttribute("sandbox");
      expect(sandbox).toBe("");
      await page.close();
    });

    it("blocks scripts by the frame's sandbox alone, without the viewer's cleaning", async () => {
      const page = await hostilePage(bytes);
      expect(await openViewer(page, ref)).toBe("ready");
      // The raw hostile page, uncleaned, in the viewer's own frame.
      await page.evaluate((html) => {
        const frame = document.getElementById("ev-frame") as HTMLIFrameElement;
        frame.src = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      }, hostile);
      await page.waitForTimeout(1_500);
      expect(await messages(page)).toEqual([]);
      expect(await page.frameLocator("#ev-frame").locator("body[data-pwned]").count()).toBe(0);

      // Control: the same page in a frame that allows scripts does run, so the check can fail.
      await page.evaluate((html) => {
        const control = document.createElement("iframe");
        control.setAttribute("sandbox", "allow-scripts");
        control.src = URL.createObjectURL(new Blob([html], { type: "text/html" }));
        document.body.append(control);
      }, hostile);
      await expect.poll(() => messages(page)).toContain("ran: head script");
      await page.close();
    });

    it("refuses an archived copy that does not match its SHA-256", async () => {
      const tampered = Buffer.from(hostile.replace("Article 1", "Article 2"), "utf8");
      const page = await hostilePage(tampered);
      expect(await openViewer(page, ref)).toBe("error");
      expect(await page.locator("#ev-status").textContent()).toContain(
        "does not match its SHA-256",
      );
      expect(await page.locator("#ev-frame").getAttribute("src")).toBeNull();
      await page.close();
    });
  });

  const pdfArchiveCache = new Map<
    string,
    Promise<{ pdfBytes: Buffer; sha256: string; text: string }>
  >();
  const loadPdfArchive = (href: string) => {
    let cached = pdfArchiveCache.get(href);
    if (!cached) {
      cached = (async () => {
        const archiveRes = await fetch(`${base}${href}`, { headers: { connection: "close" } });
        expect(archiveRes.status).toBe(200);
        const pdfBytes = gunzipSync(Buffer.from(await archiveRes.arrayBuffer()));
        const sha256 = createHash("sha256").update(pdfBytes).digest("hex");
        const text = await pdfText(pdfBytes);
        return { pdfBytes, sha256, text };
      })();
      pdfArchiveCache.set(href, cached);
    }
    return cached;
  };

  describe.each(pdfRefs)("archived PDF excerpt > $ref", ({ ref, idx, data }) => {
    it("serves the verified PDF archive, locates the quote on the cited page, and renders the highlighted PNG", async () => {
      const { pdfBytes, sha256, text } = await loadPdfArchive(idx.snapshot.href);
      expect(sha256).toBe(idx.snapshot.sha256);

      // National pinpoint forms resolve by the source's jurisdiction, as in the evidence check.
      const jurisdiction = (sourcesJson.sources as Record<string, { jurisdiction: string }>)[
        idx.sourceId
      ]?.jurisdiction;
      expect(quoteInPinpoint(text, data.pinpoint, data.quote, undefined, jurisdiction)).toBe(true);
      const pageNum = pdfQuotePage(text, data.pinpoint, data.quote, jurisdiction);
      expect(pageNum, `could not determine PDF page for ${ref} (${data.pinpoint})`).not.toBeNull();
      const located = await pdfQuoteRects(
        pdfBytes,
        pageNum ?? 1,
        data.quote,
        data.emphasis,
        2,
        data.pinpoint,
        text,
        jurisdiction,
      );
      expect(located?.rects.length ?? 0).toBeGreaterThan(0);
      // Emphasis highlights must stay proportional to the emphasized sub-range, not cover whole
      // unemphasized words (e.g. a trailing quote mark must not emphasize an entire preceding word).
      const emRects = located?.rects.filter((r) => r.emphasis) ?? [];
      expect(emRects.length).toBeGreaterThan(0);

      const image = CAPTURES.images[ref];
      expect(image, `missing highlighted PNG manifest entry for ${ref}`).toBeDefined();
      if (!image) return;
      const publicPath = image.path.replace(/^apps\/web\/public/, "");
      const citingPages = citingPagesForRef(ref);
      expect(citingPages.length).toBeGreaterThan(0);
      for (const relPath of citingPages) {
        const pageHtml = readFileSync(join(DIST, relPath), "utf8");
        expect(pageHtml, `${relPath} must link ${publicPath}`).toContain(`href="${publicPath}"`);
      }

      const imgRes = await fetch(`${base}${publicPath}`, { headers: { connection: "close" } });
      expect(imgRes.status).toBe(200);
      const pngBytes = Buffer.from(await imgRes.arrayBuffer());
      expect(createHash("sha256").update(pngBytes).digest("hex")).toBe(image.sha256);

      const page = await browser.newPage();
      try {
        await page.setContent(`<img id="shot" src="${base}${publicPath}">`, {
          waitUntil: "networkidle",
        });
        const dims = await page.locator("#shot").evaluate((el: HTMLImageElement) => ({
          complete: el.complete,
          w: el.naturalWidth,
          h: el.naturalHeight,
        }));
        expect(dims.complete).toBe(true);
        expect(dims.w).toBeGreaterThan(100);
        expect(dims.h).toBeGreaterThan(50);
      } finally {
        await page.close();
      }
    });
  });
});
