/**
 * The evidence viewer (/evidence/view/) in a real browser, against the built site:
 * - every footnote of every evidenced page (country pages and guides) opens the viewer, which
 *   highlights exactly the quote in the archived copy and scrolls to it;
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
import { gzipSync } from "node:zlib";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { normalizeText, type SourceIndex } from "../../../apps/api/src/customs/evidence.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const DIST = resolve(ROOT, "apps/web/dist");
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
  if (!existsSync(join(DIST, "evidence/view/index.html"))) {
    throw new Error("No built site: run bun run --cwd apps/web build first");
  }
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
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await new Promise((done) => server?.close(done));
});

/** Opens the viewer and waits until it has rendered or refused. */
async function openViewer(page: Page, ref: string) {
  await page.goto(`${base}/evidence/view/?ref=${ref}`);
  await page.waitForSelector("#ev-status[data-state]");
  return page.locator("#ev-status").getAttribute("data-state");
}

const jsonNames = (rel: string) =>
  readdirSync(resolve(ROOT, rel))
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length));

/** The built page of every file in rules/evidence/claims and rules/evidence/guides. */
const EVIDENCED_PAGES = [
  ...jsonNames("rules/evidence/claims").map((c) => `customs/countries/${c.toLowerCase()}`),
  ...jsonNames("rules/evidence/guides").map((slug) => `customs/compliance/${slug}`),
];

const pageRefs = (page: string) => {
  const html = readFileSync(join(DIST, page, "index.html"), "utf8");
  const links = html.matchAll(/\/evidence\/view\/\?ref=([a-z0-9-]+--[0-9a-f]{14})/g);
  return [...new Set([...links].map((m) => m[1] ?? ""))];
};

describe("evidence viewer", () => {
  it("lists the Austria page and the FDA eyewear guide among the evidenced pages", () => {
    expect(EVIDENCED_PAGES).toContain("customs/countries/at");
    expect(EVIDENCED_PAGES).toContain("customs/compliance/us-fda-eyewear");
  });

  it.each(EVIDENCED_PAGES)(
    "highlights every footnote's quote on %s in its archived copy",
    async (path) => {
      const refs = pageRefs(path);
      expect(refs.length, path).toBeGreaterThan(50);
      const page = await browser.newPage();
      for (const ref of refs) {
        const sourceId = ref.split("--")[0];
        const index = JSON.parse(
          readFileSync(join(DIST, `evidence/sources/${sourceId}.json`), "utf8"),
        ) as SourceIndex;
        const quote = index.refs[ref]?.quote ?? "";
        expect(
          await openViewer(page, ref),
          `${ref}: ${await page.locator("#ev-status").textContent()}`,
        ).toBe("ready");
        await expect
          .poll(() => page.locator("#ev-frame").getAttribute("src"))
          .toMatch(/^blob:.*#mb-quote$/);
        const frame = page.frameLocator("#ev-frame");
        const marks = frame.locator("mark[data-evidence]");
        await marks.first().waitFor({ state: "attached" });
        // The marked text, with a space where marks are split by an element boundary (as in the
        // visible text the build matches) and none where they split one text node.
        const marked = await marks.evaluateAll((ms) =>
          ms
            .map((m, i) => (i > 0 && m.previousSibling === ms[i - 1] ? "" : " ") + m.textContent)
            .join(""),
        );
        expect(normalizeText(marked), ref).toBe(normalizeText(quote));
        expect(await frame.locator("#mb-quote").count(), ref).toBe(1);
        await expect
          .poll(() => frame.locator("#mb-quote").isVisible(), { timeout: 5_000 })
          .toBe(true);
        // Scrolled to the quote: its first mark is inside the frame's viewport.
        const box = await frame.locator("#mb-quote").boundingBox();
        const frameBox = await page.locator("#ev-frame").boundingBox();
        expect(
          box && frameBox && box.y >= frameBox.y && box.y < frameBox.y + frameBox.height,
          ref,
        ).toBe(true);

        const header = (await page.locator("#ev-header").textContent()) ?? "";
        expect(header).toContain("Archived copy, not the live page");
        expect(header).toContain(index.snapshot.sha256);
        expect(header).toContain("SHA-256 checked in your browser");
        expect(header).toContain(index.versionInForce);
        expect(header).toContain(index.refs[ref]?.pinpoint ?? "\u0000");
        const live = await page.locator("#ev-live").getAttribute("href");
        expect(live?.startsWith(`${index.url}#:~:text=`), ref).toBe(true);
      }
      await page.close();
    },
  );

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
});
