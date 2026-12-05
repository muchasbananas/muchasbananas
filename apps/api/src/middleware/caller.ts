import type { Context, Next } from "hono";
import { type AppVariables, type Env, SERVICE_BINDING_CALL } from "../env.js";

export interface Caller {
  tier: "anonymous" | "internal" | "free_key" | "pro" | "business";
  keyId: string | null;
  customerId: string | null;
  limits: {
    reqPerMin: number;
    reqPerDay: number;
    maxUniqueHs6: number;
    maxLines: number;
    maxBodyBytes: number;
  };
  entitlements: {
    webhooks: boolean;
    pdfs: boolean;
    reconcile: boolean;
    verticals: string[];
  };
}

const ANONYMOUS_LIMITS = {
  reqPerMin: 30,
  reqPerDay: 200,
  subnetReqPerDay: 600,
  globalAnonReqPerDay: 50_000,
  maxUniqueHs6: 20,
  maxLines: 5,
  maxBodyBytes: 16 * 1024,
} as const;

const INTERNAL_LIMITS = {
  reqPerMin: 10_000,
  reqPerDay: 1_000_000,
  maxUniqueHs6: 10_000,
  maxLines: 200,
  maxBodyBytes: 512 * 1024,
} as const;

interface WindowCounter {
  count: number;
  resetAt: number;
}

// Isolate-local counters (zero-DB hot path, reset naturally per UTC day / minute)
const minuteBuckets = new Map<string, WindowCounter>();
const dayBuckets = new Map<string, WindowCounter>();
const subnetDayBuckets = new Map<string, WindowCounter>();
const hs6DaySets = new Map<string, { day: string; codes: Set<string> }>();
let globalAnonDay: { day: string; count: number } = { day: "", count: 0 };

export function resetRateLimitStateForTests(): void {
  minuteBuckets.clear();
  dayBuckets.clear();
  subnetDayBuckets.clear();
  hs6DaySets.clear();
  globalAnonDay = { day: "", count: 0 };
}

function getClientIp(req: Request): string {
  return (
    req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "127.0.0.1"
  );
}

function getSubnetPrefix(ip: string): string {
  if (ip.includes(":")) {
    // IPv6 /48 prefix
    return ip.split(":").slice(0, 3).join(":");
  }
  // IPv4 /24 prefix
  return ip.split(".").slice(0, 3).join(".");
}

function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function incrementWindow(
  map: Map<string, WindowCounter>,
  key: string,
  windowMs: number,
  nowMs: number,
): WindowCounter {
  const existing = map.get(key);
  if (!existing || nowMs >= existing.resetAt) {
    const fresh: WindowCounter = { count: 1, resetAt: nowMs + windowMs };
    map.set(key, fresh);
    return fresh;
  }
  existing.count += 1;
  return existing;
}

export function resolveCaller(req: Request, env?: Env): Caller {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";

  // Service Binding or internal bearer key bypasses public anonymous rate limits
  const isServiceBinding = env?.[SERVICE_BINDING_CALL] === true;
  if (
    isServiceBinding ||
    (token.startsWith("mb_internal_") && env?.INTERNAL_API_KEY && token === env.INTERNAL_API_KEY)
  ) {
    return {
      tier: "internal",
      keyId: isServiceBinding ? "service-binding" : "mb_internal",
      customerId: "first-party",
      limits: { ...INTERNAL_LIMITS },
      entitlements: {
        webhooks: true,
        pdfs: true,
        reconcile: true,
        verticals: ["eyewear"],
      },
    };
  }

  return {
    tier: "anonymous",
    keyId: null,
    customerId: null,
    limits: {
      reqPerMin: ANONYMOUS_LIMITS.reqPerMin,
      reqPerDay: ANONYMOUS_LIMITS.reqPerDay,
      maxUniqueHs6: ANONYMOUS_LIMITS.maxUniqueHs6,
      maxLines: ANONYMOUS_LIMITS.maxLines,
      maxBodyBytes: ANONYMOUS_LIMITS.maxBodyBytes,
    },
    entitlements: {
      webhooks: false,
      pdfs: false,
      reconcile: false,
      verticals: ["eyewear"],
    },
  };
}

export function checkAndTrackUniqueHs6(
  req: Request,
  caller: Caller,
  hs6Codes: string[],
  nowMs: number = Date.now(),
): { ok: boolean; count: number; limit: number } {
  if (caller.tier !== "anonymous" || hs6Codes.length === 0) {
    return { ok: true, count: 0, limit: caller.limits.maxUniqueHs6 };
  }

  const ip = getClientIp(req);
  const day = utcDayKey(nowMs);
  let bucket = hs6DaySets.get(ip);
  if (!bucket || bucket.day !== day) {
    bucket = { day, codes: new Set<string>() };
    hs6DaySets.set(ip, bucket);
  }

  for (const code of hs6Codes) {
    bucket.codes.add(code);
  }

  return {
    ok: bucket.codes.size <= caller.limits.maxUniqueHs6,
    count: bucket.codes.size,
    limit: caller.limits.maxUniqueHs6,
  };
}

export async function callerMiddleware(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next,
): Promise<Response | undefined> {
  const caller = resolveCaller(c.req.raw, c.env);
  c.set("caller", caller);

  const nowMs = Date.now();

  // Body size guard
  const contentLength = Number(c.req.header("content-length") ?? "0");
  if (contentLength > caller.limits.maxBodyBytes) {
    return c.json(
      {
        error: "payload_too_large",
        message: `Request body exceeds ${caller.limits.maxBodyBytes} byte limit for ${caller.tier} tier.`,
      },
      413,
    );
  }

  if (caller.tier === "anonymous") {
    const ip = getClientIp(c.req.raw);
    const subnet = getSubnetPrefix(ip);
    const day = utcDayKey(nowMs);

    if (globalAnonDay.day !== day) {
      globalAnonDay = { day, count: 0 };
    }
    globalAnonDay.count += 1;
    if (globalAnonDay.count > ANONYMOUS_LIMITS.globalAnonReqPerDay) {
      return c.json(
        {
          error: "circuit_breaker_open",
          message: "Global anonymous daily request capacity reached. Try again tomorrow UTC.",
        },
        503,
      );
    }

    if (c.env?.RATE_LIMITER) {
      const { success } = await c.env.RATE_LIMITER.limit({ key: `anon:${ip}` });
      if (!success) {
        c.set("rateLimit", {
          limit: caller.limits.reqPerMin,
          remaining: 0,
          resetEpochSec: Math.ceil((nowMs + 60_000) / 1000),
        });
        return c.json(
          {
            error: "rate_limit_exceeded",
            message: `Anonymous burst limit (${caller.limits.reqPerMin} req/min) exceeded.`,
          },
          429,
        );
      }
    }

    const minWin = incrementWindow(minuteBuckets, ip, 60_000, nowMs);
    const dayWin = incrementWindow(dayBuckets, `${ip}:${day}`, 86_400_000, nowMs);
    const subWin = incrementWindow(subnetDayBuckets, `${subnet}:${day}`, 86_400_000, nowMs);

    const remaining = Math.max(0, caller.limits.reqPerMin - minWin.count);
    c.set("rateLimit", {
      limit: caller.limits.reqPerMin,
      remaining,
      resetEpochSec: Math.ceil(minWin.resetAt / 1000),
    });

    if (minWin.count > caller.limits.reqPerMin) {
      return c.json(
        {
          error: "rate_limit_exceeded",
          message: `Anonymous burst limit (${caller.limits.reqPerMin} req/min) exceeded.`,
        },
        429,
      );
    }

    if (dayWin.count > caller.limits.reqPerDay) {
      return c.json(
        {
          error: "daily_limit_exceeded",
          message: `Anonymous daily limit (${caller.limits.reqPerDay} req/day per IP) exceeded.`,
        },
        429,
      );
    }

    if (subWin.count > ANONYMOUS_LIMITS.subnetReqPerDay) {
      return c.json(
        {
          error: "subnet_limit_exceeded",
          message: `Anonymous subnet daily limit (${ANONYMOUS_LIMITS.subnetReqPerDay} req/day) exceeded.`,
        },
        429,
      );
    }
  } else {
    c.set("rateLimit", {
      limit: caller.limits.reqPerMin,
      remaining: caller.limits.reqPerMin,
      resetEpochSec: Math.ceil((nowMs + 60_000) / 1000),
    });
  }

  await next();
  return undefined;
}
