
import type { Agent, QueueRequest, RunSummary, UnassignedReason } from "./types.ts";


export function compareIds(a: string, b: string): number {
  const ma = /^(\D*)(\d+)$/.exec(a);
  const mb = /^(\D*)(\d+)$/.exec(b);
  if (ma && mb && ma[1] === mb[1]) {
    const diff = Number(ma[2]) - Number(mb[2]);
    if (diff !== 0) return diff;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}


export function compareRequests(a: QueueRequest, b: QueueRequest): number {
  return (
    a.priority - b.priority ||
    Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
    compareIds(a.id, b.id)
  );
}

export interface Decision {
  requestId: string;
  agentId: string | null;
  reason: UnassignedReason | null;
}


export function planAssignments(
  agents: readonly Agent[],
  requests: readonly QueueRequest[],
): { decisions: Decision[]; summary: RunSummary } {
  const remaining = new Map(agents.map((a) => [a.id, a.capacityPoints]));
  for (const r of requests) {
    if (r.assignedAgentId !== null && remaining.has(r.assignedAgentId)) {
      remaining.set(r.assignedAgentId, remaining.get(r.assignedAgentId)! - r.effortPoints);
    }
  }
  const sortedAgents = [...agents].sort((a, b) => compareIds(a.id, b.id));
  const queue = requests.filter((r) => r.assignedAgentId === null).sort(compareRequests);
  const decisions: Decision[] = [];

  for (const req of queue) {
    const skilled = sortedAgents.filter((a) => a.skills.includes(req.skill));
    if (skilled.length === 0) {
      decisions.push({ requestId: req.id, agentId: null, reason: "no_matching_skill" });
      continue;
    }
    let best: { id: string; after: number } | null = null;
    for (const agent of skilled) {
      const left = remaining.get(agent.id)!;
      if (left < req.effortPoints) continue;
      const after = left - req.effortPoints;
      
      if (best === null || after > best.after) best = { id: agent.id, after };
    }
    if (best === null) {
      decisions.push({ requestId: req.id, agentId: null, reason: "no_capacity" });
      continue;
    }
    remaining.set(best.id, best.after);
    decisions.push({ requestId: req.id, agentId: best.id, reason: null });
  }

  const assigned = decisions.flatMap((d) =>
    d.agentId !== null ? [{ requestId: d.requestId, agentId: d.agentId }] : [],
  );
  const unassigned = decisions.flatMap((d) =>
    d.reason !== null ? [{ requestId: d.requestId, reason: d.reason }] : [],
  );
  return {
    decisions,
    summary: {
      assignedCount: assigned.length,
      assigned,
      unassignedIds: unassigned.map((u) => u.requestId),
      unassigned,
    },
  };
}
