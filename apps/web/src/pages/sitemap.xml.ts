import type { APIRoute } from "astro";
import { GOODS_RATE_EVIDENCE } from "../../../api/src/customs/goods-rates";
import {
  CALCULATION_EVIDENCE,
  GUIDE_LISTING,
  TARIFF_FILES,
  type TariffJurKey,
  VAT_COUNTRIES,
} from "../lib/rules";

export const GET: APIRoute = () => {
  const base = "https://muchasbananas.com";
  const urls: string[] = [
    `${base}/`,
    `${base}/customs`,
    `${base}/docs`,
    `${base}/docs/warnings`,
    `${base}/pricing`,
    `${base}/shipping`,
    `${base}/llms.txt`,
  ];

  for (const iso2 of Object.keys(VAT_COUNTRIES)) {
    urls.push(`${base}/customs/countries/${iso2.toLowerCase()}`);
  }

  for (const iso2 of Object.keys(GOODS_RATE_EVIDENCE)) {
    urls.push(`${base}/customs/goods-rates/${iso2.toLowerCase()}`);
  }

  for (const jur of Object.keys(CALCULATION_EVIDENCE)) {
    urls.push(`${base}/customs/calculation/${jur.toLowerCase()}`);
  }

  for (const jur of Object.keys(TARIFF_FILES) as TariffJurKey[]) {
    for (const hs6 of Object.keys(TARIFF_FILES[jur].entries)) {
      urls.push(`${base}/customs/tariffs/${jur.toLowerCase()}/${hs6}`);
    }
  }

  for (const guide of GUIDE_LISTING) {
    urls.push(`${base}/customs/compliance/${guide.slug}`);
  }

  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    ...urls.map((u) => `  <url><loc>${u}</loc></url>`),
    `</urlset>`,
  ].join("\n");

  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
};
