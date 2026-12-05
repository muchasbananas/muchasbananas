import { WorkerEntrypoint } from "cloudflare:workers";
import { type Env, SERVICE_BINDING_CALL } from "./env.js";
import worker, { app } from "./index.js";

export class CustomsService extends WorkerEntrypoint<Env> {
  override fetch(request: Request): Response | Promise<Response> {
    return app.fetch(request, { ...this.env, [SERVICE_BINDING_CALL]: true }, this.ctx);
  }
}

export default worker;
