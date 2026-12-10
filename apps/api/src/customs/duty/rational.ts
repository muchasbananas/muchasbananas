/**
 * Exact rational arithmetic for duty evaluation: a value is a fraction of two bigints, always
 * reduced, with a positive denominator. No floating point is used anywhere in a duty computation;
 * a number enters only through `fromDecimal`, which reads its decimal text exactly.
 */

export interface Rational {
  readonly n: bigint;
  readonly d: bigint;
}

const abs = (x: bigint) => (x < 0n ? -x : x);

function gcd(a: bigint, b: bigint): bigint {
  let x = abs(a);
  let y = abs(b);
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

export function rational(n: bigint, d = 1n): Rational {
  if (d === 0n) throw new RangeError("Division by zero");
  const sign = d < 0n ? -1n : 1n;
  const g = gcd(n, d) || 1n;
  return { n: (sign * n) / g, d: (sign * d) / g };
}

export const ZERO = rational(0n);
export const ONE = rational(1n);

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

/**
 * Reads a decimal string ("2.9", "-0.125") or a JSON number exactly. A number is read through its
 * shortest round-trip text (`String(2.9)` is "2.9"), which is the decimal the rule file states.
 */
export function fromDecimal(value: string | number): Rational {
  const text = typeof value === "number" ? numberText(value) : value;
  const m = DECIMAL.exec(text);
  if (!m) throw new RangeError(`Not a decimal: ${text}`);
  const frac = m[3] ?? "";
  const n = BigInt(`${m[2]}${frac}`) * (m[1] ? -1n : 1n);
  return rational(n, 10n ** BigInt(frac.length));
}

function numberText(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError(`Expected a finite number, got ${value}`);
  const text = String(value);
  if (!/e/i.test(text)) return text;
  // 1e-7 and similar: expand the exponent exactly.
  const [mant = "", expText = "0"] = text.toLowerCase().split("e");
  const exp = Number(expText);
  const neg = mant.startsWith("-");
  const [int = "", frac = ""] = mant.replace("-", "").split(".");
  const digits = int + frac;
  const point = int.length + exp;
  const out =
    point <= 0
      ? `0.${"0".repeat(-point)}${digits}`
      : point >= digits.length
        ? digits + "0".repeat(point - digits.length)
        : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return (neg ? "-" : "") + out;
}

export const add = (a: Rational, b: Rational) => rational(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Rational, b: Rational) => rational(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Rational, b: Rational) => rational(a.n * b.n, a.d * b.d);
export const div = (a: Rational, b: Rational) => rational(a.n * b.d, a.d * b.n);
export const cmp = (a: Rational, b: Rational) => {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
};
export const eq = (a: Rational, b: Rational) => cmp(a, b) === 0;
export const min = (a: Rational, b: Rational) => (cmp(a, b) <= 0 ? a : b);
export const max = (a: Rational, b: Rational) => (cmp(a, b) >= 0 ? a : b);

/** Rounding modes the duty rounding table (rounding.ts) may name. */
export type RoundingMode = "half_away_from_zero" | "half_even" | "down" | "up";

/** Rounds to an integer with the given mode. */
export function roundInteger(r: Rational, mode: RoundingMode): bigint {
  const q = r.n / r.d; // truncates toward zero
  const rem = r.n - q * r.d;
  if (rem === 0n) return q;
  const sign = r.n < 0n ? -1n : 1n;
  const twice = abs(rem) * 2n;
  switch (mode) {
    case "down":
      return q;
    case "up":
      return q + sign;
    case "half_away_from_zero":
      return twice >= r.d ? q + sign : q;
    case "half_even":
      if (twice > r.d) return q + sign;
      if (twice < r.d) return q;
      return q % 2n === 0n ? q : q + sign;
  }
}

/** Exact decimal text, or null when the value has no finite decimal expansion. */
export function toDecimalString(r: Rational): string | null {
  let d = r.d;
  let twos = 0;
  let fives = 0;
  while (d % 2n === 0n) {
    d /= 2n;
    twos++;
  }
  while (d % 5n === 0n) {
    d /= 5n;
    fives++;
  }
  if (d !== 1n) return null;
  const places = Math.max(twos, fives);
  const scaled = abs(r.n) * (10n ** BigInt(places) / r.d);
  const digits = scaled.toString().padStart(places + 1, "0");
  const int = digits.slice(0, digits.length - places);
  const frac = digits.slice(digits.length - places).replace(/0+$/, "");
  return `${r.n < 0n ? "-" : ""}${int}${frac ? `.${frac}` : ""}`;
}

/** A JSON number for output fields (rates); exact for every decimal a rule file can state. */
export function toNumber(r: Rational): number {
  const text = toDecimalString(r);
  return text === null ? Number(r.n) / Number(r.d) : Number(text);
}
