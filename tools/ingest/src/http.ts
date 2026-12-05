import type { FetchFn } from "./types.js";

const DEFAULT_USER_AGENT = "muchasbananas-ingest/0.1 (+https://muchasbananas.com)";

export interface FetchOptions {
  fetchFn?: FetchFn;
  timeoutMs?: number;
  retries?: number;
  headers?: Record<string, string>;
}

export async function fetchWithRetry(url: string, options: FetchOptions = {}): Promise<Response> {
  const fetchFn: FetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const retries = options.retries ?? 2;

  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(url, {
        headers: {
          "User-Agent": DEFAULT_USER_AGENT,
          Accept: "*/*",
          ...options.headers,
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (response.ok) {
        return response;
      }

      if (response.status >= 500 || response.status === 429) {
        lastError = new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
      } else {
        throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      // Don't retry explicit 4xx errors
      if (
        err instanceof Error &&
        /^HTTP 4\d\d/.test(err.message) &&
        !/^HTTP 429/.test(err.message)
      ) {
        throw err;
      }
    }

    if (attempt < retries) {
      const delayMs = 250 * 2 ** attempt;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch ${url}`);
}

export async function fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const res = await fetchWithRetry(url, {
    ...options,
    headers: { Accept: "application/json", ...options.headers },
  });
  return (await res.json()) as T;
}

export async function fetchText(url: string, options: FetchOptions = {}): Promise<string> {
  const res = await fetchWithRetry(url, options);
  return await res.text();
}

export async function fetchArrayBuffer(
  url: string,
  options: FetchOptions = {},
): Promise<ArrayBuffer> {
  const res = await fetchWithRetry(url, options);
  return await res.arrayBuffer();
}
