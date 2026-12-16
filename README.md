# FLOWSTATE

**Understand every job. Trace every failure. Control every queue.**

FLOWSTATE is a real-time background job monitoring, debugging, workflow orchestration, and queue intelligence platform built for distributed systems observability and control.

---

## Core Capabilities

- **Overview Control Room**: Live KPIs, job execution timeline, queue load distribution, active worker pool snapshot, and streaming event feed.
- **Queue Management**: Create queues with priority and concurrency limits, pause/resume dispatch (allowing in-flight jobs to finish), inspect queue depth, wait time, and throughput.
- **Jobs Explorer & Inspector**: Search by job ID, name, queue, or error; filter by status, priority, and date; sort by creation time or duration; paginate; copy IDs; export JSON/CSV; and inspect payloads, worker assignments, retry history, and chronological events.
- **Worker Monitor**: Register local simulator workers, track `Idle`/`Busy`/`Online`/`Offline` states, send heartbeats, monitor active workload vs. capacity, and trigger graceful shutdown.
- **Workflow Studio (React Flow)**: Build visual job pipelines with `Start`, `Process Job`, `Delay`, `Conditional Branch`, `Retry`, `Success`, and `Failure` nodes; validate topology; execute safely through the backend engine; and trace node-level execution paths.
- **Failure Inspector**: Automatic error grouping, repeated failure detection, queue failure rate breakdown, side-by-side failure comparison, retry history, and separated actual error evidence vs. heuristic debugging recommendations.
- **Event Timeline**: Chronological WebSocket-driven stream of `job_created`, `job_queued`, `worker_assigned`, `execution_started`, `execution_completed`, `execution_failed`, `retry_scheduled`, `job_cancelled`, `queue_paused`, and `queue_resumed` events.
- **Analytics & Reporting**: Real SQLite-backed metrics and Recharts visualizations (Jobs Over Time, Success vs. Failure, Queue Throughput, Duration Distribution, Worker Workload, Failure Trends) with JSON, CSV, and PDF report exports.
- **Controlled Simulator**: Generate real backend jobs with configurable job counts, worker counts, duration ranges, failure probability, retry limits, priority distributions, and speed multipliers (`0.5x`–`5x`), clearly labeled `SIMULATION`.
- **Workspace & Engine Settings**: Multi-workspace isolation (including a pre-seeded `DEMO` workspace on first launch) and persistent retry/concurrency defaults.

---

## Architecture Overview

FLOWSTATE separates execution, storage, real-time transport, and frontend inspection into clean modules:

```text
flowstate/
├── server.ts                  # Express + Vite/static + WebSocket entrypoint (port 3000)
├── server/
│   ├── db.ts                  # SQLite schema & WAL persistence (node:sqlite)
│   ├── engine.ts              # Async priority dispatcher, retries, backoff, pause/cancel
│   ├── simulator.ts           # Controlled workload & chaos simulator
│   ├── workflowEngine.ts      # Graph validator & safe workflow execution engine
│   ├── analytics.ts           # SQL aggregations & failure investigation engine
│   ├── seed.ts                # First-launch Demo Workspace seeder
│   ├── routes.ts              # Validated REST API routes (/api/*)
│   ├── ws.ts                  # Ordered WebSocket broadcast bus (/ws)
│   └── types.ts               # Shared TypeScript types & Zod schemas
├── src/
│   ├── App.tsx                # Control room shell, workspace switcher, global search
│   ├── lib/api.ts             # Typed fetch helper & auto-reconnecting WebSocket hook
│   ├── lib/exportUtils.ts     # JSON, CSV, and PDF (jsPDF) export utilities
│   └── components/            # Drawers, modals, and all 10 section views
└── tests/
    └── flowstate.test.ts      # Vitest integration suite (engine, WS, workflows, DB)
```

---

## Prerequisites

- **Node.js 22.14+** (uses built-in `node:sqlite` for zero-compilation SQLite persistence)
- **npm 10+**

---

## Setup & Running Locally

### Linux / macOS

```bash
# 1. Install dependencies
npm install

# 2. Start the development server (backend + WebSockets + Vite frontend on port 3000)
npm run dev

# 3. Run the automated test suite
npm test

# 4. Type-check and build production bundle
npm run lint
npm run build

# 5. Run in production mode
NODE_ENV=production npm start
```

### Windows (PowerShell)

```powershell
# 1. Install dependencies
npm install

# 2. Start the development server on port 3000
npm run dev

# 3. Run the automated test suite
npm test

# 4. Type-check and build production bundle
npm run lint
npm run build

# 5. Run in production mode
$env:NODE_ENV="production"; npm start
```

### Windows (Command Prompt / CMD)

```cmd
npm install
npm run dev
```

For production in CMD:

```cmd
npm run build
set NODE_ENV=production&& npm start
```

Open `http://localhost:3000` in your browser. On first launch, FLOWSTATE automatically seeds the **Demo Workspace** (clearly labeled `DEMO`) alongside a clean **Core Pipeline** workspace.

### Optional Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP and WebSocket listening port |
| `FLOWSTATE_DB_PATH` | `./flowstate.db` | SQLite database file path |

---

## REST API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Server health & active WebSocket count |
| `GET/POST` | `/api/workspaces` | List or create isolated workspaces |
| `GET/POST` | `/api/queues` | List queues with live counts or create queue |
| `GET` | `/api/queues/:id` | Get queue details and recent jobs |
| `POST` | `/api/queues/:id/pause` | Pause queue dispatch (in-flight jobs complete) |
| `POST` | `/api/queues/:id/resume` | Resume queue dispatch |
| `GET/POST` | `/api/jobs` | Search, filter, sort, paginate, or enqueue jobs |
| `GET` | `/api/jobs/:id` | Job metadata, payload, worker, retries & events |
| `POST` | `/api/jobs/:id/retry` | Manually retry a `Failed` or `Cancelled` job |
| `POST` | `/api/jobs/:id/cancel` | Cancel a `Pending`, `Queued`, `Retrying`, or `Running` job |
| `GET/POST` | `/api/workers` | List or register local workers |
| `POST` | `/api/workers/:id/heartbeat` | Send worker heartbeat |
| `POST` | `/api/workers/:id/shutdown` | Gracefully mark worker offline |
| `GET` | `/api/events` | Query chronological job & queue events |
| `GET` | `/api/failures` | Error grouping, repeated patterns & comparison data |
| `GET/POST` | `/api/workflows` | List or save validated React Flow workflows |
| `POST` | `/api/workflows/:id/validate` | Validate workflow graph topology |
| `POST` | `/api/workflows/:id/run` | Execute workflow through backend engine |
| `GET` | `/api/workflows/:id/executions` | Inspect workflow execution traces |
| `POST` | `/api/simulator/start` | Start configurable simulation session |
| `POST` | `/api/simulator/pause` | Pause simulation job generation |
| `POST` | `/api/simulator/resume` | Resume simulation job generation |
| `POST` | `/api/simulator/stop` | Stop simulation and shutdown sim workers |
| `POST` | `/api/simulator/reset` | Remove simulation artifacts from workspace |
| `GET` | `/api/analytics` | Real SQLite-backed metrics & chart time series |
| `GET` | `/api/reports` | Structured report payload |
| `GET` | `/api/reports/export` | Download `format=json` or `format=csv` report |
| `GET/PUT` | `/api/settings` | Read or update workspace engine defaults |

---

## WebSocket Events (`/ws`)

All real-time events carry a monotonic `seq` number, `type`, `workspaceId`, `timestamp`, and `payload`:

- `job:created`, `job:queued`, `job:started`, `job:completed`, `job:failed`, `job:retrying`, `job:cancelled`
- `queue:created`, `queue:paused`, `queue:resumed`
- `worker:registered`, `worker:heartbeat`, `worker:updated`, `worker:offline`
- `event:recorded`
- `simulation:started`, `simulation:paused`, `simulation:resumed`, `simulation:stopped`, `simulation:progress`
- `workflow:execution_updated`
