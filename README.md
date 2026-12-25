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
## Documentation
- Backend REST & SSE API Contract: [`backend/API_CONTRACT.md`](./backend/API_CONTRACT.md)
- Postman / Thunder Client collection: [`backend/postman_collection.json`](./backend/postman_collection.json)
- Render Deployment Blueprint: [`render.yaml`](./render.yaml)
