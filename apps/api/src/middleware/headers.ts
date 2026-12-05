import type { Context, Next } from "hono";
import { loadDefaultRulePack } from "../customs/rulepack.js";
import type { AppVariables, Env } from "../env.js";

export async function responseHeadersMiddleware(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next,
): Promise<void> {
  const requestId = c.req.header("cf-ray") ?? crypto.randomUUID();
  c.set("requestId", requestId);

  await next();

  const pack = loadDefaultRulePack();
  const rateLimit = c.get("rateLimit");

  c.header("X-Request-Id", requestId);
  c.header("X-Ruleset-Version", pack.manifest.rulesetVersion);
  if (rateLimit) {
    c.header("X-RateLimit-Limit", String(rateLimit.limit));
    c.header("X-RateLimit-Remaining", String(rateLimit.remaining));
    c.header("X-RateLimit-Reset", String(rateLimit.resetEpochSec));
  }
}
