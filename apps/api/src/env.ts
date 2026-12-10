import type { Caller } from "./middleware/caller.js";

export const SERVICE_BINDING_CALL = Symbol("serviceBindingCall");

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  [SERVICE_BINDING_CALL]?: true;
  FX_KV?: KVNamespace;
  /** The duty store (D1 `muchasbananas-duty`, written by the ingest Worker). */
  DUTY_DB?: D1Database;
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
