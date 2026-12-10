/**
 * Tariff ingest Worker (docs/duty-matrix-design.md §7.5). Each cron starts one Workflow instance
 * per source scheduled on it; the instance fetches and archives in a retried step. An instance can
 * also be started by hand: `wrangler workflows trigger muchasbananas-ingest '{"sourceId":"..."}'`.
 */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { runTaric } from "./eu/taric-run.js";
import { d1Storage, type IngestEnv, runSource } from "./ingest.js";
import { SOURCES, sourcesFor } from "./sources.js";
import { runHts } from "./us/hts-run.js";

export interface IngestParams {
  sourceId: string;
  /** The cron that started the run; "manual" for a run started by hand. */
  cron?: string;
}

export interface WorkerEnv extends IngestEnv {
  INGEST_WORKFLOW: Workflow<IngestParams>;
}

export class IngestWorkflow extends WorkflowEntrypoint<WorkerEnv, IngestParams> {
  override async run(event: WorkflowEvent<IngestParams>, step: WorkflowStep) {
    const source = SOURCES.find((s) => s.id === event.payload.sourceId);
    if (!source) throw new Error(`Unknown source ${event.payload.sourceId}`);
    const cron = event.payload.cron ?? "manual";
    const runner = {
      do: <T>(name: string, fn: () => Promise<T>) =>
        step.do(
          name,
          {
            timeout: "15 minutes",
            retries: { limit: 2, delay: "1 minute", backoff: "exponential" },
          },
          // Step results are stored as JSON; the ingest steps return plain data.
          fn as () => Promise<never>,
        ) as Promise<T>,
    };
    if (source.run === "eu.taric") return runTaric(this.env, runner, cron);
    if (source.run === "us.hts") return runHts(this.env, source, runner, cron);
    // runSource records its own run (ok, unchanged or error) and does not throw on a source
    // error, so the error run stays the record the freshness check reads.
    return step.do("fetch and archive", { timeout: "10 minutes" }, async () => {
      const result = await runSource(source, cron, d1Storage(this.env, source), fetch);
      return { sourceId: result.sourceId, status: result.status, error: result.error ?? null };
    });
  }
}

export default {
  async scheduled(controller, env) {
    await Promise.all(
      sourcesFor(controller.cron).map((s) =>
        env.INGEST_WORKFLOW.create({ params: { sourceId: s.id, cron: controller.cron } }),
      ),
    );
  },
} satisfies ExportedHandler<WorkerEnv>;
