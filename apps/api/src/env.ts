import type { Caller } from "./middleware/caller.js";

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  FX_KV?: KVNamespace;
  RATE_LIMITER?: RateLimiterBinding;
  INTERNAL_API_KEY?: string;
}

export interface RateLimitState {
  limit: number;
  remaining: number;
  resetEpochSec: number;
}

export interface AppVariables {
  caller: Caller;
  requestId: string;
  rateLimit: RateLimitState;
}
