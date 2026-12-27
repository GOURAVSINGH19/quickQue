import { PRIORITY_RANK, type Priority } from "./types.ts";



export interface PlanRequest {
  id: number;
  priority: Priority;
  skill: string | null;
}

export interface PlanAgent {
  id: number;
  active: boolean;
  capacity: number;
  skills: readonly string[];
  openCount: number;
  lastAssignedSeq: number;
}

export interface Assignment {
  requestId: number;
  agentId: number;
  seq: number;
}

export function compareRequests(a: PlanRequest, b: PlanRequest): number {
  return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.id - b.id;
}

function compareAgents(a: PlanAgent, b: PlanAgent): number {
  return (
    a.openCount - b.openCount ||
    a.lastAssignedSeq - b.lastAssignedSeq ||
    a.id - b.id
  );
}

export function isEligible(agent: PlanAgent, request: PlanRequest): boolean {
  if (!agent.active) return false;
  if (agent.openCount >= agent.capacity) return false;
  if (request.skill !== null && !agent.skills.includes(request.skill)) return false;
  return true;
}

export function planAssignments(
  queued: readonly PlanRequest[],
  agents: readonly PlanAgent[],
  lastSeq: number,
): Assignment[] {
  const pool = agents.map((a) => ({ ...a }));
  const ordered = [...queued].sort(compareRequests);
  const result: Assignment[] = [];
  let seq = lastSeq;

  for (const request of ordered) {
    let best: PlanAgent | undefined;
    for (const agent of pool) {
      if (!isEligible(agent, request)) continue;
      if (!best || compareAgents(agent, best) < 0) best = agent;
    }
    if (!best) continue;
    seq += 1;
    best.openCount += 1;
    best.lastAssignedSeq = seq;
    result.push({ requestId: request.id, agentId: best.id, seq });
  }
  return result;
}
