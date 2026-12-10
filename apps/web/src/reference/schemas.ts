import { z } from "zod";

export const Iso2Schema = z
  .string()
  .regex(/^[A-Z]{2}$/, "Must be a 2-letter uppercase ISO 3166-1 alpha-2 country code");

export const CurrencyCodeSchema = z
  .string()
  .regex(/^[A-Z]{3}$/, "Must be a 3-letter uppercase ISO 4217 currency code");

export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Must be an ISO date in YYYY-MM-DD format");

export const Hs6Schema = z
  .string()
  .regex(/^\d{6}$/, "Must be a 6-digit Harmonized System (HS6) code");

export const OFFICIAL_GOV_DOMAIN_SUFFIXES: readonly string[] = [
  ".admin.ch",
  ".europa.eu",
  ".ris.bka.gv.at",
  ".legislatie.just.ro",
  ".anaf.ro",
  ".riksdagen.se",
  ".e-tar.lt",
  ".finlex.fi",
  ".vero.fi",
  ".gov.uk",
  ".usitc.gov",
  ".federalregister.gov",
  ".cbp.gov",
  ".fda.gov",
  ".ecfr.gov",
  ".govinfo.gov",
  ".federalregister.gov",
  ".customs.go.jp",
  ".nta.go.jp",
  ".cbsa-asfc.gc.ca",
  ".canada.ca",
  ".laws-lois.justice.gc.ca",
  ".gov.sg",
  ".iras.gov.sg",
  ".toll.no",
  ".skatteetaten.no",
  ".abf.gov.au",
  ".ato.gov.au",
  ".customs.govt.nz",
  ".ird.govt.nz",
  ".customs.go.kr",
  ".gov.il",
  // National statutes and tax-authority guidance cited on goods-rate pages
  ".boe.es",
  ".gesetze-im-internet.de",
  ".portaldasfinancas.gov.pt",
  ".lawreform.ie",
  // Electronic Irish Statute Book (Office of the Attorney General): Irish Acts and statutory instruments
  ".irishstatutebook.ie",
  ".revenue.ie",
  ".wetten.overheid.nl",
  ".riksdagen.se",
  ".finlex.fi",
  ".riigiteataja.ee",
  ".likumi.lv",
  ".e-tar.lt",
  ".retsinformation.dk",
  ".skat.dk",
  ".lovdata.no",
  ".pisrs.si",
  ".narodne-novine.nn.hr",
  ".njt.jog.gov.hu",
  ".nra.bg",
  ".dziennikustaw.gov.pl",
  ".e-sbirka.gov.cz",
  ".slov-lex.sk",
  ".minfin.fgov.be",
  ".impots.gouv.fr",
  ".pfi.public.lu",
  ".legilux.public.lu",
  ".normattiva.it",
  ".agenziaentrate.gov.it",
  ".legislation.mt",
  ".mtca.gov.mt",
  ".diavgeia.gov.gr",
];

export function isOfficialGovUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return OFFICIAL_GOV_DOMAIN_SUFFIXES.some(
      (suffix) => host === suffix.slice(1) || host.endsWith(suffix),
    );
  } catch {
    return false;
  }
}

export const GoodsRateRuleSchema = z
  .object({
    id: z.string().regex(/^[A-Z]{2}\.[a-z0-9.-]+$/),
    /** The goods covered, in words (shown in warnings and on the page). */
    goods: z.string().min(1),
    hsPrefixes: z.array(z.string().regex(/^\d{2,6}$/)).min(1),
    /**
     * Narrows the goods within `hsPrefixes`: the line must be of this vertical and match one of
     * the attribute sets (each key's value in the listed values). A line with no vertical
     * attributes cannot be decided, so the rule is reported as a possibility, not applied.
     */
    vertical: z
      .object({
        id: z.string().min(1),
        anyOf: z
          .array(z.record(z.string(), z.array(z.union([z.string(), z.boolean()])).min(1)))
          .min(1),
      })
      .optional(),
    /**
     * "reduced": the rate applies to every import of these goods. "conditional": it applies only
     * if `condition` holds, which the quote cannot verify, so the quote charges the standard rate
     * and warns. "standard": the law expressly leaves these goods at the standard rate.
     */
    kind: z.enum(["reduced", "conditional", "standard"]),
    ratePct: z.number().min(0),
    condition: z.string().min(1).optional(),
    /** Claims in the same file that prove the rule (rate, goods, condition, import). */
    claims: z.array(z.string().min(1)).min(1),
    effectiveFrom: IsoDateSchema,
    effectiveTo: IsoDateSchema.nullable(),
  })
  .superRefine((r, ctx) => {
    if ((r.kind === "conditional") !== (r.condition !== undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "condition is required for, and only for, kind conditional",
      });
    }
  });
export type GoodsRateRule = z.infer<typeof GoodsRateRuleSchema>;

export const ClaimLinkSchema = z.object({
  id: z.string(),
  kind: z.enum(["fact", "policy"]),
  url: z.string().url(),
});
export type ClaimLink = z.infer<typeof ClaimLinkSchema>;
