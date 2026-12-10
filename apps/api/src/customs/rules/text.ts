/** Wording helpers shared by the rule types. */
import { getCurrencyDecimals } from "../money.js";

/** "EUR 150", "EUR 2.50", "JPY 10000": an amount in minor units, as the trace names it. */
export function formatMoney(m: { amount: number; currency: string }): string {
  const decimals = getCurrencyDecimals(m.currency);
  const scale = 10 ** decimals;
  const major =
    m.amount % scale === 0 ? String(m.amount / scale) : (m.amount / scale).toFixed(decimals);
  return `${m.currency} ${major}`;
}

/** Fills `{slot}` placeholders in rule data text. A slot with no value is an error in the data. */
export function fillText(template: string, slots: Record<string, string>): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (_, slot: string) => {
    const value = slots[slot];
    if (value === undefined) throw new Error(`rule text: no value for {${slot}} in "${template}"`);
    return value;
  });
}

/** "a", "a and b", "a, b and c". */
export function listText(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
