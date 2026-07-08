---
name: verify
description: Build, run, and drive Desk (docker compose stack) to verify changes end-to-end — API via curl, GUI via headless snap chromium + playwright-core.
---

# Verifying Desk changes

## Stack

`docker compose up -d --build server client` — **no source volume mounts**, so
running containers are stale images; always rebuild after code changes.
- client: http://localhost:8080 (vite dev inside the container)
- server API: http://localhost:4000/api (health: `/api/health`)
- Postgres: loopback :5433 (also used by `server/npm test`, which needs `docker compose up -d db`)
- Boot applies `server/src/schema.sql` idempotently — check `docker compose logs server` for migration errors after schema changes.

## Demo accounts (seeded, password `password123`)

`admin@demo.test`, `teacher@demo.test` (Tessa Teacher), `student@demo.test`
(Sam Student, has a graded test in course id 3 "Física"). Org join code
`DEMOSCHOOL`.

## API driving

Login → token → Bearer header:
```bash
TOKEN=$(curl -s -X POST http://localhost:4000/api/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@demo.test","password":"password123"}' | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])')
curl -s http://localhost:4000/api/branding -H "Authorization: Bearer $TOKEN"
```
`/api/branding` carries org config (branding, institution_type, capabilities,
grading_scheme); admin-only POST to the same path changes it.

## GUI driving (headless)

No playwright in the repo. Use system chromium via playwright-core in the
scratchpad:
```bash
npm install playwright-core   # in scratchpad dir
```
```js
import { chromium } from "playwright-core";
const browser = await chromium.launch({
  executablePath: "/snap/bin/chromium",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
```
Gotchas:
- Login form: fill `input[type=email]` / `input[type=password]`, press Enter.
- Sessions persist in localStorage — use a **fresh browser context per account**;
  navigating to /login while logged in shows no form.
- Settings modal: last `header button` → ProfileMenu → click `text=Settings`.
- Theme: `document.documentElement.dataset.theme` is "light"/"dark".
- Teacher gradebook lives at `/me` (Profile page), not in the course view.
- If mutating org state (institution_type, grading_scheme, themes), reset it
  after: POST `/api/branding {"institution_type":"school","grading_scheme":""}`.
