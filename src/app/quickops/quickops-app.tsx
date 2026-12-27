"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AgentWithLoad, QueueRequest, RunSummary } from "@/lib/quickops/types";

const API = "/api/quickops";
const SKILLS = ["api", "ui", "data", "security"] as const;
const PRIORITY_NAME: Record<number, string> = { 1: "High", 2: "Medium", 3: "Low" };
const REASON_LABEL: Record<string, string> = {
  no_matching_skill: "No agent has this skill",
  no_capacity: "Skilled agents lack capacity",
};

type PriorityFilter = "all" | "1" | "2" | "3";
type AssignmentFilter = "all" | "assigned" | "unassigned";
type ApiErrorBody = { error?: { message?: string; fields?: Record<string, string> } };
type Notice =
  | { kind: "success"; title: string; pills?: { text: string; ok: boolean }[] }
  | { kind: "error"; title: string }
  | null;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { cache: "no-store", ...init });
  const data = (await res.json().catch(() => ({}))) as T & ApiErrorBody;
  if (!res.ok) {
    const err = new Error(data.error?.message ?? `Request failed (${res.status})`) as Error & {
      fields?: Record<string, string>;
    };
    err.fields = data.error?.fields;
    throw err;
  }
  return data;
}

export function QuickOpsApp() {
  const [agents, setAgents] = useState<AgentWithLoad[]>([]);
  const [requests, setRequests] = useState<QueueRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");
  const [assignmentFilter, setAssignmentFilter] = useState<AssignmentFilter>("all");

  
  const load = useCallback(
    () =>
      call<{ agents: AgentWithLoad[]; requests: QueueRequest[] }>("/state").then(
        (data) => {
          setAgents(data.agents);
          setRequests(data.requests);
          setLoadError(null);
          setLoading(false);
        },
        (e: Error) => {
          setLoadError(e.message);
          setLoading(false);
        },
      ),
    [],
  );

  useEffect(() => {
    load();
  }, [load]);

  async function runAssignment() {
    setRunning(true);
    setNotice(null);
    try {
      const { summary } = await call<{ summary: RunSummary }>("/assignments/run", { method: "POST" });
      setNotice({
        kind: "success",
        title:
          summary.assignedCount === 0
            ? "Run complete: no new assignments"
            : `Run complete: assigned ${summary.assignedCount} request${summary.assignedCount === 1 ? "" : "s"}`,
        pills: [
          ...summary.assigned.map((a) => ({ text: `${a.requestId} → ${a.agentId}`, ok: true })),
          ...summary.unassigned.map((u) => ({ text: `${u.requestId} · ${REASON_LABEL[u.reason]}`, ok: false })),
        ],
      });
      await load();
    } catch (e) {
      setNotice({ kind: "error", title: `Run failed: ${(e as Error).message}` });
    } finally {
      setRunning(false);
    }
  }

  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const matchesAssignment = (r: QueueRequest, f: AssignmentFilter) =>
    f === "all" || (f === "assigned" ? r.assignedAgentId !== null : r.assignedAgentId === null);
  const matchesPriority = (r: QueueRequest, f: PriorityFilter) => f === "all" || r.priority === Number(f);
  const visible = requests.filter(
    (r) => matchesPriority(r, priorityFilter) && matchesAssignment(r, assignmentFilter),
  );

  const assigned = requests.filter((r) => r.assignedAgentId !== null).length;
  const blocked = requests.filter((r) => r.unassignedReason !== null).length;
  const waiting = requests.length - assigned - blocked;
  const freePoints = agents.reduce((sum, a) => sum + a.remainingPoints, 0);

  return (
    <main className="qo-wrap">
      <header className="qo-header">
        <div>
          <div className="qo-eyebrow">QuickOps · operations queue</div>
          <h1 className="qo-h1">Request queue</h1>
          <p className="qo-lead">Add requests, then run a deterministic assignment across agents.</p>
        </div>
        <button type="button" className="qo-btn qo-btn-primary" onClick={runAssignment} disabled={running || loading || !!loadError}>
          {running && <span className="qo-spinner" aria-hidden />}
          {running ? "Running…" : "Run assignment"}
        </button>
      </header>

      {!loading && !loadError && (
        <section className="qo-stats qo-fade" aria-label="Queue summary">
          <Stat num={requests.length} label="Requests" />
          <Stat num={assigned} label="Assigned" />
          <Stat num={blocked} label="Unassigned with reason" />
          <Stat num={waiting} label="Waiting for next run" />
          <Stat num={freePoints} label="Agent points free" />
        </section>
      )}

      {notice && (
        <div role={notice.kind === "error" ? "alert" : "status"} className={`qo-notice qo-notice-${notice.kind}`}>
          <div className="qo-notice-head">
            <p className="qo-notice-title">{notice.title}</p>
            <button type="button" className="qo-x" onClick={() => setNotice(null)} aria-label="Dismiss">
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
                <path d="M1 1l8 8M9 1L1 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          {notice.kind === "success" && notice.pills && notice.pills.length > 0 && (
            <ul className="qo-notice-list">
              {notice.pills.map((p) => (
                <li key={p.text} className={`qo-pill ${p.ok ? "qo-pill-ok" : "qo-pill-bad"}`}>
                  {p.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="qo-grid">
        <section aria-labelledby="queue-heading" className="qo-card qo-card-flush">
          <div className="qo-toolbar">
            <h2 id="queue-heading" className="qo-h2">
              Requests
            </h2>
            <div className="qo-filter">
              <span className="qo-filter-label" id="pf-label">
                Priority
              </span>
              <div className="qo-chips" role="group" aria-labelledby="pf-label">
                {(["all", "1", "2", "3"] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="qo-chip"
                    aria-pressed={priorityFilter === p}
                    onClick={() => setPriorityFilter(p)}
                  >
                    {p === "all" ? "All" : `P${p}`}
                  </button>
                ))}
              </div>
            </div>
            <div className="qo-filter">
              <span className="qo-filter-label" id="af-label">
                Assignment
              </span>
              <div className="qo-chips" role="group" aria-labelledby="af-label">
                {(["all", "assigned", "unassigned"] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    className="qo-chip"
                    aria-pressed={assignmentFilter === a}
                    onClick={() => setAssignmentFilter(a)}
                  >
                    {a[0].toUpperCase() + a.slice(1)}
                    <span className="qo-chip-count">
                      {requests.filter((r) => matchesPriority(r, priorityFilter) && matchesAssignment(r, a)).length}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loading ? (
            <div aria-label="Loading queue" role="status" style={{ padding: "8px 0" }}>
              <span className="qo-sr">Loading queue…</span>
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="qo-skel" />
              ))}
            </div>
          ) : loadError ? (
            <div role="alert" className="qo-alert">
              Could not load the queue: {loadError}
              <button type="button" onClick={load} className="qo-link">
                Retry
              </button>
            </div>
          ) : visible.length === 0 ? (
            <p className="qo-empty">No requests match these filters.</p>
          ) : (
            <>
              <div className="qo-only-wide">
                <table className="qo-table">
                  <thead>
                    <tr>
                      <th>Request</th>
                      <th>Priority</th>
                      <th>Skill</th>
                      <th className="qo-num">Effort</th>
                      <th>Assignment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <div className="qo-title">{r.title}</div>
                          <div className="qo-meta">
                            <span className="qo-mono">{r.id}</span> · {formatDate(r.createdAt)}
                          </div>
                        </td>
                        <td>
                          <PriorityBadge priority={r.priority} />
                        </td>
                        <td>
                          <span className="qo-skill qo-mono">{r.skill}</span>
                        </td>
                        <td className="qo-num">{r.effortPoints} pt</td>
                        <td>
                          <Assignment request={r} agentName={agentName} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="qo-list qo-only-narrow">
                {visible.map((r) => (
                  <li key={r.id} className="qo-item">
                    <div className="qo-item-top">
                      <div style={{ minWidth: 0 }}>
                        <div className="qo-title" style={{ overflowWrap: "anywhere" }}>
                          {r.title}
                        </div>
                        <div className="qo-meta">
                          <span className="qo-mono">{r.id}</span> · {formatDate(r.createdAt)}
                        </div>
                      </div>
                      <PriorityBadge priority={r.priority} />
                    </div>
                    <dl className="qo-dl">
                      <dt>Skill</dt>
                      <dd>
                        <span className="qo-skill qo-mono">{r.skill}</span>
                      </dd>
                      <dt>Effort</dt>
                      <dd>{r.effortPoints} pt</dd>
                      <dt>Assignment</dt>
                      <dd>
                        <Assignment request={r} agentName={agentName} />
                      </dd>
                    </dl>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <aside className="qo-side">
          <NewRequestForm
            onCreated={async (r) => {
              setNotice({ kind: "success", title: `Created ${r.id} “${r.title}”. Run assignment to place it.` });
              await load();
            }}
          />
          <AgentsPanel agents={agents} />
        </aside>
      </div>
    </main>
  );
}

function Stat({ num, label }: { num: number; label: string }) {
  return (
    <div className="qo-stat">
      <span className="qo-stat-num">{num}</span>
      <span className="qo-stat-label">{label}</span>
    </div>
  );
}

function PriorityBadge({ priority }: { priority: number }) {
  return (
    <span className={`qo-badge qo-p${priority}`}>
      P{priority} · {PRIORITY_NAME[priority]}
    </span>
  );
}

function Assignment({ request, agentName }: { request: QueueRequest; agentName: (id: string) => string }) {
  if (request.assignedAgentId) {
    const name = agentName(request.assignedAgentId);
    return (
      <span className="qo-status qo-assigned">
        <span className="qo-avatar" aria-hidden>
          {name[0]}
        </span>
        <span>
          {name}
          <small className="qo-mono">{request.assignedAgentId}</small>
        </span>
      </span>
    );
  }
  if (request.unassignedReason) {
    return (
      <span className="qo-reason" title={request.unassignedReason}>
        <span className="qo-sr">Unassigned: </span>
        {REASON_LABEL[request.unassignedReason]}
      </span>
    );
  }
  return <span className="qo-waiting">Waiting for next run</span>;
}

function AgentsPanel({ agents }: { agents: AgentWithLoad[] }) {
  return (
    <section aria-labelledby="agents-heading" className="qo-card">
      <h2 id="agents-heading" className="qo-h2">
        Agents
      </h2>
      <ul className="qo-agents">
        {agents.map((a) => {
          const pct = a.capacityPoints === 0 ? 0 : (a.usedPoints / a.capacityPoints) * 100;
          return (
            <li key={a.id}>
              <div className="qo-agent-head">
                <span className="qo-agent-avatar" aria-hidden>
                  {a.name[0]}
                </span>
                <span>
                  <span className="qo-agent-name">{a.name}</span>{" "}
                  <span className="qo-mono" style={{ color: "var(--faint)", fontSize: 11 }}>
                    {a.id}
                  </span>
                </span>
                <span className="qo-agent-cap">
                  {a.remainingPoints} / {a.capacityPoints} pt free
                </span>
              </div>
              <div
                className={`qo-bar ${a.remainingPoints === 0 ? "qo-bar-full" : ""}`}
                role="meter"
                aria-label={`${a.name} capacity used`}
                aria-valuemin={0}
                aria-valuemax={a.capacityPoints}
                aria-valuenow={a.usedPoints}
              >
                <span style={{ width: `${pct}%` }} />
              </div>
              <div className="qo-agent-skills">
                {a.skills.map((s) => (
                  <span key={s} className="qo-skill qo-mono">
                    {s}
                  </span>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  render = (v) => String(v),
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  render?: (v: T) => string;
}) {
  const id = `seg-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="qo-field">
      <span className="qo-field-label" id={id}>
        {label}
      </span>
      <div className="qo-chips qo-chips-full" role="group" aria-labelledby={id}>
        {options.map((o) => (
          <button key={o} type="button" className="qo-chip" aria-pressed={value === o} onClick={() => onChange(o)}>
            {render(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

function NewRequestForm({ onCreated }: { onCreated: (r: QueueRequest) => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<1 | 2 | 3>(2);
  const [skill, setSkill] = useState<(typeof SKILLS)[number]>("api");
  const [effort, setEffort] = useState(1);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    
    const t = title.trim();
    if (t.length < 3 || t.length > 120) {
      setErrors({ title: "Title must be 3-120 characters." });
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const { request } = await call<{ request: QueueRequest }>("/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: t, priority, skill, effortPoints: effort }),
      });
      setTitle("");
      setEffort(1);
      await onCreated(request);
    } catch (err) {
      const fields = (err as { fields?: Record<string, string> }).fields;
      if (fields) setErrors(fields);
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const fieldError = (name: string) =>
    errors[name] ? (
      <p id={`${name}-error`} className="qo-error">
        {errors[name]}
      </p>
    ) : null;

  return (
    <form onSubmit={submit} noValidate className="qo-card">
      <h2 className="qo-h2">Add request</h2>
      <div className="qo-form">
        <label className="qo-field">
          <span className="qo-field-row">
            <span className="qo-field-label">Title</span>
            <span className="qo-counter" aria-hidden>{title.trim().length}/120</span>
          </span>
          <input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (errors.title) setErrors((x) => ({ ...x, title: "" }));
            }}
            maxLength={120}
            aria-invalid={!!errors.title}
            aria-describedby={errors.title ? "title-error" : undefined}
            className="qo-input"
            placeholder="e.g. Checkout API returns 500"
          />
          {fieldError("title")}
        </label>
        <Segmented
          label="Priority"
          options={[1, 2, 3] as const}
          value={priority}
          onChange={setPriority}
          render={(p) => PRIORITY_NAME[p]}
        />
        {fieldError("priority")}
        <Segmented label="Skill" options={SKILLS} value={skill} onChange={setSkill} />
        {fieldError("skill")}
        <Segmented label="Effort points" options={[1, 2, 3, 4, 5] as const} value={effort} onChange={setEffort} />
        {fieldError("effortPoints")}
        {formError && (
          <p role="alert" className="qo-error">
            {formError}
          </p>
        )}
        <button type="submit" disabled={saving} className="qo-btn qo-btn-secondary qo-btn-block">
          {saving && <span className="qo-spinner" aria-hidden />}
          {saving ? "Adding…" : "Add request"}
        </button>
      </div>
    </form>
  );
}

function formatDate(iso: string) {
  return (
    new Date(iso).toLocaleString("en-GB", {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }) + " UTC"
  );
}
