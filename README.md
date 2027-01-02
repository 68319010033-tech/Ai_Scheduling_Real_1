# AI Scheduling Backend (`Ai_Scheduling_Real_1`)

Production-ready **Node.js (Express ESM) + Python AI Solver** backend for vocational college timetable scheduling (**ปวส.**), featuring automated dirty-data cleansing, independent `H1–H12` / `S1–S3` verification, Firebase Realtime Database persistence, Google OAuth, Brevo OTP password reset, and multi-format exports.

---

## Architecture Overview

```mermaid
flowchart LR
  FE["Web Frontend / Postman"] -->|HTTP + Cookie Auth / SSE| API["Express 5 API (Node ESM)"]
  API --> AUTH["Auth (Local + Google OAuth + Brevo OTP)"]
  API --> CLEAN["Upload Ingestor & Auto-Cleaner (.xlsx/.csv/.zip/.json)"]
  API --> QUEUE["Bounded FIFO Job Queue (MAX_CONCURRENT_JOBS=1)"]
  QUEUE -->|stdin/stdout JSON| SOLVER["Python AI Solver (worker/solver.py)"]
  SOLVER --> VAL["Independent JS Validator (H1-H12 + S1-S3)"]
  API --> STORE["Dual Store (Firebase RTDB / In-Memory + Per-Owner Index)"]
  API --> EXP["Exporters (Competition CSV, Styled .xlsx, A4 HTML)"]
```

---

## Repository Structure

```text
Ai_Scheduling_Real_1/
├── README.md                           # Project guide (start here)
├── render.yaml                         # Render cloud deployment blueprint (0.1 vCPU tuned)
├── .gitignore                          # Excludes .env, KeyService.json, node_modules
└── backend/
    ├── API_CONTRACT.md                 # Full REST + SSE API specification for frontend
    ├── postman_collection.json         # 1-click importable Postman / Thunder Client collection
    ├── Dockerfile                      # Production container (Node 22 + Python 3 + OR-Tools)
    ├── .env.example                    # Safe environment variable template (no secrets)
    ├── package.json                    # Scripts: start, dev, test, smoke, benchmark
    ├── data/                           # 4 bundled competition datasets (small_DIRTY kept raw for web auto-clean demo)
    │   ├── timetable_dataset_small.xlsx
    │   ├── timetable_dataset_small_DIRTY.xlsx
    │   ├── timetable_dataset_medium.xlsx
    │   └── timetable_dataset_large.xlsx
    ├── worker/
    │   ├── solver.py                   # Python AI solver (agentic / cpsat / csp / greedy)
    │   └── requirements.txt
    ├── src/
    │   ├── server.js                   # Entry point (boots HTTP server + recovers stale jobs)
    │   ├── app.js                      # Express factory createApp(overrides) for tests & prod
    │   ├── config.js                   # Typed env loader (fails fast in prod if JWT secrets unset)
    │   ├── middleware/
    │   │   ├── auth.js                 # HTTP-only cookie & Bearer JWT verifier
    │   │   ├── rateLimit.js            # Sliding-window IP rate limiter for auth routes
    │   │   └── requestId.js            # X-Request-Id propagation & structured HTTP logs
    │   ├── lib/
    │   │   ├── store.js                # Dual adapter (Firebase RTDB + Memory) with per-owner summary index
    │   │   ├── errors.js               # AppError, assertOwner (403), central error envelope
    │   │   ├── mailer.js               # Brevo transactional email client for 6-digit OTP reset
    │   │   ├── csv.js                  # RFC-4180 UTF-8 CSV parser & serializer
    │   │   ├── uploadIngestor.js       # Unified .xlsx, .csv, .zip (bomb-safe), .json parser
    │   │   ├── datasetService.js       # Dirty-data auditor, auto-cleaner, candidates & user overrides
    │   │   ├── excelExporter.js        # Clean .xlsx workbook (with CLEANSING_LOG) & CSV .zip exporter
    │   │   ├── samples.js              # Public registry for the 4 bundled competition datasets
    │   │   ├── validator.js            # 100% independent JS rule verifier (H1-H12) & KPI scorer (S1-S3)
    │   │   ├── workerRunner.js         # Python child runner, mutex, hard timeout, SIGTERM->SIGKILL
    │   │   ├── jobQueue.js             # FIFO queue, Idempotency-Key, live memory progress & SSE pub/sub
    │   │   ├── scheduleService.js      # Filtered views (group/teacher/room/student) + manual edit/undo
    │   │   └── scheduleExporters.js    # Competition 6-col CSV, multi-sheet .xlsx, printable A4 HTML
    │   └── routes/
    │       ├── auth.js                 # /api/auth/*
    │       ├── datasets.js             # /api/datasets/*
    │       ├── jobs.js                 # /api/jobs/* (incl. SSE /stream)
    │       ├── schedules.js            # /api/schedules/*
    │       └── benchmarks.js           # /api/benchmarks/compare
    ├── scripts/
    │   ├── benchmark.js                # Reproducible solver benchmark across small/medium/large
    │   └── smoke-test.js               # End-to-end HTTP smoke test (memory, --live-db, or remote URL)
    └── test/                           # Node built-in integration test suite (16 tests)
```

---

## Quick Start

### 1. Install & Configure
```powershell
cd backend
npm install
copy .env.example .env
```
Fill in your local `backend/.env` (and place your Firebase service account JSON at `backend/KeyService.json` if using `DB_ADAPTER=firebase`). Both files are gitignored.

### 2. Run the Server
```powershell
cd backend
npm run dev
# Server listens on http://localhost:4000
# Health check: GET http://localhost:4000/api/health
```

### 3. Run Tests, Benchmarks & Live Firebase Verification
```powershell
cd backend
npm test                         # Offline integration suite (16 tests, memory adapter)
npm run benchmark                # Solver benchmark on small / small_dirty / medium / large
npm run smoke -- --live-db       # Live end-to-end smoke test against Firebase RTDB (auto-cleans temp data)
```

---

## Solver Benchmark (`H1–H12` + `S1–S3`, seed 42)

All schedules are verified by the **independent JS validator** (`src/lib/validator.js`) before saving or exporting.
Soft penalty = `S1`×10 + `S2`×2 + `S3`×25 (lower is better).

### How `agentic` works

1. **FeasibilityPrecheckAgent** rejects impossible datasets with `why / where / howToFix`.
2. **WarmStartHintAgent** builds a 0-violation schedule (bitmask CSP). If it cannot, **CPSATFeasibilityAgent** takes over, and can also prove that no schedule exists.
3. **AnnealingOptimizerAgent** minimises the soft penalty with bitmask simulated annealing. It computes a lower bound first, and stops with status `OPTIMAL` when it reaches it.
4. **CPSATOptimizerAgent** (OR-Tools CP-SAT, neighbourhood search) refines the result. It is skipped when the schedule is already proven optimal or too little CPU is left for it to help.

### At 0.1 vCPU (Render free), `timeLimitSec=10`

Measured on a laptop core hard-capped to 0.1 CPU, **not on Render itself**; Render's shared cores are likely slower.
Wall time is the full worker call, including interpreter start-up.

| Dataset | Wall before | Wall now | Soft penalty before | Soft penalty now | Lower bound |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `small` (31 sections) | 14.2–14.8 s | **3.6–4.8 s** | 64 | **64 (optimal)** | 64 |
| `medium` (125 sections) | 14.2–17.2 s | **7.7–8.9 s** | 210 | **132** | 126 |
| `large` (376 sections) | 20.8 s | **9.5–10.1 s** | 612 | **397** | 328 |

With `timeLimitSec=5`: `medium` 4.7 s (penalty 144), `large` 6.5 s (penalty 419).

### At full CPU (`npm run benchmark`)

| Dataset | Strategy | Wall Time | Hard Violations (`H1–H12`) | `S1` Group Gaps | `S2` Teacher Spread | `S3` Days >7 | Quality Score |
| :--- | :--- | ---: | :---: | ---: | ---: | ---: | ---: |
| `small` | `greedy` | 2.7 s | FAIL (1) | 9 | 38 | 2 | 0 |
| `small` | `cpsat` | 3.0 s | PASS (0) | 9 | 46 | 3 | 50.3 |
| `small` | `agentic` | **1.4 s** | **PASS (0)** | **0** | **32** | **0** | **87.6** |
| `medium` | `greedy` | 1.4 s | FAIL (9) | 45 | 127 | 3 | 0 |
| `medium` | `cpsat` | 3.4 s | PASS (0) | 23 | 125 | 11 | 63.8 |
| `medium` | `agentic` | **3.1 s** | **PASS (0)** | **0** | **65** | **0** | **93.8** |
| `large` | `greedy` | 0.6 s | FAIL (23) | 149 | 315 | 12 | 0 |
| `large` | `cpsat` | 6.1 s | PASS (0) | 91 | 346 | 21 | 66.1 |
| `large` | `agentic` | **7.1 s** | **PASS (0)** | **0** | **170** | **0** | **94.6** |

- **Determinism:** the same seed, `SOLVER_CPU_QUOTA` and `timeLimitSec` give the same schedule, as long as the host finishes inside `timeLimitSec`.
- **CPU quota:** the solver sizes its work from `SOLVER_CPU_QUOTA` (set in `render.yaml`), else the container's cgroup limit. Change it when you change the Render plan.

---

## Frontend Integration & API Docs

- Full endpoint documentation: [`backend/API_CONTRACT.md`](./backend/API_CONTRACT.md)
- Ready-to-import Postman / Thunder Client collection: [`backend/postman_collection.json`](./backend/postman_collection.json)
- Web Auto-Clean demo dataset: `GET /api/datasets/samples/small_dirty?autoClean=false` (raw defects) vs `?autoClean=true` (auto-cleaned with `cleansingLog` + `candidates` dropdowns + user `overrides`).

---

## Deploying to Render

1. Connect this repository in Render and create a **Blueprint** using [`render.yaml`](./render.yaml).
2. Set the secret env vars in the Render Dashboard (`sync: false` in `render.yaml`):
   - `CORS_ORIGIN` (your frontend origin, e.g. `https://your-app.vercel.app`)
   - `FIREBASE_DATABASE_URL`
   - `FIREBASE_SERVICE_ACCOUNT_JSON` (paste raw JSON or base64-encoded `KeyService.json`)
   - `GOOGLE_CLIENT_ID`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`
3. Verify live deployment:
   ```powershell
   npm --prefix backend run smoke -- https://<your-render-service>.onrender.com
   ```
