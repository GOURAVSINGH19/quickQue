export const SKILLS = ["api", "ui", "data", "security"] as const;
export type Skill = (typeof SKILLS)[number];

export const PRIORITIES = [1, 2, 3] as const;
export type Priority = (typeof PRIORITIES)[number];

export type UnassignedReason = "no_matching_skill" | "no_capacity";

export interface Agent {
  id: string;
  name: string;
  skills: string[];
  capacityPoints: number;
}

export interface AgentWithLoad extends Agent {
  
  usedPoints: number;
  remainingPoints: number;
}

export interface QueueRequest {
  id: string;
  title: string;
  priority: Priority;
  createdAt: string;
  skill: string;
  effortPoints: number;
  
  assignedAgentId: string | null;
  
  unassignedReason: UnassignedReason | null;
}

export interface RunSummary {
  assignedCount: number;
  assigned: { requestId: string; agentId: string }[];
  unassignedIds: string[];
  unassigned: { requestId: string; reason: UnassignedReason }[];
}

export interface SeedData {
  agents: Agent[];
  requests: Omit<QueueRequest, "assignedAgentId" | "unassignedReason">[];
}
