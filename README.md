# JEE Tracker — Backend (API)

Node.js + Express + MongoDB API for the JEE prep tracker.

- **Two accounts only:** `student` (edits progress) and `viewer` (read-only + comments). They are created from env vars when the server starts. There's no sign-up.
- **Class 11 syllabus** (42 chapters, 414 lectures) is loaded automatically from `src/data/syllabus.js`.

## Run locally

```bash
npm install
cp .env.example .env     # then fill in MONGODB_URI and the account emails/passwords
npm run dev              # http://localhost:4000/api/health
```

## Deploy on Render (free)

1. Push this folder to its own GitHub repo.
2. Render → **New → Blueprint** → pick the repo (uses `render.yaml`), *or* **New → Web Service** with
   build `npm ci`, start `npm start`, plan **Free**.
3. Set the environment variables (see `.env.example`):
   `MONGODB_URI`, `CORS_ORIGIN` (your Vercel URL, e.g. `https://jee-tracker.vercel.app`),
   `STUDENT_*`, `VIEWER_*`. `JWT_SECRET` is generated automatically by the blueprint.
4. Open `https://<service>.onrender.com/api/health` → `{"ok":true,"db":"connected"}`.

**Free-tier note:** Render sleeps the service after 15 min idle; the first request then takes ~30–60 s.
Optional: create a free monitor on [cron-job.org](https://cron-job.org) or UptimeRobot that calls
`/api/health` every 10–14 minutes to keep it awake.

## MongoDB Atlas

Atlas → create a free **M0** cluster → Database Access: add a user → Network Access: allow `0.0.0.0/0`
(Render's IPs change) → Connect → Drivers → copy the URI and add the database name `jee-tracker` before the `?`.

## API

| Method | Path | Who |
|---|---|---|
| POST | `/api/auth/login` | public |
| GET | `/api/auth/me` | logged in |
| GET | `/api/dashboard` | logged in |
| GET | `/api/chapters`, `/api/chapters/:id` | logged in |
| PUT | `/api/chapters/:id/lectures/:no` `{done?, note?, date?}` | student |
| PUT | `/api/chapters/:id/stages/:stage` `{status?, doneCount?, totalCount?}` | student |
| PUT | `/api/chapters/:id/note` `{note}` | student |
| GET | `/api/daily?from&to`, `/api/daily/:date` | logged in |
| PUT | `/api/daily/:date/practice/:slot`, `/api/daily/:date/note` | student |
| GET/POST/DELETE | `/api/comments` | logged in |
| GET/PUT | `/api/settings` | logged in |

Marking a lecture done in the app also adds it to that day's log. Earlier work entered without a known date counts toward the syllabus only. Chapter lists and dashboard totals use the current syllabus keys.

## Adding Class 12 later

Add chapters to `src/data/syllabus.js` with `classLevel: 12` and redeploy. Existing progress is never touched.
