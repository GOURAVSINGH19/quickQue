# QuickOps request queue

A queue where a coordinator adds operational requests, sees their state, and runs a deterministic assignment to three agents with limited capacity. Requests that cannot be assigned stay visible with a reason.

Next.js 16 (App Router) + TypeScript, with PostgreSQL through the `pg` driver.

![Queue after the first run](docs/queue-desktop.jpg)

Narrow screen (cards instead of a table, filtered to unassigned): [docs/queue-mobile.jpg](docs/queue-mobile.jpg)

The page follows the transitions.dev design system: dark-first surfaces built from white-alpha layers, Inter at 13px for UI text, pill-shaped buttons and filter chips, and short ease-out transitions that switch off under `prefers-reduced-motion`. Its styles live in `src/app/quickops/quickops.css`, scoped under `.qo`, so the rest of the app is unaffected.

## Setup and run

Requires Node 24 or newer and a PostgreSQL database (tested on PostgreSQL 18).

**1. Get a database**, either one:

- an existing PostgreSQL server: `createdb quickops`
- Docker: `docker compose up -d` (starts PostgreSQL 18 on port 5433 using the bundled `docker-compose.yml`)

**2. Point the app at it** with `DATABASE_URL` in your shell. In PowerShell:

```powershell
$env:DATABASE_URL = "postgres://USER:PASSWORD@localhost:5432/quickops"
```

With the Docker option, that is `postgres://quickops:quickops@localhost:5433/quickops`.

**3. Run**

```bash
npm install
npm run dev          # open http://localhost:3000/quickops
npm test             # node:test, no extra framework, no database needed
npm run typecheck
```

On the first API call the app creates its tables and loads `seed/seed.json` (3 agents, 9 unassigned requests). New requests and assignments live in PostgreSQL, so they survive a restart. To start over from the seed: `DROP TABLE requests, agents, meta;`. If `DATABASE_URL` is missing or the server is unreachable, the API answers 503 `database_unavailable` and the page shows that message.

## API

All responses are JSON. Errors are `{ "error": { "code", "message", "fields"? } }`, where `fields` maps each invalid field to a message.

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/api/quickops/state` | | `{ agents, requests }`: everything the UI needs in one call |
| GET | `/api/quickops/agents` | | `{ agents }` with `capacityPoints`, `usedPoints`, `remainingPoints` |
| GET | `/api/quickops/agents/:id` | | `{ agent }`, or 404 |
| GET | `/api/quickops/requests` | `?priority=1\|2\|3&assignment=all\|assigned\|unassigned` | `{ requests }` in processing order, each with `assignedAgentId` and `unassignedReason`; 400 for an unknown filter value |
| GET | `/api/quickops/requests/:id` | | `{ request }`, or 404 |
| POST | `/api/quickops/requests` | `{ title, priority, skill, effortPoints }` | 201 `{ request }`; 400 for malformed JSON or invalid fields |
| POST | `/api/quickops/assignments/run` | none | 200 `{ summary: { assignedCount, assigned: [{requestId, agentId}], unassignedIds, unassigned: [{requestId, reason}] } }` |

Validation for a new request: `title` is a string of 3–120 characters after trimming; `priority` is the number 1, 2 or 3; `skill` is `api`, `ui`, `data` or `security`; `effortPoints` is a whole number 1–5. Numbers sent as strings (`"2"`) are rejected. `id` and `createdAt` are generated on the server; if the client sends them they are ignored.

## Assignment result on the seed

| Order | Request | Outcome | Why |
| --- | --- | --- | --- |
| 1 | R101 api 3 | A2 | A1 would keep 1, A2 keeps 2 |
| 2 | R103 data 2 | A3 | A2 would keep 0, A3 keeps 1 |
| 3 | R105 security 1 | no_matching_skill | nobody has `security` |
| 4 | R102 ui 2 | A1 | A3 has only 1 left |
| 5 | R106 api 3 | no_capacity | A1 and A2 have 2 left each |
| 6 | R107 ui 2 | A1 | |
| 7 | R108 data 3 | no_capacity | A2 has 2, A3 has 1 |
| 8 | R104 api 1 | A2 | A1 is full |
| 9 | R109 data 1 | A2 | A2 and A3 both end at 0: tie goes to the lower ID |

6 assigned; R105, R106 and R108 stay unassigned. A second run reports 0 assigned and the same three IDs.

## Tests

`npm test` needs no database server: store and HTTP tests run on [PGlite](https://pglite.dev), which is real PostgreSQL compiled to WebAssembly and running in-process, so the same SQL is tested. To also run the store tests against a real server, give it an empty database; each test works in its own schema and drops it afterwards:

```powershell
$env:TEST_DATABASE_URL = "postgres://USER:PASSWORD@localhost:5432/quickops_test"; npm test
```

`src/lib/quickops/*.test.ts`, 27 tests (35 with `TEST_DATABASE_URL`, which repeats the store suite on the real server):

- **assign.test.ts** (pure rules): skill mismatch, insufficient capacity, capacity exactly equal to effort, existing assignments using up capacity and never being re-decided, most-remaining-capacity choice, tie to lowest agent ID whatever the input order (including A2 vs A10), sort by priority then createdAt then ID, createdAt compared as time rather than text, a big request not blocking smaller ones behind it.
- **store.test.ts** (PostgreSQL): the full seed result above, an idempotent second run with identical state, two runs at the same time assigning each request once, a new request placed on the next run without moving old assignments, unique IDs under concurrent creates, persistence across a reconnect without re-seeding, and database CHECK constraints rejecting a bad row.
- **handlers.test.ts** (HTTP): 201 with server-owned id and createdAt, each validation rule and its boundaries, malformed/empty/non-object bodies, run summary and rerun, list filters and bad filter values, 404s, and 503 when the database is down (while bad input still gets 400).

## Design notes

**Data model.** Three PostgreSQL tables. `agents(id, name, skills TEXT[], capacity_points)`. `requests(id, title, priority, created_at TIMESTAMPTZ, skill, effort_points, assigned_agent_id → agents, unassigned_reason)`, with CHECK constraints for the title length, priority, effort range, allowed reasons, and that a request never has both an agent and a reason, so the database refuses bad rows even if validation were bypassed. `meta` records that the seed was loaded, so it is loaded once per database file and never again. Agent load is not stored; it is computed as the sum of effort of assigned requests, so it can never drift from the assignments.

**Algorithm.** `planAssignments` in `src/lib/quickops/assign.ts` is a pure function of agents and requests: no clock, randomness or database. It starts each agent's remaining capacity at `capacityPoints` minus the effort of everything already assigned to them, sorts unassigned requests by priority, `createdAt` (parsed as time), then ID, and for each one: no agent with the skill → `no_matching_skill`; skilled agents but none with remaining ≥ effort → `no_capacity`; otherwise pick the largest remaining-after-assignment, scanning agents in ID order with a strict `>` so ties keep the lowest ID. The store runs the plan and its writes in one transaction that first takes a transaction-scoped advisory lock (`pg_advisory_xact_lock`). Creates take the same lock, so runs and ID generation happen one at a time even across several server processes, and the lock is released automatically on commit or rollback. The UPDATE also has `WHERE assigned_agent_id IS NULL`, so an existing assignment cannot be overwritten.

**Assumptions** (where the brief is silent):

- Reasons are re-evaluated on every run for every still-unassigned request; they describe the latest run. Assigned requests are never re-evaluated. Since nothing in this app frees capacity, a rerun gives the same reasons.
- A request added after a run shows "Waiting for next run" (`unassignedReason: null`) until assignment is run again; creating a request does not assign it.
- Processing continues past a request that cannot be assigned, so a smaller, lower-priority request can still take leftover capacity (R104 and R109 in the seed).
- IDs are compared by prefix and number (`R99` < `R100`, `A2` < `A10`) so ordering stays right as generated IDs grow. New IDs continue the seed's pattern: `R110`, `R111`, …
- Seed `createdAt` values are stored as given; new ones are server UTC ISO timestamps.
- Agents are fixed to the seed; there is no API to add or change agents or to close requests, because the brief does not ask for it.

**One improvement with more time.** Add a way to complete or cancel a request that releases its effort back to the agent, plus a `runs` table recording each run's summary. Today capacity only ever goes down, so after the first run most new requests end up `no_capacity`. A real queue needs capacity to come back, and a run history would let the coordinator see why a request's reason changed between runs.

## Where it lives

```
seed/seed.json                 supplied input
src/lib/quickops/
  assign.ts                    pure assignment rules
  store.ts                     PostgreSQL schema, seeding, create, run (transactions + advisory lock)
  database.ts                  minimal Postgres interface + pg pool adapter
  testing.ts                   PGlite / real-server test databases
  validate.ts                  request body and query validation
  handlers.ts                  (Request) => Response handlers, no Next.js imports, so tests call them directly
  db.ts, api.ts                process-wide store from DATABASE_URL, and wiring
src/app/api/quickops/**        thin route files
src/app/quickops/              the queue page (quickops-app.tsx) and its styles (quickops.css)
```

## Status

All required items are done: persistence with seed on first run, the queue UI with priority and assignment filters, create form, run button with summary, loading/validation/success/failure feedback and a narrow-screen card layout, the API above, and tests. Not done: a screen recording (screenshots are in `docs/`), and no deployment (optional).
