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
    ├── Dockerfile                      # Production container (Node 22 + Python 3 stdlib)
    ├── .env.example                    # Safe environment variable template (no secrets)
    ├── package.json                    # Scripts: start, dev, test, smoke, benchmark
    ├── data/                           # 4 bundled competition datasets (small_DIRTY kept raw for web auto-clean demo)
    │   ├── timetable_dataset_small.xlsx
    │   ├── timetable_dataset_small_DIRTY.xlsx
    │   ├── timetable_dataset_medium.xlsx
    │   └── timetable_dataset_large.xlsx
    ├── worker/
    │   ├── solver.py                   # Zero-dependency Python AI solver (agentic / csp / greedy)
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
    └── test/                           # Node built-in integration test suite (12 tests, 0 external deps)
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
npm test                         # Offline integration suite (12 tests, memory adapter)
npm run benchmark                # Solver benchmark on small / small_dirty / medium / large
npm run smoke -- --live-db       # Live end-to-end smoke test against Firebase RTDB (auto-cleans temp data)
```

---

## Verified Solver Benchmark (`H1–H12` + `S1–S3`, Google OR-Tools CP-SAT `9.15`)

All schedules are verified by the **independent JS validator** (`src/lib/validator.js`) before saving or exporting.

| Dataset | Strategy | Wall Time | Hard Violations (`H1–H12`) | `S1` Group Gaps | `S2` Teacher Spread | `S3` Days >7 | Quality Score |
| :--- | :--- | ---: | :---: | ---: | ---: | ---: | ---: |
| `small` (31 sections) | `greedy` | 202 ms | FAIL (1) | 9 | 38 | 2 | 0 |
| `small` (31 sections) | `cpsat` (Pure OR-Tools) | 1,154 ms | PASS (0) | 9 | 46 | 3 | 50.3 |
| `small` (31 sections) | `agentic` (Agentic CP-SAT) | **2,246 ms** | **PASS (0)** | **0** | **32** | **0** | **87.6** |
| `small_dirty` (auto-cleaned) | `agentic` (Agentic CP-SAT) | **2,212 ms** | **PASS (0)** | **0** | **32** | **0** | **87.6** |
| `medium` (125 sections) | `greedy` | 102 ms | FAIL (9) | 45 | 127 | 3 | 0 |
| `medium` (125 sections) | `cpsat` (Pure OR-Tools) | 1,072 ms | PASS (0) | 23 | 125 | 11 | 63.8 |
| `medium` (125 sections) | `agentic` (Agentic CP-SAT) | **3,237 ms** | **PASS (0)** | **2** | **95** | **0** | **89.9** |
| `large` (376 sections, 1,495 students) | `greedy` | 203 ms | FAIL (23) | 149 | 315 | 12 | 0 |
| `large` (376 sections, 1,495 students) | `cpsat` (Pure OR-Tools) | 1,963 ms | PASS (0) | 91 | 346 | 21 | 66.1 |
| `large` (376 sections, 1,495 students) | `agentic` (Agentic CP-SAT) | **4,073 ms** | **PASS (0)** | **8** | **241** | **2** | **90.2** |

- **Determinism (`seed=1` × 2):** Identical output hash (`2df97c7580eb`) via `max_deterministic_time` + `num_search_workers=1`.
- **Infeasible Fast-Fail:** Rejects mathematically impossible datasets in **103 ms** with actionable `why / where / howToFix` diagnostics.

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
