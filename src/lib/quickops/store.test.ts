import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";
import { loadSeed } from "./db.ts";
import { QuickOpsStore } from "./store.ts";
import { backends, type TestDb } from "./testing.ts";

const seed = loadSeed(join(import.meta.dirname, "..", "..", "..", "seed", "seed.json"));
const fixedNow = () => new Date("2026-12-01T00:00:00Z");


async function outcome(store: QuickOpsStore) {
  return Object.fromEntries(
    (await store.listRequests()).map((r) => [r.id, r.assignedAgentId ?? r.unassignedReason ?? "pending"]),
  );
}

for (const backend of backends) {
  describe(`store on ${backend.name}`, () => {
    async function withStore(fn: (store: QuickOpsStore, t: TestDb) => Promise<void>, persistent = false) {
      const t = await backend.create({ persistent });
      try {
        await fn(await QuickOpsStore.open(t.db, { seed, now: fixedNow }), t);
      } finally {
        await t.cleanup();
      }
    }

    test("seed loads with every request unassigned and not yet evaluated", () =>
      withStore(async (store) => {
        assert.equal((await store.listAgents()).length, 3);
        const requests = await store.listRequests();
        assert.equal(requests.length, 9);
        assert.ok(requests.every((r) => r.assignedAgentId === null && r.unassignedReason === null));
        assert.equal(requests[0].createdAt, "2026-11-10T09:00:00.000Z");
      }));

    test("first run on the seed gives the expected assignments and reasons", () =>
      withStore(async (store) => {
        const summary = await store.runAssignment();
        assert.equal(summary.assignedCount, 6);
        assert.deepEqual(summary.unassignedIds, ["R105", "R106", "R108"]);
        assert.deepEqual(await outcome(store), {
          R101: "A2", 
          R103: "A3", 
          R105: "no_matching_skill", 
          R102: "A1",
          R106: "no_capacity", 
          R107: "A1",
          R108: "no_capacity", 
          R104: "A2",
          R109: "A2", 
        });
        assert.deepEqual(
          (await store.listAgents()).map((a) => [a.id, a.usedPoints, a.remainingPoints]),
          [["A1", 4, 0], ["A2", 5, 0], ["A3", 2, 1]],
        );
      }));

    test("a second run with no changes assigns nothing and leaves the same state", () =>
      withStore(async (store) => {
        await store.runAssignment();
        const before = { agents: await store.listAgents(), requests: await store.listRequests() };
        const again = await store.runAssignment();
        assert.equal(again.assignedCount, 0);
        assert.deepEqual(again.unassignedIds, ["R105", "R106", "R108"]);
        assert.deepEqual({ agents: await store.listAgents(), requests: await store.listRequests() }, before);
      }));

    test("two runs at the same time still assign each request once", () =>
      withStore(async (store) => {
        const [a, b] = await Promise.all([store.runAssignment(), store.runAssignment()]);
        assert.deepEqual([a.assignedCount, b.assignedCount].sort(), [0, 6]);
        assert.equal((await outcome(store)).R109, "A2");
      }));

    test("a new request is processed on the next run without moving existing assignments", () =>
      withStore(async (store) => {
        await store.runAssignment();
        const before = await outcome(store);
        const created = await store.createRequest({ title: "Fix tooltip", priority: 1, skill: "ui", effortPoints: 1 });
        assert.equal(created.id, "R110");
        assert.equal(created.createdAt, "2026-12-01T00:00:00.000Z");
        assert.equal((await outcome(store)).R110, "pending");

        const summary = await store.runAssignment();
        assert.deepEqual(summary.assigned, [{ requestId: "R110", agentId: "A3" }]);
        const after = await outcome(store);
        for (const [id, value] of Object.entries(before)) assert.equal(after[id], value, id);
      }));

    test("generated IDs are unique, even for concurrent creates", () =>
      withStore(async (store) => {
        const input = { title: "Same", priority: 2 as const, skill: "api" as const, effortPoints: 1 };
        const created = await Promise.all([1, 2, 3].map(() => store.createRequest(input)));
        assert.deepEqual(created.map((r) => r.id).sort(), ["R110", "R111", "R112"]);
      }));

    test("data survives a reconnect, and the seed is not loaded twice", () =>
      withStore(async (store, t) => {
        await store.createRequest({ title: "Persist me", priority: 3, skill: "data", effortPoints: 1 });
        await store.runAssignment();
        const snapshot = await outcome(store);
        await store.close();

        const reopened = await QuickOpsStore.open(await t.reopen(), { seed, now: fixedNow });
        assert.equal((await reopened.listRequests()).length, 10);
        assert.deepEqual(await outcome(reopened), snapshot);
      }, true));

    test("database constraints reject an invalid row even if validation is bypassed", () =>
      withStore(async (_store, t) => {
        await assert.rejects(
          t.db.query(
            "INSERT INTO requests (id, title, priority, created_at, skill, effort_points) VALUES ('X1', 'ok title', 9, now(), 'api', 1)",
          ),
        );
      }));
  });
}
