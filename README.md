# AI Scheduling System (`Ai_Scheduling_Real_1`)

Full-stack **Vue 3 + Vite + Tailwind CSS v4** frontend + **Node.js (Express ESM) + Python AI Solver** backend for vocational college timetable scheduling (**ปวส.**), featuring automated dirty-data cleansing, independent `H1–H12` / `S1–S3` verification, Firebase Realtime Database persistence (with in-memory adapter for local testing), Google OAuth, Brevo OTP password reset, interactive timetable editing, AI vs Baseline benchmarking, and multi-format exports.

## Branches
- `main` — Base branch
- `frontend` — Vue 3 + Vite + Tailwind CSS v4 frontend
- `Feature/Backend` — Express ESM + Python AI Solver backend
- `integration/frontend-backend` — Combined full-stack integration branch

## Quick Start (Full-Stack Local Dev)

### 1. Backend (`http://localhost:4000`)
```powershell
cd backend
npm install
copy .env.example .env
npm run dev
```

### 2. Frontend (`http://localhost:5173`, proxies `/api` -> `http://localhost:4000`)
```powershell
cd frontend
npm install
npm run dev
```

### 3. Tests & Verification
```powershell
npm --prefix backend test
npm --prefix frontend run build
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
## Documentation
- Backend REST & SSE API Contract: [`backend/API_CONTRACT.md`](./backend/API_CONTRACT.md)
- Postman / Thunder Client collection: [`backend/postman_collection.json`](./backend/postman_collection.json)
- Render Deployment Blueprint: [`render.yaml`](./render.yaml)
