# Desk — AI-first Learning Platform

Desk is a learning platform for homework, tests, class activities, files and announcements.
Students and teachers can use the traditional interface, or talk to an **agentic AI assistant**
that understands their context and performs actions across the platform (find a file, list
upcoming deadlines, create an assignment, post an announcement…).

**The AI layer is optional.** Without an `ANTHROPIC_API_KEY` the platform runs fully — the
assistant simply doesn't appear in the UI.

## Stack

| Layer    | Tech                                                        |
|----------|-------------------------------------------------------------|
| Frontend | React 18, Vite, React Router, CSS Modules                  |
| Backend  | Node 20, Express, PostgreSQL (`pg`), JWT auth, Multer       |
| AI       | Anthropic Node SDK (`@anthropic-ai/sdk`), Claude Opus 4.8, agentic tool use |
| Infra    | Docker, Docker Compose, nginx                               |

## Quick start (Docker)

```sh
cp .env.example .env          # edit secrets; ANTHROPIC_API_KEY is optional
docker compose up --build
```

- App: http://localhost:8080
- API: http://localhost:8080/api (proxied) or http://localhost:4000 directly

Demo accounts are seeded on first boot (when `SEED_DEMO_DATA=true`):

| Role    | Email               | Password      |
|---------|---------------------|---------------|
| Teacher | `teacher@demo.test` | `password123` |
| Student | `student@demo.test` | `password123` |

## Local development (no Docker)

```sh
# 1. Start postgres (any way you like), e.g.:
docker compose up -d db

# 2. API
cd server && npm install && npm run dev      # http://localhost:4000

# 3. Web
cd client && npm install && npm run dev      # http://localhost:5173 (proxies /api to :4000)
```

## Environment variables

See `.env.example`. Highlights:

| Var                 | Default                  | Notes                                   |
|---------------------|--------------------------|-----------------------------------------|
| `DATABASE_URL`      | —                        | Postgres connection string              |
| `JWT_SECRET`        | dev fallback             | **Set a real secret in production**     |
| `ANTHROPIC_API_KEY` | unset                    | Unset → AI features disabled gracefully |
| `ANTHROPIC_MODEL`   | `claude-opus-4-8`        | Model used by the assistant             |
| `SEED_DEMO_DATA`    | `false`                  | Seed demo users/courses on first boot   |
| `UPLOAD_DIR`        | `./uploads`              | Where course files are stored           |

## Architecture

```
client (React + CSS Modules)
  └── nginx ── /api ──► server (Express)
                          ├── PostgreSQL  (users, courses, assignments, submissions, files, announcements)
                          ├── uploads/    (course files on disk)
                          └── ai/         (agentic loop: Claude + platform tools, feature-flagged)
```

The assistant runs a server-side agentic loop: Claude receives the signed-in user's context
(role, courses) and a set of tools (`search_files`, `list_assignments`, `get_upcoming_work`,
`create_assignment`, `post_announcement`, …). Tools execute with the **requesting user's**
permissions — the model can never do more than the user could do through the UI.

## API overview

| Method & path                              | Who      | What                                   |
|--------------------------------------------|----------|----------------------------------------|
| `POST /api/auth/register` / `login`        | public   | Accounts & JWT                          |
| `GET  /api/courses` / `POST /api/courses`  | any / teacher | List / create courses              |
| `POST /api/courses/join`                   | student  | Join with course code                   |
| `GET/POST /api/courses/:id/assignments`    | member / teacher | Assignments                     |
| `POST /api/assignments/:id/submissions`    | student  | Submit work                             |
| `PATCH /api/submissions/:id/grade`         | teacher  | Grade + feedback                        |
| `GET/POST /api/courses/:id/files`          | member   | Upload / list / search files            |
| `GET  /api/files/:id/download`             | member   | Download                                |
| `GET/POST /api/courses/:id/announcements`  | member / teacher | Announcements                   |
| `GET  /api/ai/status`                      | any      | `{ enabled: boolean }`                  |
| `POST /api/ai/chat`                        | any      | Agentic assistant (404 when disabled)   |
