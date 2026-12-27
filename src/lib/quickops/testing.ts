
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import type { Database, Sql } from "./database.ts";
import { pgDatabase } from "./database.ts";

export function pgliteDatabase(db: PGlite): Database {
  const wrap = (q: { query: PGlite["query"] }): Sql => ({
    query: async <T,>(text: string, params?: unknown[]) =>
      ({ rows: (await q.query(text, params)).rows as T[] }),
  });
  return {
    ...wrap(db),
    transaction: (fn) => db.transaction((tx) => fn(wrap(tx))),
    close: () => db.close(),
  };
}

export interface TestDb {
  db: Database;
  
  reopen(): Promise<Database>;
  cleanup(): Promise<void>;
}

export interface TestBackend {
  name: string;
  
  create(options?: { persistent?: boolean }): Promise<TestDb>;
}

const closeQuietly = (dbs: Database[]) =>
  Promise.all(dbs.map((d) => d.close().catch(() => {}))).then(() => {});

const pglite: TestBackend = {
  name: "pglite",
  async create(options = {}) {
    if (!options.persistent) {
      const db = pgliteDatabase(new PGlite());
      return {
        db,
        reopen: () => Promise.reject(new Error("create({ persistent: true }) to reopen")),
        cleanup: () => closeQuietly([db]),
      };
    }
    
    const dir = mkdtempSync(join(tmpdir(), "quickops-pglite-"));
    const opened = [pgliteDatabase(new PGlite(dir))];
    return {
      db: opened[0],
      reopen: async () => {
        const d = pgliteDatabase(new PGlite(dir));
        opened.push(d);
        return d;
      },
      cleanup: async () => {
        await closeQuietly(opened);
        rmSync(dir, { recursive: true, force: true });
      },
    };
  },
};

function realPostgres(url: string): TestBackend {
  return {
    name: "postgres",
    async create() {
      const schema = `quickops_test_${process.pid}_${Math.random().toString(36).slice(2, 10)}`;
      const admin = new pg.Client({ connectionString: url });
      await admin.connect();
      await admin.query(`CREATE SCHEMA ${schema}`);
      await admin.end();
      const u = new URL(url);
      u.searchParams.set("options", `-c search_path=${schema}`);
      const opened = [pgDatabase(u.toString())];
      return {
        db: opened[0],
        reopen: async () => {
          const d = pgDatabase(u.toString());
          opened.push(d);
          return d;
        },
        cleanup: async () => {
          await closeQuietly(opened);
          const c = new pg.Client({ connectionString: url });
          await c.connect();
          await c.query(`DROP SCHEMA ${schema} CASCADE`);
          await c.end();
        },
      };
    },
  };
}

export const backends: TestBackend[] = process.env.TEST_DATABASE_URL
  ? [pglite, realPostgres(process.env.TEST_DATABASE_URL)]
  : [pglite];
