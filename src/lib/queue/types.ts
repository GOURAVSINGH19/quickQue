export const PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const STATUSES = ["queued", "assigned", "resolved", "cancelled"] as const;
export type Status = (typeof STATUSES)[number];


export const PRIORITY_RANK: Record<Priority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

export interface Agent {
  id: number;
  name: string;
  skills: string[];
  capacity: number;
  active: boolean;
  
  lastAssignedSeq: number;
  createdAt: string;
}

export interface QueueRequest {
  id: number;
  title: string;
  description: string;
  priority: Priority;
  
  skill: string | null;
  status: Status;
  assigneeId: number | null;
  
  assignedSeq: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentWithLoad extends Agent {
  openCount: number;
}
