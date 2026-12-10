/**
 * Valuation base: the amount a duty or tax is charged on, as an explicit list of components.
 * Country data names its import VAT base with a short name (`valuationBase`); this table is what
 * each name means. The duty base is the same list without the duty.
 */
import type { CountryVatRule } from "../schemas.js";
import type { BaseComponent } from "./catalogue.js";

export type { BaseComponent };

export const VALUATION_BASES: Record<CountryVatRule["valuationBase"], readonly BaseComponent[]> = {
  cif_plus_duty: ["goods", "shipping", "duty"],
  fob_plus_duty: ["goods", "duty"],
  cif: ["goods", "shipping"],
  goods_only: ["goods"],
};

/** A line's amounts in minor units. A component absent here counts as zero. */
export type BaseAmounts = Partial<Record<BaseComponent, number>>;

/** The sum of the listed components; each counts once. */
export function composeBase(components: readonly BaseComponent[], amounts: BaseAmounts): number {
  let total = 0;
  for (const c of new Set(components)) total += amounts[c] ?? 0;
  return total;
}

/** The customs value for duty: the import VAT base without the duty itself. */
export function dutyBaseOf(components: readonly BaseComponent[]): BaseComponent[] {
  return components.filter((c) => c !== "duty");
}

const COMPONENT_TEXT: Record<BaseComponent, string> = {
  goods: "the price of the goods",
  shipping: "the shipping charged",
  duty: "the duty",
  handlingFee: "the handling fee",
  brokerage: "the contractual brokerage",
};

/** "the price of the goods and the shipping charged". */
export function baseText(components: readonly BaseComponent[]): string {
  const parts = components.map((c) => COMPONENT_TEXT[c]);
  return parts.length <= 1
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
