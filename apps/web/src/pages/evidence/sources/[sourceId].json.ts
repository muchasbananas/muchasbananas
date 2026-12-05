/** What the evidence viewer shows for one source: citation, snapshot and quotes (sourceIndex). */
import type { APIRoute, GetStaticPaths } from "astro";
import { sourceIndex } from "../../../../../api/src/customs/evidence";
import { SERVED_EVIDENCE } from "../../../lib/rules";

export const getStaticPaths = (() =>
  Object.keys(SERVED_EVIDENCE).map((sourceId) => ({
    params: { sourceId },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params }) => {
  const served = SERVED_EVIDENCE[params.sourceId ?? ""];
  if (!served) throw new Error(`No served evidence for ${params.sourceId}`);
  return new Response(JSON.stringify(sourceIndex(served)), {
    headers: { "Content-Type": "application/json" },
  });
};
