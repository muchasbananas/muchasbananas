import { eyewearVerticalPack } from "./eyewear.js";
import type { VerticalPack } from "./types.js";

const VERTICAL_REGISTRY: Record<string, VerticalPack> = {
  eyewear: eyewearVerticalPack,
};

export function getVerticalPack(id: string | undefined): VerticalPack | null {
  if (!id) {
    return null;
  }
  return VERTICAL_REGISTRY[id.toLowerCase()] ?? null;
}

export function listVerticalPacks(): string[] {
  return Object.keys(VERTICAL_REGISTRY);
}

export { eyewearVerticalPack } from "./eyewear.js";
export type {
  DestinationContext,
  ReducedVatRule,
  ShipmentContext,
  VerticalClassification,
  VerticalComplianceResult,
  VerticalPack,
} from "./types.js";
