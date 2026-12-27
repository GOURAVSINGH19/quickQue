import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { planAssignments, compareRequests } from "./assign.ts";
import { conflict, notFound } from "./errors.ts";
import type { Agent, AgentWithLoad, Priority, QueueRequest, Status } from "./types.ts";
import type { AgentPatch, NewAgentInput, NewRequestInput, RequestAction } from "./validate.ts";

export interface QueueEvent {
  id: number;
  requestId: number;
  type: "created" | "assigned" | "requeued" | "resolved" | "cancelled";
  agentId: number | null;
  at: string;
}

export interface Snapshot {
  agents: AgentWithLoad[];
  requests: (QueueRequest & { queuePosition: number | null })[];
  stats: Record<Status, number>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agents (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  skills            TEXT    NOT NULL DEFAULT '[]',
  capacity          INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 100),
  active            INTEGER NOT NULL DEFAULT 1,
  last_assigned_seq INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT    NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT    NOT NULL,
  description  TEXT    NOT NULL DEFAULT '',
  priority     TEXT    NOT NULL CHECK (priority IN ('urgent','high','normal','low')),
  skill        TEXT,
  status       TEXT    NOT NULL CHECK (status IN ('queued','assigned','resolved','cancelled')),
  assignee_id  INTEGER REFERENCES agents(id),
  assigned_seq INTEGER,
  created_at   TEXT    NOT NULL,
  updated_at   TEXT    NOT NULL,
  CHECK (status <> 'assigned' OR assignee_id IS NOT NULL),
  CHECK (status <> 'queued' OR assignee_id IS NULL)
);
CREATE INDEX IF NOT EXISTS requests_status ON requests(status);
CREATE INDEX IF NOT EXISTS requests_assignee ON requests(assignee_id, status);
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL REFERENCES requests(id),
  type       TEXT    NOT NULL,
  agent_id   INTEGER REFERENCES agents(id),
  at         TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS events_request ON events(request_id);
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT OR IGNORE INTO meta (key, value) VALUES ('assignment_seq', 0);
`;

type Row = Record<string, unknown>;

function toAgent(r: Row): AgentWithLoad {
  return {
    id: Number(r.id),
    name: String(r.name),
    skills: JSON.parse(String(r.skills)) as string[],
    capacity: Number(r.capacity),
    active: Number(r.active) === 1,
    lastAssignedSeq: Number(r.last_assigned_seq),
    createdAt: String(r.created_at),
    openCount: Number(r.open_count ?? 0),
  };
}

function toRequest(r: Row): QueueRequest {
  return {
    id: Number(r.id),
    title: String(r.title),
    description: String(r.description),
    priority: r.priority as Priority,
    skill: r.skill === null ? null : String(r.skill),
    status: r.status as Status,
    assigneeId: r.assignee_id === null ? null : Number(r.assignee_id),
    assignedSeq: r.assigned_seq === null ? null : Number(r.assigned_seq),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

const AGENT_SELECT = `
  SELECT a.*, (SELECT COUNT(*) FROM requests r
               WHERE r.assignee_id = a.id AND r.status = 'assigned') AS open_count
  FROM agents a`;

export interface StoreOptions {
  
  now?: () => Date;
}

export class QueueStore {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;

  constructor(path: string, options: StoreOptions = {}) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.now = options.now ?? (() => new Date());
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  

  listAgents(): AgentWithLoad[] {
    return this.db.prepare(`${AGENT_SELECT} ORDER BY a.id`).all().map(toAgent);
  }

  getAgent(id: number): AgentWithLoad {
    const row = this.db.prepare(`${AGENT_SELECT} WHERE a.id = ?`).get(id);
    if (!row) throw notFound(`Agent ${id} not found.`);
    return toAgent(row);
  }

  listRequests(status: Status | null = null): Snapshot["requests"] {
    const rows = status
      ? this.db.prepare("SELECT * FROM requests WHERE status = ? ORDER BY id").all(status)
      : this.db.prepare("SELECT * FROM requests ORDER BY id").all();
    const requests = rows.map(toRequest);
    const positions = new Map(
      requests
        .filter((r) => r.status === "queued")
        .sort(compareRequests)
        .map((r, i) => [r.id, i + 1] as const),
    );
    return requests.map((r) => ({ ...r, queuePosition: positions.get(r.id) ?? null }));
  }

  getRequest(id: number): QueueRequest & { events: QueueEvent[] } {
    const row = this.db.prepare("SELECT * FROM requests WHERE id = ?").get(id);
    if (!row) throw notFound(`Request ${id} not found.`);
    const events = this.db
      .prepare("SELECT * FROM events WHERE request_id = ? ORDER BY id")
      .all(id)
      .map((e) => ({
        id: Number(e.id),
        requestId: Number(e.request_id),
        type: e.type as QueueEvent["type"],
        agentId: e.agent_id === null ? null : Number(e.agent_id),
        at: String(e.at),
      }));
    return { ...toRequest(row), events };
  }

  snapshot(): Snapshot {
    const requests = this.listRequests();
    const stats: Record<Status, number> = { queued: 0, assigned: 0, resolved: 0, cancelled: 0 };
    for (const r of requests) stats[r.status] += 1;
    return { agents: this.listAgents(), requests, stats };
  }

  

  createAgent(input: NewAgentInput): AgentWithLoad {
    return this.tx(() => {
      const ts = this.now().toISOString();
      let id: number;
      try {
        id = Number(
          this.db
            .prepare(
              "INSERT INTO agents (name, skills, capacity, active, created_at) VALUES (?, ?, ?, ?, ?)",
            )
            .run(input.name, JSON.stringify(input.skills), input.capacity, input.active ? 1 : 0, ts)
            .lastInsertRowid,
        );
      } catch (e) {
        throw this.uniqueName(e, input.name);
      }
      this.rebalance();
      return this.getAgent(id);
    });
  }

  updateAgent(id: number, patch: AgentPatch): AgentWithLoad {
    return this.tx(() => {
      const current = this.getAgent(id);
      const next: Agent = { ...current, ...patch };
      try {
        this.db
          .prepare("UPDATE agents SET name = ?, skills = ?, capacity = ?, active = ? WHERE id = ?")
          .run(next.name, JSON.stringify(next.skills), next.capacity, next.active ? 1 : 0, id);
      } catch (e) {
        throw this.uniqueName(e, next.name);
      }
      
      
      if (current.active && !next.active) {
        const ts = this.now().toISOString();
        const open = this.db
          .prepare("SELECT id FROM requests WHERE assignee_id = ? AND status = 'assigned' ORDER BY id")
          .all(id);
        for (const r of open) {
          this.db
            .prepare(
              "UPDATE requests SET status = 'queued', assignee_id = NULL, assigned_seq = NULL, updated_at = ? WHERE id = ?",
            )
            .run(ts, Number(r.id));
          this.event(Number(r.id), "requeued", id, ts);
        }
      }
      this.rebalance();
      return this.getAgent(id);
    });
  }

  createRequest(input: NewRequestInput): QueueRequest {
    return this.tx(() => {
      const ts = this.now().toISOString();
      const id = Number(
        this.db
          .prepare(
            `INSERT INTO requests (title, description, priority, skill, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
          )
          .run(input.title, input.description, input.priority, input.skill, ts, ts).lastInsertRowid,
      );
      this.event(id, "created", null, ts);
      this.rebalance();
      return this.getRequest(id);
    });
  }

  applyAction(id: number, action: RequestAction): QueueRequest {
    return this.tx(() => {
      const current = this.getRequest(id);
      const allowed: Record<RequestAction, Status[]> = {
        resolve: ["assigned"],
        cancel: ["queued", "assigned"],
      };
      if (!allowed[action].includes(current.status)) {
        throw conflict(`Cannot ${action} a request that is ${current.status}.`);
      }
      const ts = this.now().toISOString();
      const status: Status = action === "resolve" ? "resolved" : "cancelled";
      
      
      this.db
        .prepare("UPDATE requests SET status = ?, updated_at = ? WHERE id = ?")
        .run(status, ts, id);
      this.event(id, status, current.assigneeId, ts);
      this.rebalance();
      return this.getRequest(id);
    });
  }

  

  
  private rebalance(): void {
    const queued = this.db
      .prepare("SELECT id, priority, skill FROM requests WHERE status = 'queued'")
      .all()
      .map((r) => ({
        id: Number(r.id),
        priority: r.priority as Priority,
        skill: r.skill === null ? null : String(r.skill),
      }));
    if (queued.length === 0) return;
    const lastSeq = Number(
      this.db.prepare("SELECT value FROM meta WHERE key = 'assignment_seq'").get()!.value,
    );
    const plan = planAssignments(queued, this.listAgents(), lastSeq);
    if (plan.length === 0) return;

    const ts = this.now().toISOString();
    const setRequest = this.db.prepare(
      "UPDATE requests SET status = 'assigned', assignee_id = ?, assigned_seq = ?, updated_at = ? WHERE id = ?",
    );
    const setAgent = this.db.prepare("UPDATE agents SET last_assigned_seq = ? WHERE id = ?");
    for (const a of plan) {
      setRequest.run(a.agentId, a.seq, ts, a.requestId);
      setAgent.run(a.seq, a.agentId);
      this.event(a.requestId, "assigned", a.agentId, ts);
    }
    this.db
      .prepare("UPDATE meta SET value = ? WHERE key = 'assignment_seq'")
      .run(plan[plan.length - 1].seq);
  }

  private event(requestId: number, type: QueueEvent["type"], agentId: number | null, at: string) {
    this.db
      .prepare("INSERT INTO events (request_id, type, agent_id, at) VALUES (?, ?, ?, ?)")
      .run(requestId, type, agentId, at);
  }

  private uniqueName(e: unknown, name: string): unknown {
    if (e instanceof Error && /UNIQUE constraint failed: agents\.name/.test(e.message)) {
      return conflict(`An agent named "${name}" already exists.`);
    }
    return e;
  }

  
  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}
