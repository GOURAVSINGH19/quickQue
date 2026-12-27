import { getStore } from "./db.ts";
import { createHandlers } from "./handlers.ts";

export const api = createHandlers(getStore);
