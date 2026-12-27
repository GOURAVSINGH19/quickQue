import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { QueueStore } from "./store.ts";
import type { NewAgentInput, NewRequestInput } from "./validate.ts";

const fixedClock = () => new Date("2026-01-01T00:00:00.000Z");
const agentIn = (name: string, over: Partial<NewAgentInput> = {}): NewAgentInput => ({
  name,
  skills: [],
  capacity: 2,
  active: true,
  ...over,
});
const reqIn = (title: string, over: Partial<NewRequestInput> = {}): NewRequestInput => ({
  title,
  description: "",
  priority: "normal",
  skill: null,
  ...over,
});

describe("QueueStore", () => {
  let store: QueueStore;
  beforeEach(() => {
    store?.close();
    store = new QueueStore(":memory:", { now: fixedClock });
  });
  after(() => store.close());

  it("queues requests until an agent exists, then assigns them in queue order", () => {
    store.createRequest(reqIn("a"));
    store.createRequest(reqIn("b", { priority: "urgent" }));
    assert.deepEqual(store.listRequests("queued").map((r) => [r.title, r.queuePosition]), [["a", 2], ["b", 1]]);

    const ada = store.createAgent(agentIn("Ada", { capacity: 1 }));
    const b = store.listRequests().find((r) => r.title === "b")!;
    assert.equal(b.status, "assigned");
    assert.equal(b.assigneeId, ada.id);
    assert.equal(store.getAgent(ada.id).openCount, 1);
    assert.equal(store.listRequests("queued")[0].title, "a");
  });

  it("resolving frees capacity and pulls in the next queued request", () => {
    const ada = store.createAgent(agentIn("Ada", { capacity: 1 }));
    const first = store.createRequest(reqIn("first"));
    const second = store.createRequest(reqIn("second"));
    assert.equal(store.getRequest(second.id).status, "queued");

    const resolved = store.applyAction(first.id, "resolve");
    assert.equal(resolved.status, "resolved");
    assert.equal(resolved.assigneeId, ada.id);
    const next = store.getRequest(second.id);
    assert.equal(next.status, "assigned");
    assert.equal(next.assigneeId, ada.id);
    assert.deepEqual(store.getRequest(first.id).events.map((e) => [e.type, e.agentId]), [
      ["created", null],
      ["assigned", ada.id],
      ["resolved", ada.id],
    ]);
  });

  it("round-robins between equally loaded agents", () => {
    const a = store.createAgent(agentIn("A", { capacity: 5 }));
    const b = store.createAgent(agentIn("B", { capacity: 5 }));
    const ids = ["1", "2", "3", "4"].map((t) => store.createRequest(reqIn(t)).id);
    store.applyAction(ids[0], "resolve"); 
    const fifth = store.createRequest(reqIn("5"));
    assert.deepEqual(ids.map((id) => store.getRequest(id).assigneeId), [a.id, b.id, a.id, b.id]);
    assert.equal(fifth.assigneeId, a.id);
  });

  it("deactivating an agent requeues its work and reassigns it", () => {
    const a = store.createAgent(agentIn("A"));
    const r = store.createRequest(reqIn("x"));
    assert.equal(r.assigneeId, a.id);

    store.updateAgent(a.id, { active: false });
    assert.equal(store.getRequest(r.id).status, "queued");

    const b = store.createAgent(agentIn("B"));
    const after = store.getRequest(r.id);
    assert.equal(after.assigneeId, b.id);
    assert.deepEqual(after.events.map((e) => e.type), ["created", "assigned", "requeued", "assigned"]);
  });

  it("assigns skill requests only to skilled agents and waits otherwise", () => {
    store.createAgent(agentIn("Generalist"));
    const r = store.createRequest(reqIn("refund", { skill: "billing" }));
    assert.equal(r.status, "queued");
    const billing = store.createAgent(agentIn("Bill", { skills: ["billing"] }));
    assert.equal(store.getRequest(r.id).assigneeId, billing.id);
  });

  it("rejects invalid transitions, unknown ids and duplicate names", () => {
    store.createAgent(agentIn("Ada"));
    const r = store.createRequest(reqIn("x"));
    store.applyAction(r.id, "cancel");
    assert.throws(() => store.applyAction(r.id, "resolve"), { status: 409 });
    assert.throws(() => store.applyAction(999, "cancel"), { status: 404 });
    assert.throws(() => store.createAgent(agentIn("ada")), { status: 409 });
    const queued = store.createRequest(reqIn("y", { skill: "nobody" }));
    assert.throws(() => store.applyAction(queued.id, "resolve"), { status: 409 });
  });

  it("produces identical assignments when the same operations are replayed", () => {
    const script = (s: QueueStore) => {
      s.createAgent(agentIn("A", { capacity: 2, skills: ["tech"] }));
      s.createAgent(agentIn("B", { capacity: 1 }));
      for (const [t, p, k] of [["1", "low", null], ["2", "urgent", "tech"], ["3", "normal", null], ["4", "high", null]] as const) {
        s.createRequest(reqIn(t, { priority: p, skill: k }));
      }
      s.applyAction(2, "resolve");
      s.updateAgent(2, { active: false });
      s.createRequest(reqIn("5", { priority: "urgent" }));
      return s.listRequests().map((r) => [r.id, r.status, r.assigneeId, r.assignedSeq]);
    };
    const other = new QueueStore(":memory:", { now: () => new Date() }); 
    try {
      assert.deepEqual(script(store), script(other));
    } finally {
      other.close();
    }
  });
});

describe("QueueStore persistence", () => {
  const dir = mkdtempSync(join(tmpdir(), "openque-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps requests, agents and the assignment sequence across restarts", () => {
    const path = join(dir, "q.db");
    const first = new QueueStore(path, { now: fixedClock });
    const a = first.createAgent(agentIn("A", { capacity: 3 }));
    const b = first.createAgent(agentIn("B", { capacity: 3 }));
    first.createRequest(reqIn("one"));
    first.close();

    const second = new QueueStore(path, { now: fixedClock });
    try {
      assert.equal(second.listAgents().length, 2);
      assert.equal(second.getRequest(1).assigneeId, a.id);
      
      const two = second.createRequest(reqIn("two"));
      assert.equal(two.assigneeId, b.id);
      assert.equal(two.assignedSeq, 2);
    } finally {
      second.close();
    }
  });
});
