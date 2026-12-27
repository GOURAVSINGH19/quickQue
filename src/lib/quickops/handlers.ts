
import { ApiError, validation } from "./errors.ts";
import type { QuickOpsStore } from "./store.ts";
import { parseListQuery, parseNewRequest } from "./validate.ts";

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.trim() === "") throw validation("Request body is required.");
  try {
    return JSON.parse(text);
  } catch {
    throw validation("Request body must be valid JSON.");
  }
}


const UNAVAILABLE_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "28P01", "28000", "3D000", "57P03"]);

function isUnavailable(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && UNAVAILABLE_CODES.has(code)) return true;
  return e instanceof AggregateError && e.errors.some(isUnavailable);
}

async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiError) {
      return json(
        { error: { code: e.code, message: e.message, ...(e.fields ? { fields: e.fields } : {}) } },
        e.status,
      );
    }
    if (isUnavailable(e)) {
      console.warn(`[quickops] database unavailable: ${(e as Error).message}`);
      return json(
        { error: { code: "database_unavailable", message: "Cannot reach the PostgreSQL database. Check DATABASE_URL and that the server is running." } },
        503,
      );
    }
    console.error(e);
    return json({ error: { code: "internal_error", message: "Something went wrong." } }, 500);
  }
}

export function createHandlers(store: () => Promise<QuickOpsStore>) {
  return {
    
    getState: () =>
      handle(async () => {
        const s = await store();
        const [agents, requests] = await Promise.all([s.listAgents(), s.listRequests()]);
        return json({ agents, requests });
      }),

    
    listAgents: () => handle(async () => json({ agents: await (await store()).listAgents() })),

    
    getAgent: (id: string) => handle(async () => json({ agent: await (await store()).getAgent(id) })),

    
    listRequests: (req: Request) =>
      handle(async () => {
        const { priority, assignment } = parseListQuery(new URL(req.url).searchParams);
        const requests = (await (await store()).listRequests())
          .filter((r) => priority === null || r.priority === priority)
          .filter(
            (r) =>
              assignment === "all" ||
              (assignment === "assigned" ? r.assignedAgentId !== null : r.assignedAgentId === null),
          );
        return json({ requests });
      }),

    
    getRequest: (id: string) =>
      handle(async () => json({ request: await (await store()).getRequest(id) })),

    
    createRequest: (req: Request) =>
      handle(async () => {
        
        const input = parseNewRequest(await readJson(req));
        return json({ request: await (await store()).createRequest(input) }, 201);
      }),

    
    runAssignment: () =>
      handle(async () => json({ summary: await (await store()).runAssignment() })),
  };
}
