import { Hono } from "hono";
import { cors } from "hono/cors";
import { ingestHealth } from "./customs/duty/d1.js";
import { customsRoutes } from "./customs/routes.js";
import { loadDefaultRulePack } from "./customs/rulepack.js";
import { FxSnapshotSchema } from "./customs/schemas.js";
import type { AppVariables, Env } from "./env.js";
import { callerMiddleware } from "./middleware/caller.js";
import { responseHeadersMiddleware } from "./middleware/headers.js";
import { buildOpenApiSpec } from "./openapi.js";
import { APP_VERSION, BUILD_TIME, GIT_SHA } from "./version.js";

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.use(
  "*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    exposeHeaders: [
      "X-RateLimit-Limit",
      "X-RateLimit-Remaining",
      "X-RateLimit-Reset",
      "X-API-Version",
      "X-Ruleset-Version",
      "X-Request-Id",
    ],
  }),
);

app.use("*", responseHeadersMiddleware);
app.use("/v1/*", callerMiddleware);

app.get("/", (c) => {
  const pack = loadDefaultRulePack();
  return c.json({
    service: "muchasbananas-api",
    version: APP_VERSION,
    rulesetVersion: pack.manifest.rulesetVersion,
    docs: "https://muchasbananas.com/docs",
    openapi: "https://api.muchasbananas.com/v1/openapi.json",
    endpoints: [
      "POST /v1/customs/quote",
      "POST /v1/customs/requirements",
      "GET /v1/customs/tariffs/:jurisdiction/:hs",
      "GET /v1/customs/inputs?code=&to=&from=",
      "GET /v1/customs/countries/:iso2",
      "GET /v1/customs/coverage",
      "GET /v1/openapi.json",
    ],
  });
});

app.get("/health", async (c) => {
  const pack = loadDefaultRulePack();
  return c.json({
    status: "ok",
    version: APP_VERSION,
    build: { time: BUILD_TIME, commit: GIT_SHA },
    rulesetVersion: pack.manifest.rulesetVersion,
    knownAt: pack.manifest.knownAt,
    ingest: await ingestStatus(c.env),
  });
});

/** The ingest runs in the duty store (duty/d1.ts); null without the binding or when D1 fails. */
async function ingestStatus(env: Env | undefined) {
  if (!env?.DUTY_DB) return null;
  try {
    return await ingestHealth(env.DUTY_DB.withSession("first-unconstrained"), new Date());
  } catch (error) {
    console.error("ingest status read failed", error);
    return null;
  }
}

app.get("/v1/openapi.json", (c) => {
  c.header("Cache-Control", "public, s-maxage=3600, max-age=300");
  return c.json(buildOpenApiSpec());
});

app.route("/v1/customs", customsRoutes);

app.notFound((c) =>
  c.json(
    {
      error: "not_found",
      message: `No route matches ${c.req.method} ${c.req.path}. See https://muchasbananas.com/docs`,
    },
    404,
  ),
);

app.onError((err, c) => {
  console.error(JSON.stringify({ level: "error", message: err.message, path: c.req.path }));
  return c.json(
    {
      error: "internal_error",
      message: "An unexpected error occurred.",
    },
    500,
  );
});

const TRACKED_FX_CURRENCIES = [
  "EUR",
  "USD",
  "GBP",
  "CHF",
  "JPY",
  "CAD",
  "SGD",
  "AUD",
  "NZD",
  "KRW",
  "ILS",
  "NOK",
  "SEK",
  "DKK",
  "PLN",
  "CZK",
  "HUF",
  "RON",
  "BGN",
] as const;

async function refreshDailyFx(env: Env): Promise<void> {
  if (!env.FX_KV) return;
  const sourceUrl = "https://open.er-api.com/v6/latest/EUR";
  const res = await fetch(sourceUrl, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`FX cron fetch failed: HTTP ${res.status}`);
  }
  const json = (await res.json()) as { base_code?: string; rates?: Record<string, number> };
  if (json.base_code !== "EUR" || !json.rates) {
    throw new Error("FX cron received invalid payload");
  }

  const rates: Record<string, number> = { EUR: 1 };
  for (const code of TRACKED_FX_CURRENCIES) {
    const val = json.rates[code];
    if (typeof val === "number" && val > 0) {
      rates[code] = val;
    }
  }

  const nowIso = new Date().toISOString();
  const snapshot = FxSnapshotSchema.parse({
    base: "EUR",
    readDate: nowIso.slice(0, 10),
    knownAt: nowIso,
    sourceUrl,
    ecbCrossCheckUrl: "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",
    rates,
  });

  await env.FX_KV.put("fx:latest", JSON.stringify(snapshot));
  console.log(
    JSON.stringify({
      level: "info",
      event: "fx_cron_refreshed",
      readDate: snapshot.readDate,
      currencyCount: Object.keys(snapshot.rates).length,
    }),
  );
}

export { app };

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(refreshDailyFx(env));
  },
};
