import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planAssignments, type PlanAgent, type PlanRequest } from "./assign.ts";

const agent = (id: number, over: Partial<PlanAgent> = {}): PlanAgent => ({
  id,
  active: true,
  capacity: 5,
  skills: [],
  openCount: 0,
  lastAssignedSeq: 0,
  ...over,
});

const req = (id: number, over: Partial<PlanRequest> = {}): PlanRequest => ({
  id,
  priority: "normal",
  skill: null,
  ...over,
});

const pairs = (plan: ReturnType<typeof planAssignments>) =>
  plan.map((a) => [a.requestId, a.agentId]);

describe("planAssignments", () => {
  it("serves higher priority first, FIFO by id within a priority", () => {
    const plan = planAssignments(
      [req(1, { priority: "low" }), req(2), req(3, { priority: "urgent" }), req(4), req(5, { priority: "high" })],
      [agent(1, { capacity: 5 })],
      0,
    );
    assert.deepEqual(plan.map((a) => a.requestId), [3, 5, 2, 4, 1]);
    assert.deepEqual(plan.map((a) => a.seq), [1, 2, 3, 4, 5]);
  });

  it("picks the least-loaded agent", () => {
    const plan = planAssignments([req(1)], [agent(1, { openCount: 2 }), agent(2, { openCount: 1 })], 0);
    assert.deepEqual(pairs(plan), [[1, 2]]);
  });

  it("breaks load ties by oldest last assignment, then lowest id (round robin)", () => {
    const agents = [agent(1, { lastAssignedSeq: 9 }), agent(2, { lastAssignedSeq: 4 }), agent(3, { lastAssignedSeq: 4 })];
    const plan = planAssignments([req(1), req(2), req(3), req(4)], agents, 9);
    
    assert.deepEqual(pairs(plan), [[1, 2], [2, 3], [3, 1], [4, 2]]);
    assert.deepEqual(plan.map((a) => a.seq), [10, 11, 12, 13]);
  });

  it("never exceeds capacity and leaves the overflow queued", () => {
    const plan = planAssignments([req(1), req(2), req(3)], [agent(1, { capacity: 1 }), agent(2, { capacity: 2, openCount: 1 })], 0);
    assert.deepEqual(pairs(plan), [[1, 1], [2, 2]]);
  });

  it("skips inactive agents", () => {
    const plan = planAssignments([req(1)], [agent(1, { active: false }), agent(2, { openCount: 3 })], 0);
    assert.deepEqual(pairs(plan), [[1, 2]]);
  });

  it("only gives skill requests to agents with that skill", () => {
    const plan = planAssignments(
      [req(1, { skill: "billing" }), req(2)],
      [agent(1), agent(2, { skills: ["billing", "tech"], openCount: 4 })],
      0,
    );
    assert.deepEqual(pairs(plan), [[1, 2], [2, 1]]);
  });

  it("does not let an unservable request block the ones behind it", () => {
    const plan = planAssignments(
      [req(1, { priority: "urgent", skill: "legal" }), req(2, { priority: "low" })],
      [agent(1)],
      0,
    );
    assert.deepEqual(pairs(plan), [[2, 1]]);
  });

  it("returns nothing when there are no agents", () => {
    assert.deepEqual(planAssignments([req(1)], [], 0), []);
  });

  it("is deterministic regardless of input order and does not mutate inputs", () => {
    const requests = [req(4, { priority: "high" }), req(1), req(7, { skill: "tech" }), req(2, { priority: "urgent" }), req(9), req(3)];
    const agents = [agent(3, { skills: ["tech"] }), agent(1, { capacity: 2 }), agent(2, { lastAssignedSeq: 1 })];
    const frozen = JSON.stringify({ requests, agents });

    const expected = planAssignments(requests, agents, 1);
    for (let i = 0; i < 20; i++) {
      
      const r = [...requests.slice(i % requests.length), ...requests.slice(0, i % requests.length)];
      const a = [...agents.slice(i % agents.length), ...agents.slice(0, i % agents.length)];
      assert.deepEqual(planAssignments(r.reverse(), a, 1), expected);
    }
    assert.equal(JSON.stringify({ requests, agents }), frozen);
  });
});
