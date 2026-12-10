import { Hono } from "hono";
import type { ZodError } from "zod";
import type { AppVariables, Env } from "../env.js";
import { checkAndTrackUniqueHs6 } from "../middleware/caller.js";
import {
  isStale,
  TRADE_DEFENCE_SOURCE,
  type TradeDefenceData,
  tradeDefenceFromD1,
} from "./duty/d1.js";
import { lookupInputs } from "./duty/inputs.js";
import { countryEvidenceResponse, linkResponseToClaims } from "./evidence-pack.js";
import { MissingFxRateError } from "./money.js";
import { quoteLandedCost } from "./quote.js";
import { evaluateShipmentRequirements } from "./requirements.js";
import {
  getActiveLowValuePolicy,
  getCountryRule,
  getTariffEntry,
  loadDefaultRulePack,
  type RulePack,
  resolveCountryCitations,
} from "./rulepack.js";
import {
  type FxSnapshot,
  FxSnapshotSchema,
  Hs6Schema,
  Iso2Schema,
  IsoDateSchema,
  QuoteRequestSchema,
  RequirementsRequestSchema,
  type TariffJurisdiction,
  TariffJurisdictionSchema,
} from "./schemas.js";
import { listVerticalPacks } from "./verticals/index.js";

const FX_KV_KEY = "fx:latest";
const FX_CACHE_TTL_MS = 60_000;

let cachedKvFx: { snapshot: FxSnapshot; expiresAt: number } | null = null;

const DUTY_CACHE_TTL_MS = 5 * 60_000;
let cachedTradeDefence: {
  data: Partial<Record<TariffJurisdiction, TradeDefenceData>>;
  expiresAt: number;
} | null = null;

/**
 * The trade-defence measures in D1 (duty/d1.ts), cached per isolate. Read through a D1 session
 * (read replicas may serve it). Without the binding, or when D1 fails, the quote has none: the
 * behaviour before D1, as the bundled rules give it.
 */
async function getTradeDefence(env?: Env) {
  const db = env?.DUTY_DB;
  if (!db) return undefined;
  const now = Date.now();
  if (cachedTradeDefence && now < cachedTradeDefence.expiresAt) return cachedTradeDefence.data;
  try {
    const session = db.withSession("first-unconstrained");
    // Measures that end before yesterday can apply to no quote date the API accepts today.
    const from = new Date(now - 86_400_000).toISOString().slice(0, 10);
    const data: Partial<Record<TariffJurisdiction, TradeDefenceData>> = {};
    for (const jur of Object.keys(TRADE_DEFENCE_SOURCE) as TariffJurisdiction[]) {
      const d = await tradeDefenceFromD1(session, jur, from);
      if (d) data[jur] = { ...d, stale: isStale(d, new Date(now)) };
    }
    cachedTradeDefence = { data, expiresAt: now + DUTY_CACHE_TTL_MS };
    return data;
  } catch (error) {
    console.error("duty store read failed", error);
    return cachedTradeDefence?.data;
  }
}

async function getRuntimeRulePack(env?: Env): Promise<RulePack> {
  const pack = await getFxRulePack(env);
  const tradeDefence = await getTradeDefence(env);
  return tradeDefence ? { ...pack, tradeDefence } : pack;
}

async function getFxRulePack(env?: Env): Promise<RulePack> {
  if (!env?.FX_KV) {
    return loadDefaultRulePack();
  }

  const now = Date.now();
  if (cachedKvFx && now < cachedKvFx.expiresAt) {
    return loadDefaultRulePack(cachedKvFx.snapshot);
  }

  try {
    const raw = await env.FX_KV.get(FX_KV_KEY, "json");
    if (raw) {
      const parsed = FxSnapshotSchema.safeParse(raw);
      if (parsed.success) {
        cachedKvFx = { snapshot: parsed.data, expiresAt: now + FX_CACHE_TTL_MS };
        return loadDefaultRulePack(parsed.data);
      }
    }
  } catch {
    // Fall back silently to bundled FX snapshot — zero outbound fetch on request path
  }

  return loadDefaultRulePack();
}

function formatZodError(err: ZodError) {
  return {
    error: "validation_error",
    message: "Request payload failed schema validation.",
    issues: err.issues.map((i) => ({
      path: i.path.join("."),
      message: i.message,
      code: i.code,
    })),
  };
}

export const customsRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

customsRoutes.post("/quote", async (c) => {
  const caller = c.get("caller");

  let body: unknown;
  try {
    const rawText = await c.req.text();
    if (new TextEncoder().encode(rawText).byteLength > caller.limits.maxBodyBytes) {
      return c.json(
        {
          error: "payload_too_large",
          message: `Request body exceeds ${caller.limits.maxBodyBytes} byte limit for ${caller.tier} tier.`,
        },
        413,
      );
    }
    body = JSON.parse(rawText);
  } catch {
    return c.json({ error: "invalid_json", message: "Request body must be valid JSON." }, 400);
  }

  const parsed = QuoteRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(formatZodError(parsed.error), 400);
  }

  if (parsed.data.items.length > caller.limits.maxLines) {
    return c.json(
      {
        error: "line_limit_exceeded",
        message: `Maximum ${caller.limits.maxLines} items per quote for ${caller.tier} tier.`,
      },
      400,
    );
  }

  const hsCodes = parsed.data.items.map((i) => i.hs6).filter((h): h is string => Boolean(h));
  const hsCheck = checkAndTrackUniqueHs6(c.req.raw, caller, hsCodes);
  if (!hsCheck.ok) {
    return c.json(
      {
        error: "hs6_daily_cap_exceeded",
        message: `Anonymous daily cap of ${hsCheck.limit} unique HS6 codes exceeded.`,
      },
      429,
    );
  }

  const rulePack = await getRuntimeRulePack(c.env);
  try {
    const result = linkResponseToClaims(quoteLandedCost(parsed.data, { rulePack }));
    return c.json(result, 200);
  } catch (err) {
    if (err instanceof MissingFxRateError) {
      return c.json(
        {
          error: "unsupported_currency",
          message: `This quote needs an exchange rate for ${err.currency}, which the loaded FX table does not have. Use a supported currency.`,
          currency: err.currency,
          supportedCurrencies: Object.keys(rulePack.fx.rates).sort(),
        },
        400,
      );
    }
    throw err;
  }
});

customsRoutes.post("/requirements", async (c) => {
  const caller = c.get("caller");

  let body: unknown;
  try {
    const rawText = await c.req.text();
    if (new TextEncoder().encode(rawText).byteLength > caller.limits.maxBodyBytes) {
      return c.json(
        {
          error: "payload_too_large",
          message: `Request body exceeds ${caller.limits.maxBodyBytes} byte limit for ${caller.tier} tier.`,
        },
        413,
      );
    }
    body = JSON.parse(rawText);
  } catch {
    return c.json({ error: "invalid_json", message: "Request body must be valid JSON." }, 400);
  }

  const parsed = RequirementsRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(formatZodError(parsed.error), 400);
  }

  if (parsed.data.items.length > caller.limits.maxLines) {
    return c.json(
      {
        error: "line_limit_exceeded",
        message: `Maximum ${caller.limits.maxLines} items per request for ${caller.tier} tier.`,
      },
      400,
    );
  }

  const rulePack = await getRuntimeRulePack(c.env);
  const result = evaluateShipmentRequirements(parsed.data, { rulePack });
  return c.json(result, 200);
});

customsRoutes.get("/tariffs/:jurisdiction/:hs", (c) => {
  const caller = c.get("caller");
  const jurParsed = TariffJurisdictionSchema.safeParse(c.req.param("jurisdiction").toUpperCase());
  if (!jurParsed.success) {
    return c.json(
      {
        error: "unsupported_jurisdiction",
        message: "Jurisdiction must be one of: EU, GB, US, JP, CA, SG, CH.",
      },
      400,
    );
  }

  const hsRaw = c.req.param("hs").replace(/\D/g, "").slice(0, 6);
  const hsParsed = Hs6Schema.safeParse(hsRaw);
  if (!hsParsed.success) {
    return c.json(
      { error: "invalid_hs6", message: "HS code must contain at least 6 digits." },
      400,
    );
  }

  const hsCheck = checkAndTrackUniqueHs6(c.req.raw, caller, [hsParsed.data]);
  if (!hsCheck.ok) {
    return c.json(
      {
        error: "hs6_daily_cap_exceeded",
        message: `Anonymous daily cap of ${hsCheck.limit} unique HS6 codes exceeded.`,
      },
      429,
    );
  }

  const pack = loadDefaultRulePack();
  const asOf = c.req.query("asOf") ?? pack.manifest.knownAt.slice(0, 10);
  const entry = getTariffEntry(pack, jurParsed.data, hsParsed.data, asOf);

  if (!entry) {
    return c.json(
      {
        error: "tariff_not_found",
        message: `HS6 ${hsParsed.data} was not found in ${jurParsed.data} tariff schedule as of ${asOf}.`,
        jurisdiction: jurParsed.data,
        hs6: hsParsed.data,
        effectiveAt: asOf,
      },
      404,
    );
  }

  const lowValuePolicy = getActiveLowValuePolicy(pack, jurParsed.data, asOf);

  c.header("Cache-Control", "public, s-maxage=3600, max-age=300");
  return c.json({
    jurisdiction: jurParsed.data,
    rulesetVersion: pack.manifest.rulesetVersion,
    effectiveAt: asOf,
    knownAt: pack.manifest.knownAt,
    entry,
    lowValuePolicy,
  });
});

customsRoutes.get("/inputs", (c) => {
  const caller = c.get("caller");
  const codeRaw = (c.req.query("code") ?? "").replace(/[.\s]/g, "");
  if (!/^\d{6}(\d{4})?$/.test(codeRaw)) {
    return c.json(
      {
        error: "invalid_code",
        message: "code must be an HS6 code (6 digits) or a 10-digit national code.",
      },
      400,
    );
  }
  const to = Iso2Schema.safeParse((c.req.query("to") ?? "").toUpperCase());
  const fromRaw = c.req.query("from");
  const from = fromRaw === undefined ? null : Iso2Schema.safeParse(fromRaw.toUpperCase());
  if (!to.success || (from !== null && !from.success)) {
    return c.json(
      {
        error: "invalid_country_code",
        message: "to (and from, when given) must be 2-letter ISO 3166-1 alpha-2 codes.",
      },
      400,
    );
  }
  const pack = loadDefaultRulePack();
  const asOf = c.req.query("asOf") ?? pack.manifest.knownAt.slice(0, 10);
  if (!IsoDateSchema.safeParse(asOf).success) {
    return c.json({ error: "invalid_date", message: "asOf must be YYYY-MM-DD." }, 400);
  }
  const dest = getCountryRule(pack, to.data);
  if (!dest) {
    return c.json(
      { error: "country_not_found", message: `Destination ${to.data} is not in the rule pack.` },
      404,
    );
  }
  if (!dest.tariffJurisdiction) {
    return c.json(
      {
        error: "unsupported_jurisdiction",
        message: `Destination ${to.data} has no tariff jurisdiction in the rule pack.`,
      },
      404,
    );
  }
  const hsCheck = checkAndTrackUniqueHs6(c.req.raw, caller, [codeRaw.slice(0, 6)]);
  if (!hsCheck.ok) {
    return c.json(
      {
        error: "hs6_daily_cap_exceeded",
        message: `Anonymous daily cap of ${hsCheck.limit} unique HS6 codes exceeded.`,
      },
      429,
    );
  }
  const partyOf = (iso2: string) => getCountryRule(pack, iso2)?.tariffJurisdiction ?? null;
  const result = lookupInputs(
    pack,
    dest.tariffJurisdiction,
    codeRaw,
    from?.success ? from.data : null,
    asOf,
    partyOf,
  );
  c.header("Cache-Control", "public, s-maxage=3600, max-age=300");
  return c.json({
    rulesetVersion: pack.manifest.rulesetVersion,
    destination: to.data,
    origin: from?.success ? from.data : null,
    ...result,
  });
});

customsRoutes.get("/countries/:iso2", (c) => {
  const isoParsed = Iso2Schema.safeParse(c.req.param("iso2").toUpperCase());
  if (!isoParsed.success) {
    return c.json(
      {
        error: "invalid_country_code",
        message: "Country code must be 2-letter ISO 3166-1 alpha-2.",
      },
      400,
    );
  }

  const pack = loadDefaultRulePack();
  const country = getCountryRule(pack, isoParsed.data);
  if (!country) {
    return c.json(
      {
        error: "country_not_found",
        message: `Country ${isoParsed.data} is not in the current 38-country VAT & de minimis catalog.`,
      },
      404,
    );
  }

  // Countries with claim-level evidence carry no legacy citations; each value's proof is in
  // `evidence.claims`. Other countries are unverified (see AGENTS.md, transitional rule).
  const evidence = countryEvidenceResponse(country.iso2);
  const citations = resolveCountryCitations(pack, country);

  c.header("Cache-Control", "public, s-maxage=3600, max-age=300");
  return c.json({
    rulesetVersion: pack.manifest.rulesetVersion,
    knownAt: pack.manifest.knownAt,
    verification: evidence ? "claim_level_evidence" : "unverified",
    country,
    citations,
    evidence,
  });
});

customsRoutes.get("/coverage", (c) => {
  const pack = loadDefaultRulePack();
  const countries = Object.keys(pack.vatAndDeMinimis.countries).sort();
  const tariffCounts: Record<string, number> = {};
  for (const jur of pack.manifest.jurisdictions) {
    tariffCounts[jur] = Object.keys(pack.tariffs[jur].entries).length;
  }

  c.header("Cache-Control", "public, s-maxage=3600, max-age=300");
  return c.json({
    rulesetVersion: pack.manifest.rulesetVersion,
    knownAt: pack.manifest.knownAt,
    jurisdictions: pack.manifest.jurisdictions,
    tariffEntryCounts: tariffCounts,
    countryCount: countries.length,
    countries,
    verticals: listVerticalPacks(),
    fxBase: pack.fx.base,
    fxReadDate: pack.fx.readDate,
    feedHealth: pack.manifest.feedHealth,
  });
});
