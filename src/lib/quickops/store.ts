import { compareIds, compareRequests, planAssignments } from "./assign.ts";
import type { Database, Sql } from "./database.ts";
import { notFound } from "./errors.ts";
import type {
  Agent,
  AgentWithLoad,
  Priority,
  QueueRequest,
  RunSummary,
  SeedData,
  UnassignedReason,
} from "./types.ts";
import type { NewRequestInput } from "./validate.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agents (
  id              TEXT    PRIMARY KEY,
  name            TEXT    NOT NULL,
  skills          TEXT[]  NOT NULL,
  capacity_points INTEGER NOT NULL CHECK (capacity_points >= 0)
);
CREATE TABLE IF NOT EXISTS requests (
  id                TEXT        PRIMARY KEY,
  title             TEXT        NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  priority          SMALLINT    NOT NULL CHECK (priority IN (1, 2, 3)),
  created_at        TIMESTAMPTZ NOT NULL,
  skill             TEXT        NOT NULL,
  effort_points     SMALLINT    NOT NULL CHECK (effort_points BETWEEN 1 AND 5),
  assigned_agent_id TEXT        REFERENCES agents(id),
  unassigned_reason TEXT        CHECK (unassigned_reason IN ('no_matching_skill', 'no_capacity')),
  CHECK (assigned_agent_id IS NULL OR unassigned_reason IS NULL)
);
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;


const WRITE_LOCK = "SELECT pg_advisory_xact_lock(724113)";

type Row = Record<string, unknown>;

const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();

const toAgent = (r: Row): Agent => ({
  id: String(r.id),
  name: String(r.name),
  skills: (r.skills as string[]).map(String),
  capacityPoints: Number(r.capacity_points),
});

const toRequest = (r: Row): QueueRequest => ({
  id: String(r.id),
  title: String(r.title),
  priority: Number(r.priority) as Priority,
  createdAt: iso(r.created_at),
  skill: String(r.skill),
  effortPoints: Number(r.effort_points),
  assignedAgentId: r.assigned_agent_id === null ? null : String(r.assigned_agent_id),
  unassignedReason: r.unassigned_reason === null ? null : (r.unassigned_reason as UnassignedReason),
});

export interface StoreOptions {
  
  seed?: SeedData;
  
  now?: () => Date;
}

export class QuickOpsStore {
  private readonly db: Database;
  private readonly now: () => Date;

  private constructor(db: Database, now: () => Date) {
    this.db = db;
    this.now = now;
  }

  
  static async open(db: Database, options: StoreOptions = {}): Promise<QuickOpsStore> {
    const store = new QuickOpsStore(db, options.now ?? (() => new Date()));
    await db.transaction(async (sql) => {
      await sql.query(WRITE_LOCK);
      for (const statement of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) {
        await sql.query(statement);
      }
      if (options.seed) await seedOnce(sql, options.seed);
    });
    return store;
  }

  close(): Promise<void> {
    return this.db.close();
  }

  

  async listAgents(): Promise<AgentWithLoad[]> {
    const { rows } = await this.db.query(`
      SELECT a.*, COALESCE(SUM(r.effort_points), 0) AS used_points
      FROM agents a LEFT JOIN requests r ON r.assigned_agent_id = a.id
      GROUP BY a.id`);
    return rows
      .map((r) => {
        const agent = toAgent(r);
        const usedPoints = Number(r.used_points);
        return { ...agent, usedPoints, remainingPoints: agent.capacityPoints - usedPoints };
      })
      .sort((a, b) => compareIds(a.id, b.id));
  }

  async getAgent(id: string): Promise<AgentWithLoad> {
    const agent = (await this.listAgents()).find((a) => a.id === id);
    if (!agent) throw notFound(`Agent ${id} not found.`);
    return agent;
  }

  
  async listRequests(): Promise<QueueRequest[]> {
    return readRequests(this.db);
  }

  async getRequest(id: string): Promise<QueueRequest> {
    const { rows } = await this.db.query("SELECT * FROM requests WHERE id = $1", [id]);
    if (rows.length === 0) throw notFound(`Request ${id} not found.`);
    return toRequest(rows[0]);
  }

  

  
  async createRequest(input: NewRequestInput): Promise<QueueRequest> {
    return this.db.transaction(async (sql) => {
      await sql.query(WRITE_LOCK);
      const { rows } = await sql.query<{ n: string | number | null }>(
        "SELECT MAX(CAST(SUBSTRING(id FROM 2) AS INTEGER)) AS n FROM requests WHERE id ~ '^R[0-9]+$'",
      );
      const id = `R${Number(rows[0]?.n ?? 100) + 1}`;
      const inserted = await sql.query(
        `INSERT INTO requests (id, title, priority, created_at, skill, effort_points)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [id, input.title, input.priority, this.now().toISOString(), input.skill, input.effortPoints],
      );
      return toRequest(inserted.rows[0]);
    });
  }

  
  async runAssignment(): Promise<RunSummary> {
    return this.db.transaction(async (sql) => {
      await sql.query(WRITE_LOCK);
      const agents = (await sql.query("SELECT * FROM agents")).rows.map(toAgent);
      const { decisions, summary } = planAssignments(agents, await readRequests(sql));
      for (const d of decisions) {
        await sql.query(
          `UPDATE requests SET assigned_agent_id = $1, unassigned_reason = $2
           WHERE id = $3 AND assigned_agent_id IS NULL`,
          [d.agentId, d.reason, d.requestId],
        );
      }
      return summary;
    });
  }
}

async function readRequests(sql: Sql): Promise<QueueRequest[]> {
  const { rows } = await sql.query("SELECT * FROM requests");
  return rows.map(toRequest).sort(compareRequests);
}

async function seedOnce(sql: Sql, seed: SeedData): Promise<void> {
  const { rows } = await sql.query("SELECT 1 FROM meta WHERE key = 'seeded'");
  if (rows.length > 0) return;
  for (const a of seed.agents) {
    await sql.query(
      "INSERT INTO agents (id, name, skills, capacity_points) VALUES ($1, $2, $3, $4)",
      [a.id, a.name, a.skills, a.capacityPoints],
    );
  }
  
  for (const r of seed.requests) {
    await sql.query(
      `INSERT INTO requests (id, title, priority, created_at, skill, effort_points)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [r.id, r.title, r.priority, r.createdAt, r.skill, r.effortPoints],
    );
  }
  await sql.query("INSERT INTO meta (key, value) VALUES ('seeded', $1)", [new Date().toISOString()]);
}
