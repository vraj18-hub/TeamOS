# TeamOS

**A shared workspace for teams, projects, tasks, and meetings.**

[Open the live app](https://teamos.up.railway.app) · [Download the 24-second demo (MP4, 12.1 MB)](https://github.com/vraj18-hub/TeamOS/raw/refs/heads/main/TeamOS.mp4)

TeamOS brings planning and day-to-day collaboration into one place. Create a team, invite members, organize projects, track work on a board or list, and turn meeting notes into reviewable tasks.

## Features

- **Teams and projects:** Create separate team workspaces, invite members with a link, assign roles, and organize work into projects. New teams start empty; an example project is optional.
- **Task management:** Create and assign tasks with priorities and due dates. Use board and list views, search and filters, comments, and a task activity history.
- **Dependencies:** Mark tasks as blocked by other tasks. TeamOS prevents circular dependencies and stops blocked tasks from being completed early.
- **Shared calendar:** See task deadlines alongside team meetings and personal time off.
- **Live collaboration:** Changes appear for other members without a manual refresh. In-app notifications cover assignments, mentions, and updates to followed tasks.
- **Meeting AI:** Save a transcript or upload a recording, generate a summary and suggested action items, then review, edit, accept, or dismiss each suggestion. Tasks are created only when a member accepts them. This feature requires a Gemini or OpenAI API key.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | Next.js, React, TypeScript |
| Backend | Python, FastAPI, SQLAlchemy |
| Database | SQLite locally; PostgreSQL in production |
| Migrations | Alembic |
| Live updates | Server-sent events |
| Hosting | Railway |

## Run locally

Install Python 3.12+ and Node.js 22+. Run these commands from the repository root in two terminals.

**Terminal 1 — Python API**

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
alembic upgrade head
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

**Terminal 2 — web app**

```powershell
cd frontend
npm ci
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The API documentation is at [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs). Local data is stored in `backend/teamos.db` by default.

### Optional meeting AI setup

Before starting the Python API, set **one** provider key in that terminal:

```powershell
$env:GEMINI_API_KEY = "your-key"
# or
$env:OPENAI_API_KEY = "your-key"
```

The key is read by the backend. Keep it out of Git and never put it in frontend code. Without a key, the rest of TeamOS works, including saving and reading meeting transcripts.

## Configuration

| Variable | Service | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Backend | Database connection; defaults to local SQLite |
| `FRONTEND_ORIGIN` | Backend | Public frontend URL for invite links and allowed browser requests |
| `SECURE_COOKIE` | Backend | Set to `true` when serving over HTTPS |
| `GEMINI_API_KEY` or `OPENAI_API_KEY` | Backend | Optional meeting transcription and analysis |
| `API_URL` | Frontend | Python API base URL; defaults to `http://127.0.0.1:8000` |

For a hosted deployment, run `alembic upgrade head` against the production database before starting the backend. Configure the frontend to proxy `/api` to the Python service through `API_URL`.

## Project structure

```text
backend/
  app/          FastAPI routes, models, and collaboration logic
  migrations/   Database migrations
  tests/        API tests
frontend/
  app/          Next.js screens and API proxy
  tests/        Frontend interaction tests
```

## Checks

```powershell
cd backend
python -m pytest tests -q
```

```powershell
cd frontend
npm test
npm run typecheck
npm run build
```

## Notes

Invite links are copied and shared manually; TeamOS does not send invitation emails. Meeting recordings are sent to the configured AI provider only when transcription is requested. TeamOS stores the resulting transcript, not the audio file. Get participants' consent before recording a meeting.
