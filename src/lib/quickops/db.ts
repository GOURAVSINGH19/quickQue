import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pgDatabase } from "./database.ts";
import { ApiError } from "./errors.ts";
import { QuickOpsStore } from "./store.ts";
import type { SeedData } from "./types.ts";

const globalForStore = globalThis as unknown as { __quickopsPgStore?: Promise<QuickOpsStore> };

export function loadSeed(path = join(process.cwd(), "seed", "seed.json")): SeedData {
  return JSON.parse(readFileSync(path, "utf8")) as SeedData;
}


export function getStore(): Promise<QuickOpsStore> {
  if (!globalForStore.__quickopsPgStore) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      return Promise.reject(
        new ApiError(
          "DATABASE_URL is not set. Point it at a PostgreSQL database (see QUICKOPS.md).",
          503,
          "database_unavailable",
        ),
      );
    }
    const opening = QuickOpsStore.open(pgDatabase(url), { seed: loadSeed() });
    opening.catch(() => {
      if (globalForStore.__quickopsPgStore === opening) globalForStore.__quickopsPgStore = undefined;
    });
    globalForStore.__quickopsPgStore = opening;
  }
  return globalForStore.__quickopsPgStore;
}
