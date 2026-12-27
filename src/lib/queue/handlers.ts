
import { QueueError, validation } from "./errors.ts";
import type { QueueStore } from "./store.ts";
import * as v from "./validate.ts";

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

async function body(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw validation("Request body must be valid JSON.");
  }
}

async function run(fn: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof QueueError) {
      return json({ error: { code: e.code, message: e.message } }, e.status);
    }
    console.error(e);
    return json({ error: { code: "internal_error", message: "Something went wrong." } }, 500);
  }
}

export function createHandlers(store: () => QueueStore) {
  return {
    getState: () => run(() => json(store().snapshot())),

    listRequests: (req: Request) =>
      run(() => {
        const status = v.status(new URL(req.url).searchParams.get("status"));
        return json({ requests: store().listRequests(status) });
      }),

    createRequest: (req: Request) =>
      run(async () => json({ request: store().createRequest(v.newRequest(await body(req))) }, 201)),

    getRequest: (id: string) => run(() => json({ request: store().getRequest(v.id(id)) })),

    actOnRequest: (req: Request, id: string) =>
      run(async () => {
        const requestId = v.id(id);
        const action = v.requestAction(await body(req));
        return json({ request: store().applyAction(requestId, action) });
      }),

    listAgents: () => run(() => json({ agents: store().listAgents() })),

    createAgent: (req: Request) =>
      run(async () => json({ agent: store().createAgent(v.newAgent(await body(req))) }, 201)),

    getAgent: (id: string) => run(() => json({ agent: store().getAgent(v.id(id)) })),

    updateAgent: (req: Request, id: string) =>
      run(async () => {
        const agentId = v.id(id);
        const patch = v.agentPatch(await body(req));
        return json({ agent: store().updateAgent(agentId, patch) });
      }),
  };
}
