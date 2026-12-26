# Academic Risk Radar

Academic early-warning and mentoring platform for colleges. It brings attendance, assessments, assignments and LMS engagement into one place. It compares each student's recent weeks with their **own** historical baseline, raises **explainable** risk alerts, and routes them to the assigned faculty mentor for intervention and follow-up.

> Risk indicators support human review. They are not diagnoses and do not establish causation.

## Architecture

| Layer | Technology |
|---|---|
| Frontend | React 19 (CRA + CRACO), Tailwind CSS, shadcn/ui (Radix), Recharts, lucide-react, React Hook Form + Zod, TanStack Query, React Router |
| Backend | Python FastAPI (async), Motor (MongoDB), Pydantic v2 validation, PyJWT + bcrypt |
| Database | MongoDB (works with MongoDB Atlas via `MONGO_URL`) |
| Email | Emergent-managed email (Resend), used for password reset and setup links |

> The original brief asked for Next.js/Express/TypeScript. This build uses the platform stack (React + FastAPI + MongoDB) with the same features. The REST API layout follows the requested module structure.

```
backend/
  server.py          app, rate limiting, security headers, error handling, CORS, startup (indexes + safe seed)
  core.py            db, JWT/cookies, RBAC helpers (require_roles, student scope), pagination, enrichment, audit, notifications
  risk_engine.py     baseline vs recent window analysis, scoring, explanations, alert creation/escalation/de-duplication
  routes_auth.py     /api/auth/* (login, logout, refresh, me, forgot/reset/change password, profile)
  routes_crud.py     generic CRUD factory → departments, courses, semesters, sections, faculty, students, attendance,
                     assessments, assessment-results, assignments, submissions, lms-engagement, mentoring-sessions (+ /export CSV)
  routes_alerts.py   /api/alerts, /api/interventions (+follow-ups), /api/notifications
  routes_analytics.py /api/analytics/overview|caseload|me, /api/students/{id}/profile, /api/search, /api/reports/*
  routes_imports.py  /api/imports/templates|preview|commit (CSV upload, validation, column mapping, dedupe)
  routes_settings.py /api/settings/risk|university, /api/risk/run, /api/audit-logs, /api/users
  seed.py            demo data + index creation (safe: refuses to run if users exist)
frontend/src/
  components/        AppLayout (sidebar, topbar, search, notifications, breadcrumbs), DataTable, CrudPage, forms, charts, common
  pages/             AuthPages, Overview (admin/mentor dashboards, analytics), StudentDashboard, Students, StudentProfile,
                     Resources (academic data modules), Alerts, Interventions, Reports, Imports, Admin (settings, audit), Account
```

### Roles and access control (enforced in the backend)
- **Super Admin**: full access. Manages people, academic structure, imports, settings, audit logs, alert assignment and accounts.
- **Faculty Mentor**: can only see and act on students assigned to them, plus their alerts, interventions and records. Every student-linked query is filtered by the mentor's assigned student IDs on the server.
- **Student**: sees only their own profile, plus interventions and sessions their mentor has shared. Students see progress shown as support (earlier weeks vs recent weeks, with guidance). They never see risk scores or labels, and never see private mentor notes.

### Early-warning engine (`risk_engine.py`)
For each student:
- **Recent window**: the last `observation_days` (default 21).
- **Baseline**: the `baseline_days` (default 63) before that.

Signals:

| Signal | Value |
|---|---|
| Attendance | present = 1, late = 0.75, absent = 0; excused is ignored |
| Assessment | average % |
| Assignment completion | submitted or late ÷ due |
| LMS engagement | weekly index: logins + 0.5·views + 2·quizzes + 2·posts |

How the score is built:
1. A signal counts only if both windows meet `min_samples`.
2. **Relative drop** = (baseline − recent) ÷ baseline. It counts as *detected* when it is at least `signal_threshold_pct`. Its signal score is drop ÷ `max_drop_pct` × 100, capped at 100.
3. **Risk score** = weighted average of the available signals (weights 30/30/20/20 by default, re-normalised when data is missing).
4. A **multi-signal boost** of `multi_signal_boost_pct` is added for each additional detected signal.
5. Fewer than `min_signals` signals available → **Insufficient data**. These students are never classified.
6. Score bands: Low ≤ 29, Moderate ≤ 59, High ≤ 79, Critical above that (all configurable).

Each result also includes:
- A confidence score (the share of signal weight that had data).
- A plain-language explanation.
- Recommended follow-ups.
- The trend versus the previous evaluation.

**Alerts**: raised at or above `alert_min_level` with at least one detected signal. When an alert is already open, an unchanged pattern only refreshes its score. An escalation updates the same alert, adds a history entry and notifies the mentor. This is controlled by `suppress_duplicates` and `escalation_delta`. After an alert is closed, the same pattern will not re-alert within `cooldown_days`.

**When risk is recalculated**:
- Automatically after any attendance, result, submission or LMS change, and after imports.
- On demand from **Settings → Run risk engine now** (`POST /api/risk/run`).

## Environment variables

`backend/.env`
| Key | Purpose |
|---|---|
| MONGO_URL, DB_NAME | MongoDB connection (Atlas URI in production) |
| CORS_ORIGINS | Comma-separated allowed origins, or `*` (reflects origin with credentials) |
| JWT_SECRET | Long random secret for signing tokens |
| ACCESS_TOKEN_MINUTES, REFRESH_TOKEN_DAYS | Session lifetimes |
| COOKIE_SECURE | `true` over HTTPS (SameSite=None). Use `false` for local http |
| RATE_LIMIT_PER_MINUTE | General per-IP limit (auth endpoints are limited to 20/min, plus a 5-failure lockout) |
| SEED_DEMO_DATA | `true` seeds demo data on startup, **only if the users collection is empty**. Set `false` in production |
| APP_URL | Fallback base URL for password-reset links |
| EMERGENT_EMAIL_KEY, EMAIL_FROM_NAME | Managed email sending |

`frontend/.env`: `REACT_APP_BACKEND_URL` (the backend base URL; all calls go to `${REACT_APP_BACKEND_URL}/api`).

## Local setup (VS Code)
Prerequisites: Python 3.11+, Node.js 18+ with Yarn (`npm i -g yarn`), and MongoDB (local `mongod` or a free MongoDB Atlas cluster).

```bash
# 1. Backend
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # then edit: MONGO_URL, JWT_SECRET (any long random string)
uvicorn server:app --host 0.0.0.0 --port 8001 --reload

# 2. Frontend (new terminal)
cd frontend
cp .env.example .env          # REACT_APP_BACKEND_URL=http://localhost:8001
yarn install
yarn start                    # opens http://localhost:3000
```

Notes for running locally:
- Keep `COOKIE_SECURE="false"` over plain http (localhost). Set it to `"true"` once both sides are served over HTTPS.
- On first start with an empty database and `SEED_DEMO_DATA="true"`, the demo data loads automatically. This takes about 30 seconds.
- Password reset emails need a valid `EMERGENT_EMAIL_KEY`, or you can swap `backend/emailer.py` for your own provider (SMTP, SendGrid or Resend). Without a key, the rest of the app works normally and failed sends are only logged.
- Generate a JWT secret with: `python -c "import secrets;print(secrets.token_hex(32))"`.
- If `yarn install` cannot reach the two optional `@emergentbase/*` dev tools in `package.json`, delete those two lines. They are only preview-editor helpers, and `craco.config.js` already runs without them.
- Run the backend tests with `cd backend && pytest`. They need the backend running and `REACT_APP_BACKEND_URL` exported.
API documentation (Swagger/OpenAPI) is at **`/api/docs`**. The raw spec is at `/api/openapi.json`.

## Seed process
- On startup, `ensure_indexes()` creates the unique and lookup indexes.
- Demo data is seeded only when the database has no users, so existing records are never overwritten.
- Manual reset (development only): `ALLOW_DEMO_RESET=true python3 seed.py --reset`. Without that variable, the script refuses to run.

The demo data includes:
- 1 admin, 8 mentors, 5 departments, 10 courses, 3 semesters, sections and 100 students.
- 84 days of attendance, assessments, assignments and LMS data.
- Varied patterns: stable, multi-signal decline, single-signal decline, improving, and insufficient data.
- Alerts generated by the engine, interventions, mentoring sessions and notifications.

### Demo credentials (development only)
| Role | Email | Password |
|---|---|---|
| Super Admin | admin@riskradar.edu | Admin@123 |
| Mentor | mentor1@riskradar.edu … mentor8@riskradar.edu | Mentor@123 |
| Student | student001@riskradar.edu … student100@riskradar.edu | Student@123 |

Change these or disable seeding before going live.

## CSV import
Go to **Import center** and follow these steps:
1. Pick a data type.
2. Download the template.
3. Upload your file.
4. Map the columns.
5. Validate and preview.
6. Confirm.

Supported types: students, faculty, attendance, assessment results (assessments are created automatically), assignment submissions (assignments are created automatically) and LMS engagement.

Duplicate handling:
- People (students, faculty) with an existing ID or email are skipped.
- Academic records are matched on a natural key and updated in place.

Mentors can only import records for their own students. Imported accounts get a random password; admins send a **password setup link** from the Students or Faculty table.

LMS integration is CSV-based. No live LMS connector is implemented, but the `lms_engagement` collection (with a `source` field) is ready for one.

## Deployment
- **Database**: create a MongoDB Atlas cluster, then set `MONGO_URL` and `DB_NAME`.
- **Backend (e.g. Render)**:
  - Web service start command: `uvicorn server:app --host 0.0.0.0 --port $PORT`.
  - Set every backend env var.
  - Set `SEED_DEMO_DATA=false` (or keep it `true` once on an empty database).
  - Set `CORS_ORIGINS` to the frontend origin.
  - Set `COOKIE_SECURE=true`.
- **Frontend (e.g. Cloudflare Pages, or any static host)**:
  - Build with `yarn build` and serve the `build/` folder.
  - Set `REACT_APP_BACKEND_URL` at build time.
  - Add an SPA fallback (`/* /index.html 200`).
- Cross-site cookies need HTTPS on both sides (`SameSite=None; Secure`). Serving the frontend and backend under one domain (with `/api` routed to the backend) avoids third-party-cookie restrictions.

## Testing
Main workflows to check:
- Authentication: login, logout, refresh, reset.
- RBAC: mentors limited to their own students; students limited to themselves.
- Student CRUD, attendance (single and bulk, duplicate prevention), assessments (score ≤ max), assignments, LMS.
- Risk detection and alert lifecycle: acknowledge, assign, intervention, monitor, resolve, dismiss with a reason.
- Interventions and follow-ups, notifications, imports, reports and CSV export, settings validation, audit logs.
