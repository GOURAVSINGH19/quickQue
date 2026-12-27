import { join } from "node:path";
import { QueueStore } from "./store.ts";

const globalForStore = globalThis as unknown as { __openqueStore?: QueueStore };


export function getStore(): QueueStore {
  if (!globalForStore.__openqueStore) {
    const path = process.env.OPENQUE_DB_PATH ?? join(process.cwd(), "data", "openque.db");
    globalForStore.__openqueStore = new QueueStore(path);
  }
  return globalForStore.__openqueStore;
}
