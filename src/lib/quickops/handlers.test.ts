import assert from "node:assert/strict";
import { join } from "node:path";
import { after, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { loadSeed } from "./db.ts";
import { createHandlers } from "./handlers.ts";
import { QuickOpsStore } from "./store.ts";
import { pgliteDatabase } from "./testing.ts";

const seed = loadSeed(join(import.meta.dirname, "..", "..", "..", "seed", "seed.json"));
const open: QuickOpsStore[] = [];
after(() => Promise.all(open.map((s) => s.close())));


async function setup() {
  const store = await QuickOpsStore.open(pgliteDatabase(new PGlite()), { seed });
  open.push(store);
  return { store, api: createHandlers(async () => store) };
}

const post = (body: string) =>
  new Request("http://x/api/quickops/requests", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
const valid = { title: "Broken button", priority: 2, skill: "ui", effortPoints: 2 };

test("creates a request with a server-generated id and createdAt", async () => {
  const { api } = await setup();
  const res = await api.createRequest(post(JSON.stringify({ ...valid, id: "HACK", createdAt: "1999" })));
  assert.equal(res.status, 201);
  const { request } = await res.json();
  assert.equal(request.id, "R110");
  assert.notEqual(request.createdAt, "1999");
  assert.equal(request.assignedAgentId, null);
});

test("trims the title before checking its length", async () => {
  const { api } = await setup();
  const res = await api.createRequest(post(JSON.stringify({ ...valid, title: "   ab   " })));
  assert.equal(res.status, 400);
});

test("rejects each invalid field with a message", async () => {
  const { api, store } = await setup();
  const cases: [Record<string, unknown>, string][] = [
    [{ ...valid, title: "ab" }, "title"],
    [{ ...valid, title: "x".repeat(121) }, "title"],
    [{ ...valid, title: undefined }, "title"],
    [{ ...valid, priority: 0 }, "priority"],
    [{ ...valid, priority: 4 }, "priority"],
    [{ ...valid, priority: "1" }, "priority"],
    [{ ...valid, priority: 1.5 }, "priority"],
    [{ ...valid, skill: "devops" }, "skill"],
    [{ ...valid, skill: "API" }, "skill"],
    [{ ...valid, effortPoints: 0 }, "effortPoints"],
    [{ ...valid, effortPoints: 6 }, "effortPoints"],
    [{ ...valid, effortPoints: 2.5 }, "effortPoints"],
  ];
  for (const [body, field] of cases) {
    const res = await api.createRequest(post(JSON.stringify(body)));
    assert.equal(res.status, 400, JSON.stringify(body));
    const { error } = await res.json();
    assert.equal(error.code, "validation_error");
    assert.ok(error.fields[field], `${field} message for ${JSON.stringify(body)}`);
  }
  assert.equal((await store.listRequests()).length, 9, "nothing invalid was stored");
});

test("title of exactly 3 and 120 characters is accepted", async () => {
  const { api } = await setup();
  for (const title of ["abc", "x".repeat(120)]) {
    const res = await api.createRequest(post(JSON.stringify({ ...valid, title })));
    assert.equal(res.status, 201);
  }
});

test("malformed, empty and non-object bodies get 400", async () => {
  const { api } = await setup();
  for (const body of ["{not json", "", "[]", "null", '"text"']) {
    const res = await api.createRequest(post(body));
    assert.equal(res.status, 400, body);
    assert.equal((await res.json()).error.code, "validation_error");
  }
});

test("run assignment returns a summary, and a repeat returns zero assigned", async () => {
  const { api } = await setup();
  const first = await (await api.runAssignment()).json();
  assert.equal(first.summary.assignedCount, 6);
  assert.deepEqual(first.summary.unassignedIds, ["R105", "R106", "R108"]);
  const second = await (await api.runAssignment()).json();
  assert.equal(second.summary.assignedCount, 0);
  assert.deepEqual(second.summary.unassignedIds, ["R105", "R106", "R108"]);
});

test("list filters by priority and assignment, and rejects bad filters", async () => {
  const { api } = await setup();
  await api.runAssignment();
  const get = async (q: string) => api.listRequests(new Request(`http://x/api/quickops/requests?${q}`));
  const ids = async (q: string) => (await (await get(q)).json()).requests.map((r: { id: string }) => r.id);

  assert.deepEqual(await ids("priority=1"), ["R101", "R103", "R105"]);
  assert.deepEqual(await ids("assignment=unassigned"), ["R105", "R106", "R108"]);
  assert.deepEqual(await ids("priority=2&assignment=assigned"), ["R102", "R107"]);
  assert.equal((await get("priority=9")).status, 400);
  assert.equal((await get("assignment=maybe")).status, 400);
});

test("unknown request or agent id gives 404", async () => {
  const { api } = await setup();
  assert.equal((await api.getRequest("R999")).status, 404);
  assert.equal((await api.getAgent("A9")).status, 404);
  assert.equal((await api.getAgent("A1")).status, 200);
});

test("database outage gives 503, but bad input is still a 400", async () => {
  const down = createHandlers(() =>
    Promise.reject(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" })),
  );
  const res = await down.getState();
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, "database_unavailable");
  assert.equal((await down.createRequest(post("{bad"))).status, 400);
  assert.equal((await down.createRequest(post(JSON.stringify(valid)))).status, 503);
});
