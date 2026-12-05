import type { RulePack } from "../rulepack.js";
import type {
  Blocker,
  BuyerType,
  CarrierHint,
  Incoterms,
  QuoteItemInput,
  RequiredDocument,
  RequirementsRequest,
} from "../schemas.js";

export interface DestinationContext {
  country: string;
  region?: string | null;
  tariffJurisdiction: string | null;
}

export interface ReducedVatRule {
  ratePct: number;
  reason: string;
  citation?: string;
  sourceUrl?: string;
}

export interface ShipmentContext {
  asOf: string;
  originCountry: string;
  destination: DestinationContext;
  incoterms: Incoterms;
  buyerType: BuyerType;
  merchantCompliance?: RequirementsRequest["merchantCompliance"];
  rulePack: RulePack;
}

export interface VerticalClassification {
  hs6: string;
  /**
   * Candidate national codes per destination tariff jurisdiction (10 digits). More than one means
   * the classification is unclear between them; `unclear` then says why and names the rulings.
   */
  codes?: Record<string, string[]>;
  unclear?: Record<string, string>;
  description?: string;
}

export interface VerticalComplianceResult {
  carrierHints: CarrierHint[];
  requiredDocuments: RequiredDocument[];
  blockers: Blocker[];
}

export interface VerticalPack<TAttrs = unknown> {
  id: string;
  classify?(attrs: TAttrs): VerticalClassification;
  taxOverride?(item: QuoteItemInput, dest: DestinationContext): ReducedVatRule | null;
  compliance(shipment: ShipmentContext, item: QuoteItemInput): VerticalComplianceResult;
}
