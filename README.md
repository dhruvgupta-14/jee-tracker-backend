# JEE Tracker — Backend (API)

Node.js + Express + MongoDB API for the JEE prep tracker.

- **Two accounts** are configured through the environment. The student and mentor can both edit progress. The mentor can publish one shared message on To-do. The existing `viewer` role and `VIEWER_*` variables identify the mentor for compatibility. There is no sign-up.
- **Class 11 syllabus** starts with 42 chapters and 414 lectures from `src/data/syllabus.js`. After the first sync, the database supplies each chapter's editable lecture count.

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
4. Open `https://<service>.onrender.com/api/health` and check that `ok` is true and `db` is connected. On Render, `build` identifies the deployed commit.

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
| PUT | `/api/chapters/:id/lectures/:no` `{done?, note?, date?}` | either account |
| PUT | `/api/chapters/:id/stages/:stage` `{status?, doneCount?, totalCount?}` | either account |
| PUT | `/api/chapters/:id/note` `{note}` | either account |
| GET | `/api/daily?from&to`, `/api/daily/:date` | logged in |
| GET | `/api/daily/sessions?from&to` | Timed sessions for Analytics, inclusive dates, either account |
| POST | `/api/daily/:date/sessions` | either account |
| PUT, DELETE | `/api/daily/:date/sessions/:id` | either account |
| PUT | `/api/daily/:date/practice/:slot`, `/api/daily/:date/note` | either account |
| GET/POST/DELETE | `/api/comments` | logged in |
| GET/PUT | `/api/settings` | logged in |

Study sessions use start and end times in HH:mm on one study date, subject, topic and type (lecture, practice, revision, test or other). The server calculates duration and rejects overlapping entries. Session dates cannot be in the future. Sessions never change lecture completion. Timed sessions supply the day's total, subject breakdown and practice count. Days without sessions retain the older lecture and practice data.

Marking a lecture done in the app also adds it to that day's log. Earlier work entered without a known date counts toward the syllabus only. Chapter lists and dashboard totals use the current syllabus keys.

## Shared planning

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/schedule` | Actual study dates and a rolling Class 11 lecture plan |
| PUT | `/api/chapters/:id/baseline` | Correct undated work while protecting dated lectures |
| PUT | `/api/chapters/:id/lecture-count` | Send `previousTotal` and `totalLectures`. Only unused trailing lectures can be removed. |
| POST | `/api/daily/:date/active-session` | Start today's session with `start` in HH:mm format |
| DELETE | `/api/daily/:date/active-session/:id` | Discard a running session |
| POST | `/api/daily/:date/sleep` | Log sleep on the wake-up date with `type` (night or nap), `start` and `end` (HH:mm) |
| PUT, DELETE | `/api/daily/:date/sleep/:id` | Edit or remove a sleep entry |
| GET, POST, PUT | `/api/tasks`, `/api/tasks/:id` | To-dos, doubts, revision and assigned sets |
| PUT | `/api/settings/guidance` | Mentor message, up to 500 characters. Send an empty message to clear it. |
| GET | `/api/changes` | Recent edits by account |
| GET, POST, PUT, DELETE | `/api/study/:chapter`, `/:id`, `/:id/retry` | Chapter study history and retries |

The schedule uses each chapter's lecture history and syllabus order. Dated completions appear on the study date. Undated completions have a null date. Each subject gets one suggestion per available day from today, skipping rest days and today's completed subjects. Live classes keep their supplied dates and missed classes get the next free Chemistry slot as a recording. Only the start date and live course are read from the December proposal. Older manual moves are ignored. Source lesson numbers and tracker slots are separate. No progress is imported on startup. The schedule offers a confirmation for the first Ionic lesson. Core completion requires all lectures, practice and short notes. The manual practice status takes precedence once edited. Before then older assigned sets still supply the practice status. Main and Advanced PYQ statuses use pyqMain and pyqAdvanced. Earlier combined PYQ records remain unclassified.

Older linked tasks show the original completion until checked manually. To-do actions never complete lectures or log study time. The old reviews collection remains stored. The simplified app uses the guidance field in Settings.

Use a MongoDB replica set for atomic lecture and day updates. A standalone development instance performs these writes separately. Study time is recorded in minutes. Unmeasured lectures do not add time. Change history stores the actor and a label, not a recoverable copy of each record.

Daily responses include the current draft in `activeSession`. Send its ID as `activeId` with the completed session to `POST /api/daily/:date/sessions`. This saves the session and clears the draft in one write. Only completed sessions contribute to analytics.

The daily log returns sleep entries with calculated minutes. Range summaries return `sleep` as night and nap minutes or null for an unlogged date. Night sleep can start on the previous day. Naps must start and end on the same day. Sleep does not count toward study analytics or streaks.

## Testing

Run `node --test test/workflows.test.js`. The database test runs only if `TEST_MONGO_PORT` specifies a local MongoDB port. Use a disposable server. The test creates a unique database on loopback with synthetic accounts and leaves it for inspection. It never connects to the configured Atlas URI.

## Adding Class 12 later

Add chapters to `src/data/syllabus.js` with `classLevel: 12` and redeploy. Existing progress is never touched.
