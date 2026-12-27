"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AgentWithLoad, Priority, QueueRequest, Status } from "@/lib/queue/types";

type Req = QueueRequest & { queuePosition: number | null };
interface Snapshot {
  agents: AgentWithLoad[];
  requests: Req[];
  stats: Record<Status, number>;
}

const PRIORITY_STYLE: Record<Priority, string> = {
  urgent: "bg-red-100 text-red-800 ring-red-200 dark:bg-red-950 dark:text-red-200 dark:ring-red-900",
  high: "bg-amber-100 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:ring-amber-900",
  normal: "bg-sky-100 text-sky-800 ring-sky-200 dark:bg-sky-950 dark:text-sky-200 dark:ring-sky-900",
  low: "bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700",
};

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
  return data as T;
}

const input =
  "w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-200 dark:border-zinc-700 dark:bg-zinc-900 dark:focus:ring-zinc-800";
const button =
  "rounded-md px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";
const primary = `${button} bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300`;
const card = "rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900";

export function QueueApp() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setData(await call<Snapshot>("/api/state"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  
  const mutate = useCallback(
    async (url: string, method: string, body: unknown): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        await call(url, { method, body: JSON.stringify(body) });
        return true;
      } catch (e) {
        setError((e as Error).message);
        return false;
      } finally {
        await refresh();
        setBusy(false);
      }
    },
    [refresh],
  );

  const agentName = (id: number | null) =>
    data?.agents.find((a) => a.id === id)?.name ?? (id === null ? "—" : `Agent ${id}`);

  const queued = (data?.requests ?? [])
    .filter((r) => r.status === "queued")
    .sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0));
  const assigned = (data?.requests ?? [])
    .filter((r) => r.status === "assigned")
    .sort((a, b) => (a.assignedSeq ?? 0) - (b.assignedSeq ?? 0));
  const closed = (data?.requests ?? [])
    .filter((r) => r.status === "resolved" || r.status === "cancelled")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id)
    .slice(0, 20);

  return (
    <div className="min-h-full bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">OpenQue</h1>
            <p className="text-sm text-zinc-500">Request queue with deterministic assignment</p>
          </div>
          <dl className="flex gap-6 text-sm" aria-label="Queue totals">
            {(["queued", "assigned", "resolved", "cancelled"] as const).map((s) => (
              <div key={s} className="text-right">
                <dt className="text-xs uppercase tracking-wide text-zinc-500">{s}</dt>
                <dd className="text-lg font-semibold tabular-nums">{data?.stats[s] ?? "–"}</dd>
              </div>
            ))}
          </dl>
        </div>
      </header>

      {error && (
        <div role="alert" className="mx-auto mt-4 max-w-7xl px-6">
          <div className="flex items-start justify-between gap-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
            <span>{error}</span>
            <button className="font-medium underline" onClick={() => setError(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto grid max-w-7xl gap-6 px-6 py-6 lg:grid-cols-[320px_1fr]">
        <aside className="flex flex-col gap-6">
          <NewRequestForm busy={busy} onSubmit={(body) => mutate("/api/requests", "POST", body)} />
          <AgentsPanel
            agents={data?.agents ?? []}
            busy={busy}
            onCreate={(body) => mutate("/api/agents", "POST", body)}
            onUpdate={(id, body) => mutate(`/api/agents/${id}`, "PATCH", body)}
          />
          <Rules />
        </aside>

        <section className="grid gap-4 md:grid-cols-3" aria-label="Queue board">
          <Column title="Queued" count={queued.length} empty={data ? "Nothing waiting." : "Loading…"}>
            {queued.map((r) => (
              <RequestCard
                key={r.id}
                r={r}
                meta={`#${r.queuePosition} in line${r.skill ? ` · waiting for ${r.skill}` : ""}`}
                busy={busy}
                actions={[{ label: "Cancel", action: "cancel" }]}
                onAction={(action) => mutate(`/api/requests/${r.id}`, "PATCH", { action })}
              />
            ))}
          </Column>
          <Column title="Assigned" count={assigned.length} empty="No open assignments.">
            {assigned.map((r) => (
              <RequestCard
                key={r.id}
                r={r}
                meta={`${agentName(r.assigneeId)} · assignment #${r.assignedSeq}`}
                busy={busy}
                actions={[
                  { label: "Resolve", action: "resolve" },
                  { label: "Cancel", action: "cancel" },
                ]}
                onAction={(action) => mutate(`/api/requests/${r.id}`, "PATCH", { action })}
              />
            ))}
          </Column>
          <Column title="Closed" count={closed.length} empty="Nothing closed yet.">
            {closed.map((r) => (
              <RequestCard
                key={r.id}
                r={r}
                meta={`${r.status === "resolved" ? "Resolved" : "Cancelled"}${r.assigneeId ? ` · ${agentName(r.assigneeId)}` : ""}`}
                muted
              />
            ))}
          </Column>
        </section>
      </main>
    </div>
  );
}

function Column({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count: number;
  empty: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h2 className="flex items-center justify-between text-sm font-semibold">
        {title}
        <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-xs tabular-nums dark:bg-zinc-800">{count}</span>
      </h2>
      {count === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 px-4 py-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
          {empty}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">{children}</ul>
      )}
    </div>
  );
}

function RequestCard({
  r,
  meta,
  busy,
  muted,
  actions = [],
  onAction,
}: {
  r: Req;
  meta: string;
  busy?: boolean;
  muted?: boolean;
  actions?: { label: string; action: "resolve" | "cancel" }[];
  onAction?: (action: "resolve" | "cancel") => void;
}) {
  return (
    <li className={`${card} p-3 ${muted ? "opacity-70" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-medium">
          <span className="mr-1 text-zinc-400 tabular-nums">#{r.id}</span>
          {r.title}
        </p>
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset ${PRIORITY_STYLE[r.priority]}`}>
          {r.priority}
        </span>
      </div>
      {r.description && <p className="mt-1 line-clamp-3 text-xs text-zinc-600 dark:text-zinc-400">{r.description}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
        {r.skill && <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono dark:bg-zinc-800">{r.skill}</span>}
        <span>{meta}</span>
      </div>
      {actions.length > 0 && (
        <div className="mt-3 flex gap-2">
          {actions.map((a) => (
            <button
              key={a.action}
              disabled={busy}
              onClick={() => onAction?.(a.action)}
              className={`${button} border border-zinc-300 px-2 py-1 text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800`}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

function NewRequestForm({ busy, onSubmit }: { busy: boolean; onSubmit: (body: unknown) => Promise<boolean> }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [skill, setSkill] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await onSubmit({ title, description, priority, skill })) {
      setTitle("");
      setDescription("");
      setPriority("normal");
      setSkill("");
    }
  }

  return (
    <form onSubmit={submit} className={`${card} flex flex-col gap-3 p-4`}>
      <h2 className="text-sm font-semibold">New request</h2>
      <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
        Title
        <input className={input} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} placeholder="VPN keeps disconnecting" />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
        Details
        <textarea className={input} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={5000} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
          Priority
          <select className={input} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
          Skill (optional)
          <input className={input} value={skill} onChange={(e) => setSkill(e.target.value)} placeholder="billing" maxLength={40} />
        </label>
      </div>
      <button type="submit" disabled={busy || !title.trim()} className={primary}>
        Add to queue
      </button>
    </form>
  );
}

function AgentsPanel({
  agents,
  busy,
  onCreate,
  onUpdate,
}: {
  agents: AgentWithLoad[];
  busy: boolean;
  onCreate: (body: unknown) => Promise<boolean>;
  onUpdate: (id: number, body: unknown) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [skills, setSkills] = useState("");
  const [capacity, setCapacity] = useState(3);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await onCreate({ name, skills, capacity })) {
      setName("");
      setSkills("");
      setCapacity(3);
    }
  }

  return (
    <div className={`${card} flex flex-col gap-3 p-4`}>
      <h2 className="text-sm font-semibold">Agents</h2>
      {agents.length === 0 && <p className="text-sm text-zinc-500">No agents yet. Requests wait in the queue until one is added.</p>}
      <ul className="flex flex-col gap-3">
        {agents.map((a) => {
          const pct = Math.min(100, (a.openCount / a.capacity) * 100);
          return (
            <li key={a.id} className={a.active ? "" : "opacity-60"}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">{a.name}</span>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 text-xs text-zinc-500" title="Capacity">
                    cap
                    <input
                      type="number"
                      min={1}
                      max={100}
                      defaultValue={a.capacity}
                      key={a.capacity}
                      aria-label={`Capacity for ${a.name}`}
                      disabled={busy}
                      onBlur={(e) => {
                        const value = Number(e.target.value);
                        if (value !== a.capacity) onUpdate(a.id, { capacity: value });
                      }}
                      className="w-12 rounded border border-zinc-300 bg-transparent px-1 py-0.5 text-xs dark:border-zinc-700"
                    />
                  </label>
                  <button
                    disabled={busy}
                    onClick={() => onUpdate(a.id, { active: !a.active })}
                    aria-pressed={a.active}
                    className={`${button} px-2 py-0.5 text-xs ${a.active ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"}`}
                  >
                    {a.active ? "Active" : "Away"}
                  </button>
                </div>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800" aria-hidden>
                <div className={`h-full ${pct >= 100 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${pct}%` }} />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-zinc-500">
                <span className="tabular-nums">
                  {a.openCount}/{a.capacity} open
                </span>
                {a.skills.map((s) => (
                  <span key={s} className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono dark:bg-zinc-800">
                    {s}
                  </span>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      <form onSubmit={submit} className="flex flex-col gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
        <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Agent name" aria-label="Agent name" required maxLength={100} />
        <div className="grid grid-cols-[1fr_72px] gap-2">
          <input className={input} value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Skills, comma separated" aria-label="Skills" />
          <input
            className={input}
            type="number"
            min={1}
            max={100}
            value={capacity}
            onChange={(e) => setCapacity(Number(e.target.value))}
            aria-label="Capacity"
          />
        </div>
        <button type="submit" disabled={busy || !name.trim()} className={primary}>
          Add agent
        </button>
      </form>
    </div>
  );
}

function Rules() {
  return (
    <details className={`${card} p-4 text-xs text-zinc-600 dark:text-zinc-400`}>
      <summary className="cursor-pointer text-sm font-semibold text-zinc-900 dark:text-zinc-100">How assignment works</summary>
      <ol className="mt-2 list-decimal space-y-1 pl-4">
        <li>Queue order: urgent → high → normal → low, then oldest first.</li>
        <li>Eligible agents are active, under capacity and have the request&apos;s skill (if any).</li>
        <li>Fewest open requests wins; ties go to whoever was assigned least recently, then lowest id.</li>
        <li>Requests nobody can take wait without blocking the rest.</li>
        <li>Marking an agent away puts their open work back in the queue.</li>
      </ol>
    </details>
  );
}
