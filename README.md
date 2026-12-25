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

## Documentation
- Backend REST & SSE API Contract: [`backend/API_CONTRACT.md`](./backend/API_CONTRACT.md)
- Postman / Thunder Client collection: [`backend/postman_collection.json`](./backend/postman_collection.json)
- Render Deployment Blueprint: [`render.yaml`](./render.yaml)
