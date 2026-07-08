import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

// Integration-test harness: boots the real server (child process) against a
// throwaway Postgres database, exercised over real HTTP.
//
// Locally the database is the docker-compose Postgres, exposed loopback-only on
// 5433 (`docker compose up -d db`). CI provides the same thing as a service
// container. Override with TEST_DATABASE_URL if yours lives elsewhere.

const PORT = 4123;
export const BASE = `http://127.0.0.1:${PORT}`;
export const TEST_DB_URL =
  process.env.TEST_DATABASE_URL || "postgres://desk:desk_dev_password@localhost:5433/desk_test";

const dbName = TEST_DB_URL.split("/").pop();
const adminUrl = TEST_DB_URL.replace(/\/[^/]+$/, "/postgres");

let child = null;
let log = "";
let sharedClient = null;

async function freshDatabase() {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${dbName}`);
  await client.end();
}

export async function startServer(extraEnv = {}) {
  await freshDatabase();
  child = spawn(process.execPath, ["src/index.js"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(PORT),
      DATABASE_URL: TEST_DB_URL,
      JWT_SECRET: "test-suite-secret-89ab89ab89ab89ab89ab89ab89ab89ab",
      SEED_DEMO_DATA: "false",
      BILLING_MODE: "demo",
      CLIENT_ORIGIN: BASE,
      UPLOAD_DIR: mkdtempSync(join(tmpdir(), "desk-test-uploads-")),
      STORAGE_QUOTA_MB: "1", // tiny quota so the limit is testable
      ANTHROPIC_API_KEY: "",
      STRIPE_SECRET_KEY: "",
      STRIPE_WEBHOOK_SECRET: "",
      SMTP_HOST: "",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));

  for (let i = 0; i < 200; i += 1) {
    if (child.exitCode != null) throw new Error(`server exited early:\n${log}`);
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server did not become healthy:\n${log}`);
}

export async function stopServer() {
  if (sharedClient) await sharedClient.end().catch(() => {});
  child?.kill();
}

export const serverLog = () => log;

// Direct SQL against the test database, for setup/verification the API
// deliberately doesn't allow (e.g. expiring a subscription).
export async function dbq(text, params) {
  if (!sharedClient) {
    sharedClient = new pg.Client({ connectionString: TEST_DB_URL });
    await sharedClient.connect();
  }
  return sharedClient.query(text, params);
}

let ipCounter = 0;

// HTTP helper. Each call gets a distinct X-Forwarded-For (the server sits
// behind `trust proxy`) so the per-IP auth rate limit never trips a test that
// isn't about the rate limit; pass a fixed `ip` to exercise the limiter.
export async function api(method, path, { token, body, formData, ip } = {}) {
  const headers = { "X-Forwarded-For": ip || `10.99.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}` };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers,
    body: formData || (body !== undefined ? JSON.stringify(body) : undefined),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }
  return { status: res.status, data };
}

export const get = (path, opts) => api("GET", path, opts);
export const post = (path, body, opts = {}) => api("POST", path, { ...opts, body });
export const patch = (path, body, opts = {}) => api("PATCH", path, { ...opts, body });
export const del = (path, opts) => api("DELETE", path, opts);

// Registers a brand-new organization; returns { token, user }.
export async function newOrg(name) {
  const r = await post("/auth/register", {
    name: `${name} Admin`,
    email: `${name.toLowerCase().replace(/\s+/g, "")}-admin@test.dev`,
    password: "password123",
    orgName: name,
  });
  if (r.status !== 201) throw new Error(`newOrg failed: ${JSON.stringify(r.data)}`);
  return { token: r.data.token, user: r.data.user };
}

// Creates a student through the real invite flow (admin invite → register).
export async function newStudent(adminToken, label) {
  const inv = await post("/invites", { role: "student" }, { token: adminToken });
  if (inv.status !== 201) throw new Error(`invite failed: ${JSON.stringify(inv.data)}`);
  const r = await post("/auth/register", {
    name: label,
    email: `${label.toLowerCase().replace(/\s+/g, "")}@test.dev`,
    password: "password123",
    invite: inv.data.invite.token,
  });
  if (r.status !== 201) throw new Error(`newStudent failed: ${JSON.stringify(r.data)}`);
  return { token: r.data.token, user: r.data.user };
}

// Creates a teacher through the real invite flow (admin invite → register).
export async function newTeacher(adminToken, label) {
  const inv = await post("/invites", { role: "teacher" }, { token: adminToken });
  if (inv.status !== 201) throw new Error(`invite failed: ${JSON.stringify(inv.data)}`);
  const r = await post("/auth/register", {
    name: label,
    email: `${label.toLowerCase().replace(/\s+/g, "")}@test.dev`,
    password: "password123",
    invite: inv.data.invite.token,
  });
  if (r.status !== 201) throw new Error(`newTeacher failed: ${JSON.stringify(r.data)}`);
  return { token: r.data.token, user: r.data.user };
}
