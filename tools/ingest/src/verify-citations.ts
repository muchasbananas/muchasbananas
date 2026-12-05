import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CitationsRegistrySchema,
  isOfficialGovUrl,
} from "../../../apps/api/src/customs/schemas.js";

function normalizeHtmlText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&euro;/gi, "€")
    .replace(/\s+/g, " ")
    .trim();
}

if (import.meta.main) {
  const verifyQuotes = process.argv.includes("--verify-quotes");
  const citationsPath = resolve(process.cwd(), "rules/citations.json");
  const registry = CitationsRegistrySchema.parse(JSON.parse(readFileSync(citationsPath, "utf8")));

  let failures = 0;
  let verifiedCount = 0;
  let skippedWaf = 0;

  for (const c of Object.values(registry.citations)) {
    if (!isOfficialGovUrl(c.url)) {
      console.error(`[FAIL] Non-government domain for ${c.id}: ${c.url}`);
      failures++;
      continue;
    }

    if (!verifyQuotes) {
      console.log(`[OK] ${c.id} — ${c.authority} (${c.law})`);
      continue;
    }

    if (c.quoteVerifiedAt === null) {
      console.log(`[SKIP-WAF/SPA] ${c.id} (marked quoteVerifiedAt=null) — ${c.url}`);
      skippedWaf++;
      continue;
    }

    try {
      const res = await fetch(c.url, {
        method: "GET",
        redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; MuchasBananasCitationVerifier/1.0)" },
      });
      if (!res.ok) {
        console.error(`[FAIL] HTTP ${res.status} for ${c.id}: ${c.url}`);
        failures++;
        continue;
      }
      const pageText = normalizeHtmlText(await res.text());
      const needle = c.verbatimQuote.replace(/\s+/g, " ").trim();
      if (!pageText.includes(needle)) {
        console.error(`[FAIL] Verbatim quote NOT FOUND on live page for ${c.id}: "${needle}"`);
        failures++;
      } else {
        console.log(`[VERIFIED] ${c.id} — exact quote matched on ${res.url}`);
        verifiedCount++;
      }
    } catch (err) {
      console.error(
        `[FAIL] Network error for ${c.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
      failures++;
    }
  }

  if (verifyQuotes) {
    console.log(
      `\nSummary: ${verifiedCount} verbatim-verified live, ${skippedWaf} WAF/SPA-skipped, ${failures} failed.`,
    );
  }

  if (failures > 0) {
    process.exit(1);
  }
}
