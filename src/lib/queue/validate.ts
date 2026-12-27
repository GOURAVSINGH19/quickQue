import { validation } from "./errors.ts";
import { PRIORITIES, STATUSES, type Priority, type Status } from "./types.ts";

type Obj = Record<string, unknown>;

export function asObject(body: unknown): Obj {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw validation("Request body must be a JSON object.");
  }
  return body as Obj;
}

function text(value: unknown, field: string, max: number, required: boolean): string {
  if (value === undefined || value === null) {
    if (required) throw validation(`${field} is required.`);
    return "";
  }
  if (typeof value !== "string") throw validation(`${field} must be a string.`);
  const trimmed = value.trim();
  if (required && trimmed.length === 0) throw validation(`${field} is required.`);
  if (trimmed.length > max) throw validation(`${field} must be at most ${max} characters.`);
  return trimmed;
}

const SKILL_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function skill(value: unknown, field = "skill"): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw validation(`${field} must be a string.`);
  const normalized = value.trim().toLowerCase();
  if (normalized === "") return null;
  if (!SKILL_RE.test(normalized)) {
    throw validation(`${field} must be 1-40 characters of a-z, 0-9 or "-".`);
  }
  return normalized;
}

function skills(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const list =
    typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : null;
  if (!list) throw validation("skills must be an array of strings.");
  const out = new Set<string>();
  for (const item of list) {
    const s = skill(item, "each skill");
    if (s) out.add(s);
  }
  if (out.size > 20) throw validation("An agent can have at most 20 skills.");
  return [...out].sort();
}

function priority(value: unknown): Priority {
  if (value === undefined || value === null || value === "") return "normal";
  if (typeof value !== "string" || !(PRIORITIES as readonly string[]).includes(value)) {
    throw validation(`priority must be one of ${PRIORITIES.join(", ")}.`);
  }
  return value as Priority;
}

function capacity(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100) {
    throw validation("capacity must be an integer from 1 to 100.");
  }
  return value;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw validation(`${field} must be true or false.`);
  return value;
}

export function status(value: string | null): Status | null {
  if (value === null || value === "") return null;
  if (!(STATUSES as readonly string[]).includes(value)) {
    throw validation(`status must be one of ${STATUSES.join(", ")}.`);
  }
  return value as Status;
}

export interface NewRequestInput {
  title: string;
  description: string;
  priority: Priority;
  skill: string | null;
}

export function newRequest(body: unknown): NewRequestInput {
  const o = asObject(body);
  return {
    title: text(o.title, "title", 200, true),
    description: text(o.description, "description", 5000, false),
    priority: priority(o.priority),
    skill: skill(o.skill),
  };
}

export interface NewAgentInput {
  name: string;
  skills: string[];
  capacity: number;
  active: boolean;
}

export function newAgent(body: unknown): NewAgentInput {
  const o = asObject(body);
  return {
    name: text(o.name, "name", 100, true),
    skills: skills(o.skills),
    capacity: o.capacity === undefined ? 3 : capacity(o.capacity),
    active: o.active === undefined ? true : bool(o.active, "active"),
  };
}

export type AgentPatch = Partial<NewAgentInput>;

export function agentPatch(body: unknown): AgentPatch {
  const o = asObject(body);
  const patch: AgentPatch = {};
  if (o.name !== undefined) patch.name = text(o.name, "name", 100, true);
  if (o.skills !== undefined) patch.skills = skills(o.skills);
  if (o.capacity !== undefined) patch.capacity = capacity(o.capacity);
  if (o.active !== undefined) patch.active = bool(o.active, "active");
  if (Object.keys(patch).length === 0) {
    throw validation("Provide at least one of name, skills, capacity, active.");
  }
  return patch;
}

export const REQUEST_ACTIONS = ["resolve", "cancel"] as const;
export type RequestAction = (typeof REQUEST_ACTIONS)[number];

export function requestAction(body: unknown): RequestAction {
  const o = asObject(body);
  if (typeof o.action !== "string" || !(REQUEST_ACTIONS as readonly string[]).includes(o.action)) {
    throw validation(`action must be one of ${REQUEST_ACTIONS.join(", ")}.`);
  }
  return o.action as RequestAction;
}

export function id(raw: string): number {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1 || String(n) !== raw) {
    throw validation("id must be a positive integer.");
  }
  return n;
}
