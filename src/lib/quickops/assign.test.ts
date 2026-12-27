import assert from "node:assert/strict";
import { test } from "node:test";
import { compareIds, planAssignments } from "./assign.ts";
import type { Agent, QueueRequest } from "./types.ts";

const agent = (id: string, skills: string[], capacityPoints: number): Agent => ({
  id,
  name: id,
  skills,
  capacityPoints,
});

let t = 0;
const req = (id: string, over: Partial<QueueRequest> = {}): QueueRequest => ({
  id,
  title: id,
  priority: 2,
  createdAt: new Date(Date.UTC(2026, 10, 10, 9, t++)).toISOString(),
  skill: "api",
  effortPoints: 1,
  assignedAgentId: null,
  unassignedReason: null,
  ...over,
});

test("skill mismatch records no_matching_skill even when capacity is free", () => {
  const { summary } = planAssignments([agent("A1", ["api"], 10)], [req("R1", { skill: "security" })]);
  assert.equal(summary.assignedCount, 0);
  assert.deepEqual(summary.unassigned, [{ requestId: "R1", reason: "no_matching_skill" }]);
});

test("insufficient capacity records no_capacity when the skill exists", () => {
  const { summary } = planAssignments(
    [agent("A1", ["api"], 2), agent("A2", ["ui"], 9)],
    [req("R1", { effortPoints: 3 })],
  );
  assert.deepEqual(summary.unassigned, [{ requestId: "R1", reason: "no_capacity" }]);
});

test("capacity equal to effort is enough", () => {
  const { summary } = planAssignments([agent("A1", ["api"], 3)], [req("R1", { effortPoints: 3 })]);
  assert.deepEqual(summary.assigned, [{ requestId: "R1", agentId: "A1" }]);
});

test("existing assignments use capacity and are not re-decided", () => {
  const { decisions, summary } = planAssignments(
    [agent("A1", ["api"], 4)],
    [req("R1", { effortPoints: 3, assignedAgentId: "A1" }), req("R2", { effortPoints: 2 })],
  );
  assert.deepEqual(decisions.map((d) => d.requestId), ["R2"]);
  assert.deepEqual(summary.unassigned, [{ requestId: "R2", reason: "no_capacity" }]);
});

test("picks the agent with the most capacity left after assignment", () => {
  const { summary } = planAssignments(
    [agent("A1", ["api"], 4), agent("A2", ["api"], 5)],
    [req("R1", { effortPoints: 3 })],
  );
  assert.deepEqual(summary.assigned, [{ requestId: "R1", agentId: "A2" }]);
});

test("ties on remaining capacity go to the lowest agent ID, regardless of input order", () => {
  const agents = [agent("A3", ["api"], 3), agent("A10", ["api"], 3), agent("A2", ["api"], 3)];
  const { summary } = planAssignments(agents, [req("R1")]);
  assert.deepEqual(summary.assigned, [{ requestId: "R1", agentId: "A2" }]);
});

test("processes by priority, then createdAt, then ID", () => {
  
  const agents = [agent("A1", ["api"], 1)];
  const at = "2026-11-10T09:00:00Z";
  const later = "2026-11-10T10:00:00Z";
  const cases: [QueueRequest[], string][] = [
    [[req("R1", { priority: 3 }), req("R2", { priority: 1 })], "R2"],
    [[req("R1", { createdAt: later }), req("R2", { createdAt: at })], "R2"],
    [[req("R100", { createdAt: at }), req("R99", { createdAt: at })], "R99"],
  ];
  for (const [requests, winner] of cases) {
    const { summary } = planAssignments(agents, requests);
    assert.deepEqual(summary.assigned, [{ requestId: winner, agentId: "A1" }]);
  }
});

test("createdAt is compared as a time, not as text", () => {
  
  const { summary } = planAssignments(
    [agent("A1", ["api"], 1)],
    [req("R2", { createdAt: "2026-11-10T09:00:00.500Z" }), req("R1", { createdAt: "2026-11-10T09:00:00Z" })],
  );
  assert.equal(summary.assigned[0].requestId, "R1");
});

test("an unassignable request does not block smaller ones behind it", () => {
  const { summary } = planAssignments(
    [agent("A1", ["api"], 2)],
    [req("R1", { priority: 1, effortPoints: 3 }), req("R2", { priority: 2, effortPoints: 2 })],
  );
  assert.deepEqual(summary.assigned, [{ requestId: "R2", agentId: "A1" }]);
  assert.deepEqual(summary.unassignedIds, ["R1"]);
});

test("compareIds orders numerically within a prefix", () => {
  assert.deepEqual(["R100", "R99", "R101"].sort(compareIds), ["R99", "R100", "R101"]);
  assert.deepEqual(["A10", "A2", "A1"].sort(compareIds), ["A1", "A2", "A10"]);
});
