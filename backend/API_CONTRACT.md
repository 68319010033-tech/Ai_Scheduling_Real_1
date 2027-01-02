# Backend API Contract

> **1-Click API Testing:** Import [`backend/postman_collection.json`](./postman_collection.json) into Postman, Thunder Client, or Insomnia to test all endpoints immediately (uses `{{baseUrl}}`, default `http://localhost:4000`).

Base URL (local): `http://localhost:4000`
All JSON errors follow one consistent envelope:

```json
{
  "error": {
    "code": "STRING_ERROR_CODE",
    "message": "Human-readable description",
    "details": null,
    "requestId": "uuid"
  }
}
```

Every response includes `X-Request-Id`.
Authenticated endpoints use HTTP-only cookies (`access_token`, `refresh_token`) — send `credentials: 'include'` from the browser (or `Authorization: Bearer <token>` for non-browser clients).

---

## 1. Health & Auth

| Method | Path | Auth | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/health` | Public | Liveness & active `dbAdapter` (`memory` or `firebase`) |
| `GET` | `/api/auth/config` | Public | Enabled auth methods (`emailPassword`, `googleSignIn`, `passwordReset`), `googleClientId`, and `cookieSameSite` |
| `POST` | `/api/auth/register` | Public | `{ email, password (min 8), name }` → `201 { user }` + sets HTTP-only cookies (rate-limited: 10/min per IP → `429 RATE_LIMITED`) |
| `POST` | `/api/auth/login` | Public | `{ email, password }` → `200 { user }` + sets HTTP-only cookies (rate-limited: 20/min per IP) |
| `POST` | `/api/auth/google` | Public | `{ idToken }` (or `{ credential }`) verified via Google OAuth → `200 { user, isNewUser }` + sets HTTP-only cookies |
| `POST` | `/api/auth/forgot-password` | Public | `{ email }` → sends 6-digit OTP via Brevo (15-min TTL, 60s resend cooldown, rate-limited: 5/min per IP) → always `200 { ok: true, message }` |
| `POST` | `/api/auth/reset-password` | Public | `{ email, code, newPassword (min 8) }` → verifies hashed OTP (max 5 attempts, rate-limited: 10/min per IP) & updates password → `200 { ok: true, message }` |
| `POST` | `/api/auth/refresh` | Cookie | Rotates access & refresh cookies → `200 { user }` |
| `POST` | `/api/auth/logout` | Public | Clears auth cookies → `200 { ok: true }` |
| `GET` | `/api/auth/me` | Required | Current user profile → `200 { user }` |

---

## 2. Public Templates & Competition Samples (No Login Needed)

| Method | Path | Query Params | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/datasets/templates` | `format=json\|xlsx` | Schema specification (`json`) or blank multi-sheet `.xlsx` template (`xlsx`) |
| `GET` | `/api/datasets/samples` | — | Lists bundled samples: `small`, `small_dirty` (`isDirtySample: true`), `medium`, `large` |
| `GET` | `/api/datasets/samples/:sampleId` | `format=json\|xlsx`, `autoClean=true\|false`, `includeTables=true\|false` | Audit/auto-clean preview (`json`) or download raw/cleaned `.xlsx`. `small_dirty` stays untouched on disk so the web UI can demo 1-click auto-clean anytime. |

---

## 3. Authenticated Dataset Upload, Audit, Auto-Clean & CRUD

All routes below require authentication and enforce strict owner isolation (`403 FORBIDDEN` on cross-account access).

### `POST /api/datasets/upload`
Ingests `.xlsx` (multi-sheet), multiple `.csv` files, `.zip` (CSV bundle or single `.xlsx`, protected against zip bombs), `.json` file, or JSON body `{ tables }`, `{ files }`, or `{ sampleId }`.

**Query or form/body parameters:**
- `mode`: `"preview"` (default) | `"commit"`
- `autoClean`: `"false"` (default) | `"true"`
- `name`: optional display name (used on `commit`)
- `includeTables`: `"false"` (default) | `"true"` (returns full normalized tables in preview response)
- `overrides`: optional JSON object (or JSON string in multipart) to override inferred/estimated auto-clean values before commit (logged with `confidence: "user_override"`):
  `{ "rooms": { "CL02": { "capacity": 45 } }, "sections": { "S0005": { "teacher_id": "T005" } }, "teacher_unavailability": [{ "row": 2, "day": "พุธ" }] }`.
  Inferred teacher fixes include a `candidates` array (top 5 matching teachers with current load & department) for UI dropdowns.

**Preview response (`200 OK`):**
```json
{
  "mode": "preview",
  "sourceFormat": "xlsx",
  "isClean": false,
  "autoCleanApplied": false,
  "status": "dirty",
  "summary": {
    "totalErrors": 9,
    "totalWarnings": 14,
    "totalInfo": 1,
    "totalFixesApplied": 0,
    "fixesByConfidence": { "exact": 0, "inferred": 0, "estimated": 0 },
    "counts": { "timeslots": 40, "teachers": 14, "teacher_unavailability": 31, "rooms": 6, "subjects": 11, "groups": 4, "sections": 31, "students": 115, "extra_enrollments": 2 }
  },
  "errors": [
    { "severity": "error", "sheet": "sections", "row": 6, "field": "teacher_id", "code": "ORPHAN_TEACHER_FK", "message": "..." }
  ],
  "warnings": [],
  "info": [],
  "cleansingLog": [],
  "suggestedFixes": [],
  "feasibilityAudit": {
    "totalAvailableSlots": 38,
    "overloadedTeachers": [],
    "overloadedGroups": [],
    "roomUtilization": {}
  }
}
```

**Commit behavior (`mode=commit`):**
- If `isClean === false` → returns `422 DATASET_VALIDATION_FAILED` with `{ error.details: { summary, errors, warnings, suggestedFixes } }`.
- If `isClean === true` (either already clean or repaired via `autoClean=true`) → persists dataset (`version: 1`) and returns `201 { mode: "commit", dataset, audit }`.

### `POST /api/datasets/clean-export`
One-shot auto-clean download: accepts the same upload formats (or `{ sampleId: "small_dirty" }`), runs `autoClean: true`, and returns a clean, strictly typed `.xlsx` file containing `README`, all 9 data sheets, and a `CLEANSING_LOG` audit sheet.
Response headers include `X-Dataset-Status`, `X-Cleansing-Fixes`, and `X-Remaining-Errors`.

### Saved Dataset CRUD

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/datasets` | List datasets owned by the signed-in user |
| `GET` | `/api/datasets/:id` | Get full dataset (`tables` + `audit`) |
| `PUT` | `/api/datasets/:id` | Update `name` and/or `tables`. Requires positive integer `expectedVersion` (`409 VERSION_CONFLICT` on mismatch). Supports `autoClean: true\|false`. |
| `GET` | `/api/datasets/:id/export` | Export saved dataset: `?format=xlsx` (default), `zip` (CSV bundle), or `json` |
| `DELETE` | `/api/datasets/:id` | Permanently delete dataset (owner-only) |

---

## 4. Async Scheduling Jobs (`/api/jobs`)

All job routes require authentication and enforce owner isolation (`403 FORBIDDEN`).
Heavy Python solver runs execute behind a bounded FIFO queue (`MAX_CONCURRENT_JOBS=1` on low-vCPU hosts).

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/jobs/queue/status` | Live queue depth (`{ activeCount, queuedCount, maxConcurrentJobs }`) |
| `POST` | `/api/jobs` | Enqueue solve job. Body: `{ datasetId, strategy?: "agentic"\|"cpsat"\|"csp"\|"greedy", seed?: 0..2147483647, timeLimitSec?: 0.5..60, scheduleName? }` (`agentic` = Hybrid Agentic CP-SAT; the schedule's `solverStatus` is `OPTIMAL` only when its soft cost equals a proven lower bound). Optional header `Idempotency-Key` prevents duplicate jobs (`202` created / `200` replayed). |
| `GET` | `/api/jobs` | List current user's job summaries (fast per-owner RTDB summary index, newest first) |
| `GET` | `/api/jobs/:id` | Poll job status (`queued`, `running`, `completed`, `infeasible`, `failed`, `cancelled`), live in-memory `progress`, `scheduleId`, `validationSummary`, `agentTrace`, and `diagnostics`. An `agentTrace` stage may have status `skipped`; `details` says why. |
| `GET` | `/api/jobs/:id/stream` | Server-Sent Events (`text/event-stream`) pushing live `state`, `progress`, and terminal `done` events without RTDB polling |
| `POST` | `/api/jobs/:id/cancel` | Cancel queued or running job (`SIGTERM` → `SIGKILL`) |

---

## 5. Schedules, Manual Edits (Undo) & Competition Exports (`/api/schedules`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/schedules` | List current user's saved schedules |
| `GET` | `/api/schedules/:id` | Get enriched timetable entries + KPIs. Optional filters: `?groupId=&teacherId=&roomId=&studentId=&day=` (`studentId` automatically includes `extra_enrollments`!) |
| `POST` | `/api/schedules/:id/validate` | Independently re-verify all `H1–H12` rules and compute `S1–S3` KPIs |
| `PATCH` | `/api/schedules/:id/entries` | Move/change a meeting (`section_id`, `meeting_no`, `day`, `start_period`, `room_id`). Set `dryRun: true` to preview conflicts without saving; set `dryRun: false` + `expectedVersion` (`409 VERSION_CONFLICT` on mismatch) to commit (`422 SCHEDULE_CONFLICT` if invalid unless `allowInvalid: true`) and push undo snapshot (`MAX_EDIT_HISTORY=10`). |
| `POST` | `/api/schedules/:id/undo` | Pop previous edit snapshot (`{ expectedVersion }`), re-validate, and bump version |
| `GET` | `/api/schedules/:id/export` | `?format=csv` (exact competition 6-column CSV: `section_id,meeting_no,day,start_period,length,room_id`, with `X-Schedule-Valid` header), `xlsx` (multi-sheet workbook with KPI summary + visual group grids), `html` (printable A4-landscape Print-to-PDF), or `json` |
| `DELETE` | `/api/schedules/:id` | Delete schedule (owner-only) |

---

## 6. AI vs Baseline Benchmark (`/api/benchmarks`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/benchmarks/compare` | Serialized behind worker mutex. Body: `{ datasetId \| sampleId, seed?, timeLimitSec?, includeCsp?: boolean }`. Runs `greedy` vs `agentic` (and optional `csp`) on the exact same dataset + seed, independently validates each, and returns side-by-side KPIs and improvement deltas. |

---

## 7. Recommended Web Auto-Clean UX Flow

1. User uploads a file (or clicks **"Try Dirty Sample"** using `sampleId: "small_dirty"`).
2. Frontend calls `POST /api/datasets/upload?mode=preview&autoClean=false`.
3. If `isClean === false`, display `errors`, `warnings`, and `suggestedFixes` with a **"Auto-Clean Now"** button.
4. On click, frontend calls `POST /api/datasets/upload?mode=preview&autoClean=true` and renders `cleansingLog` grouped by confidence (`exact`, `inferred`, `estimated`) so the user can review inferred/estimated fixes before clicking **"Save Clean Dataset"** (`mode=commit&autoClean=true`) or **"Download Clean Excel"** (`POST /api/datasets/clean-export`).
