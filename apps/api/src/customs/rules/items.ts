/**
 * Items for per-item amounts: lines that share the keys a declaration identifies goods by (tariff
 * classification, description and, where the declaration has the data element, origin). Regulation
 * (EU) 2026/2108, Art. 5(78) and Delegated Regulation (EU) 2015/2446, Art. 1(61) define them so
 * for the EU; the keys come from the rule data. Classification is HS6 only.
 */
import type { ItemKey } from "./catalogue.js";
import { listText } from "./text.js";

export interface ItemLine {
  id: string;
  hs6: string | null;
  description: string | null;
  originCountry: string | null;
}

export interface Item<L extends ItemLine> {
  key: string;
  lines: L[];
}

const KEY_ORDER: readonly ItemKey[] = ["hs6", "description", "origin"];

const KEY_TEXT: Record<ItemKey, string> = {
  hs6: "HS6 code",
  description: "description",
  origin: "origin",
};

function keyValue(line: ItemLine, key: ItemKey): string {
  switch (key) {
    case "hs6":
      return line.hs6 ?? `unclassified:${line.id}`;
    case "description":
      return line.description ?? "";
    case "origin":
      return line.originCountry ?? "";
  }
}

/** Groups lines into items, in order of first appearance. A line without an HS6 is its own item. */
export function groupItems<L extends ItemLine>(
  lines: readonly L[],
  keys: readonly ItemKey[],
): Item<L>[] {
  const groups = new Map<string, L[]>();
  for (const line of lines) {
    const key = KEY_ORDER.map((k) => (keys.includes(k) ? keyValue(line, k) : "")).join("|");
    const existing = groups.get(key);
    if (existing) existing.push(line);
    else groups.set(key, [line]);
  }
  return [...groups].map(([key, groupLines]) => ({ key, lines: groupLines }));
}

/** "HS6 code, description and origin". */
export function itemKeysText(keys: readonly ItemKey[]): string {
  return listText(KEY_ORDER.filter((k) => keys.includes(k)).map((k) => KEY_TEXT[k]));
}

/**
 * Whether leaving `dropped` out of the keys gives fewer items: the lines that would merge, and by
 * how many items the count falls. Null when it gives the same count.
 */
export function fewerItemsWithout<L extends ItemLine>(
  lines: readonly L[],
  keys: readonly ItemKey[],
  dropped: ItemKey,
): { lines: string[]; fewer: number } | null {
  const withKey = groupItems(lines, keys);
  const without = groupItems(
    lines,
    keys.filter((k) => k !== dropped),
  );
  if (without.length >= withKey.length) return null;
  return {
    lines: without
      .filter((g) => new Set(g.lines.map((l) => keyValue(l, dropped))).size > 1)
      .flatMap((g) => g.lines.map((l) => l.id)),
    fewer: withKey.length - without.length,
  };
}
