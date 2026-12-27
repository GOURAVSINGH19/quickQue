import { validation } from "./errors.ts";
import { PRIORITIES, SKILLS, type Priority, type Skill } from "./types.ts";

export interface NewRequestInput {
  title: string;
  priority: Priority;
  skill: Skill;
  effortPoints: number;
}

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);


export function parseNewRequest(body: unknown): NewRequestInput {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw validation("Request body must be a JSON object.");
  }
  const b = body as Record<string, unknown>;
  const fields: Record<string, string> = {};

  const title = typeof b.title === "string" ? b.title.trim() : null;
  if (title === null) fields.title = "Title is required.";
  else if (title.length < 3 || title.length > 120) fields.title = "Title must be 3-120 characters.";

  if (!isInt(b.priority) || !(PRIORITIES as readonly number[]).includes(b.priority)) {
    fields.priority = "Priority must be 1, 2 or 3.";
  }
  if (typeof b.skill !== "string" || !(SKILLS as readonly string[]).includes(b.skill)) {
    fields.skill = `Skill must be one of: ${SKILLS.join(", ")}.`;
  }
  if (!isInt(b.effortPoints) || b.effortPoints < 1 || b.effortPoints > 5) {
    fields.effortPoints = "Effort must be a whole number from 1 to 5.";
  }

  if (Object.keys(fields).length > 0) {
    throw validation("Some fields are invalid.", fields);
  }
  return {
    title: title!,
    priority: b.priority as Priority,
    skill: b.skill as Skill,
    effortPoints: b.effortPoints as number,
  };
}

export type AssignmentFilter = "all" | "assigned" | "unassigned";

export function parseListQuery(params: URLSearchParams): {
  priority: Priority | null;
  assignment: AssignmentFilter;
} {
  const fields: Record<string, string> = {};
  const p = params.get("priority");
  let priority: Priority | null = null;
  if (p !== null && p !== "" && p !== "all") {
    if (["1", "2", "3"].includes(p)) priority = Number(p) as Priority;
    else fields.priority = "priority must be 1, 2, 3 or all.";
  }
  const a = params.get("assignment") ?? "all";
  if (!["all", "assigned", "unassigned"].includes(a)) {
    fields.assignment = "assignment must be all, assigned or unassigned.";
  }
  if (Object.keys(fields).length > 0) throw validation("Invalid query parameters.", fields);
  return { priority, assignment: a as AssignmentFilter };
}
