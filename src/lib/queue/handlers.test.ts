import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { createHandlers } from "./handlers.ts";
import { QueueStore } from "./store.ts";

const store = new QueueStore(":memory:");
const api = createHandlers(() => store);
after(() => store.close());

const post = (body: unknown) =>
  new Request("http://test/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("HTTP handlers", () => {
  it("creates an agent and a request, and the request is assigned", async () => {
    const agentRes = await api.createAgent(post({ name: "Ada", skills: "Billing, tech", capacity: 2 }));
    assert.equal(agentRes.status, 201);
    const { agent } = await agentRes.json();
    assert.deepEqual(agent.skills, ["billing", "tech"]);

    const res = await api.createRequest(post({ title: "  Printer on fire ", priority: "urgent" }));
    assert.equal(res.status, 201);
    const { request } = await res.json();
    assert.equal(request.title, "Printer on fire");
    assert.equal(request.status, "assigned");
    assert.equal(request.assigneeId, agent.id);
    assert.equal(res.headers.get("cache-control"), "no-store");
  });

  it("resolves through PATCH-style actions and reports conflicts", async () => {
    const ok = await api.actOnRequest(post({ action: "resolve" }), "1");
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).request.status, "resolved");

    const again = await api.actOnRequest(post({ action: "resolve" }), "1");
    assert.equal(again.status, 409);
    assert.equal((await again.json()).error.code, "conflict");
  });

  it("returns 400 for invalid input with a readable message", async () => {
    const cases: [Promise<Response>, RegExp][] = [
      [api.createRequest(post({ title: "" })), /title is required/],
      [api.createRequest(post({ title: "x", priority: "asap" })), /priority must be one of/],
      [api.createRequest(post("{not json")), /valid JSON/],
      [api.createAgent(post({ name: "Bo", capacity: 0 })), /capacity/],
      [api.actOnRequest(post({ action: "explode" }), "1"), /action must be one of/],
      [api.getRequest("abc"), /positive integer/],
      [api.listRequests(new Request("http://test/api?status=lost")), /status must be one of/],
    ];
    for (const [pending, message] of cases) {
      const res = await pending;
      assert.equal(res.status, 400);
      assert.match((await res.json()).error.message, message);
    }
  });

  it("returns 404 for unknown resources", async () => {
    assert.equal((await api.getRequest("42")).status, 404);
    assert.equal((await api.updateAgent(post({ active: false }), "42")).status, 404);
  });

  it("serves a snapshot with stats and filters requests by status", async () => {
    await api.createRequest(post({ title: "needs legal", skill: "legal" }));
    const state = await (await api.getState()).json();
    assert.deepEqual(state.stats, { queued: 1, assigned: 0, resolved: 1, cancelled: 0 });
    assert.equal(state.agents[0].openCount, 0);

    const queued = await (await api.listRequests(new Request("http://test/api?status=queued"))).json();
    assert.deepEqual(queued.requests.map((r: { title: string; queuePosition: number }) => [r.title, r.queuePosition]), [["needs legal", 1]]);
  });
});
