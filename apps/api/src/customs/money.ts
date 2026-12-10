import type { MoneyOutput } from "./schemas.js";

const ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW"]);
const PERCENT_SCALE = 1_000_000n;
const FX_SCALE = 1_000_000n;

export function getCurrencyDecimals(currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 0 : 2;
}

export function money(amount: number, currency: string): MoneyOutput {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(`Monetary minor-unit amount must be a safe integer, got ${amount}`);
  }
  const code = currency.toUpperCase();
  return {
    amount,
    currency: code,
    decimals: getCurrencyDecimals(code),
  };
}

/**
 * Half-away-from-zero integer division for BigInt.
 */
export function divRoundHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new RangeError("Division by zero");
  }
  const neg = numerator < 0n !== denominator < 0n;
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;
  const q = absNum / absDen;
  const r = absNum % absDen;
  const rounded = r * 2n >= absDen ? q + 1n : q;
  return neg ? -rounded : rounded;
}

function toScaledBigInt(value: number, scale: bigint): bigint {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Expected finite number, got ${value}`);
  }
  return BigInt(Math.round(value * Number(scale)));
}

/**
 * Computes `round(amountMinor * ratePct / 100)` using exact BigInt arithmetic.
 */
export function percentOf(amountMinor: number, ratePct: number): number {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new RangeError(`Expected safe integer minor units, got ${amountMinor}`);
  }
  if (ratePct === 0 || amountMinor === 0) {
    return 0;
  }
  const scaledRate = toScaledBigInt(ratePct, PERCENT_SCALE);
  const numerator = BigInt(amountMinor) * scaledRate;
  const denominator = 100n * PERCENT_SCALE;
  return Number(divRoundHalfAwayFromZero(numerator, denominator));
}

/**
 * Strips included origin VAT from a gross minor-unit amount.
 * Guarantees `net + vatStripped === grossMinor`.
 */
export function stripIncludedVat(
  grossMinor: number,
  vatRatePct: number,
): { net: number; vatStripped: number } {
  if (!Number.isSafeInteger(grossMinor)) {
    throw new RangeError(`Expected safe integer minor units, got ${grossMinor}`);
  }
  if (vatRatePct <= 0 || grossMinor === 0) {
    return { net: grossMinor, vatStripped: 0 };
  }
  const scaledRate = toScaledBigInt(vatRatePct, PERCENT_SCALE);
  const numerator = BigInt(grossMinor) * 100n * PERCENT_SCALE;
  const denominator = 100n * PERCENT_SCALE + scaledRate;
  const net = Number(divRoundHalfAwayFromZero(numerator, denominator));
  return {
    net,
    vatStripped: grossMinor - net,
  };
}

/**
 * Converts integer minor units between two currencies using a base-EUR (or any common base) rate map.
 * Properly accounts for minor-unit decimal differences (e.g., EUR decimals=2 <-> JPY decimals=0).
 */
/** Thrown when a conversion needs a currency the FX table does not hold; the API maps it to 400. */
export class MissingFxRateError extends Error {
  readonly currency: string;
  constructor(currency: string) {
    super(`Missing FX rate for currency: ${currency}`);
    this.name = "MissingFxRateError";
    this.currency = currency;
  }
}

export function convertMoney(
  amountMinor: number,
  fromCurrency: string,
  toCurrency: string,
  fxRates: Record<string, number>,
): number {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new RangeError(`Expected safe integer minor units, got ${amountMinor}`);
  }
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to || amountMinor === 0) {
    return amountMinor;
  }
  const fromRate = fxRates[from];
  const toRate = fxRates[to];
  if (fromRate === undefined || fromRate <= 0) {
    throw new MissingFxRateError(from);
  }
  if (toRate === undefined || toRate <= 0) {
    throw new MissingFxRateError(to);
  }

  const fromDecimals = getCurrencyDecimals(from);
  const toDecimals = getCurrencyDecimals(to);

  const scaledFrom = toScaledBigInt(fromRate, FX_SCALE);
  const scaledTo = toScaledBigInt(toRate, FX_SCALE);

  const fromFactor = 10n ** BigInt(fromDecimals);
  const toFactor = 10n ** BigInt(toDecimals);

  // amountMinor / fromFactor * (toRate / fromRate) * toFactor
  const numerator = BigInt(amountMinor) * scaledTo * toFactor;
  const denominator = scaledFrom * fromFactor;

  return Number(divRoundHalfAwayFromZero(numerator, denominator));
}

/**
 * Remainder-safe proportional allocation using the Largest Remainder (Hamilton) method.
 * Guarantees `result.reduce((a, b) => a + b, 0) === totalMinor` for any integer total and non-negative weights.
 */
export function shareOut(totalMinor: number, weights: readonly number[]): number[] {
  if (!Number.isSafeInteger(totalMinor)) {
    throw new RangeError(`Expected safe integer totalMinor, got ${totalMinor}`);
  }
  const n = weights.length;
  if (n === 0) {
    return [];
  }
  if (totalMinor === 0) {
    return new Array<number>(n).fill(0);
  }

  for (const w of weights) {
    if (!Number.isFinite(w) || w < 0) {
      throw new RangeError(`Weights must be finite non-negative numbers, got ${w}`);
    }
  }

  const sign = totalMinor < 0 ? -1 : 1;
  const absTotal = BigInt(Math.abs(totalMinor));

  // Scale weights to BigInt to handle integer weights cleanly (and fractional weights if passed)
  const scaledWeights = weights.map((w) => BigInt(Math.round(w * 1_000_000)));
  let totalWeight = 0n;
  for (const sw of scaledWeights) {
    totalWeight += sw;
  }

  const effectiveWeights = totalWeight === 0n ? new Array<bigint>(n).fill(1n) : scaledWeights;
  const effectiveTotalWeight = totalWeight === 0n ? BigInt(n) : totalWeight;

  const floors: bigint[] = [];
  const remainders: { index: number; rem: bigint }[] = [];
  let sumFloors = 0n;

  for (let i = 0; i < n; i++) {
    const w = effectiveWeights[i] ?? 0n;
    const prod = absTotal * w;
    const fl = prod / effectiveTotalWeight;
    const rem = prod % effectiveTotalWeight;
    floors.push(fl);
    remainders.push({ index: i, rem });
    sumFloors += fl;
  }

  const leftover = Number(absTotal - sumFloors);
  remainders.sort((a, b) => {
    if (b.rem > a.rem) return 1;
    if (b.rem < a.rem) return -1;
    return a.index - b.index;
  });

  for (let i = 0; i < leftover; i++) {
    const target = remainders[i];
    if (target) {
      floors[target.index] = (floors[target.index] ?? 0n) + 1n;
    }
  }

  return floors.map((v) => sign * Number(v));
}
