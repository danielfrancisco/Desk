CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('student', 'teacher')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Added after v1; IF NOT EXISTS keeps the migration idempotent for existing DBs.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('student', 'teacher', 'admin'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_ends_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;

-- Deployment-wide branding (one school/college per deployment), managed by admins.
CREATE TABLE IF NOT EXISTS app_settings (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  theme_color      TEXT,
  icon_stored_name TEXT,
  icon_mime        TEXT,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS font_family TEXT;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS font_size   TEXT;
INSERT INTO app_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS courses (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  code        TEXT NOT NULL UNIQUE,
  teacher_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS enrollments (
  id         SERIAL PRIMARY KEY,
  course_id  INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_id, user_id)
);

CREATE TABLE IF NOT EXISTS assignments (
  id           SERIAL PRIMARY KEY,
  course_id    INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  type         TEXT NOT NULL DEFAULT 'homework' CHECK (type IN ('homework', 'test', 'activity')),
  points       INTEGER NOT NULL DEFAULT 100,
  due_at       TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS submissions (
  id            SERIAL PRIMARY KEY,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  student_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content       TEXT NOT NULL DEFAULT '',
  file_id       INTEGER,
  submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  grade         NUMERIC(6,2),
  feedback      TEXT,
  graded_at     TIMESTAMPTZ,
  UNIQUE (assignment_id, student_id)
);

CREATE TABLE IF NOT EXISTS files (
  id            SERIAL PRIMARY KEY,
  course_id     INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  uploader_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL,
  stored_name   TEXT NOT NULL,
  mime_type     TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes    BIGINT NOT NULL DEFAULT 0,
  description   TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS announcements (
  id         SERIAL PRIMARY KEY,
  course_id  INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  author_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Video meetings: a teacher schedules a meeting (a pasted Zoom/Meet/etc. link)
-- and invites the course. Surfaced through announcements.
CREATE TABLE IF NOT EXISTS meetings (
  id           SERIAL PRIMARY KEY,
  course_id    INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  host_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  join_url     TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Files attached to an assignment (the homework/test material a teacher hands out).
-- Reuses the existing per-course files; a join row links one to an assignment.
CREATE TABLE IF NOT EXISTS assignment_files (
  id            SERIAL PRIMARY KEY,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  file_id       INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, file_id)
);

-- A submission can now also be a link (e.g. a cloud doc) in addition to text/file.
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS link_url TEXT;

-- A course "file" can instead be a link (an external/cloud resource). Such rows
-- have link_url set and an empty stored_name.
ALTER TABLE files ADD COLUMN IF NOT EXISTS link_url TEXT;

-- Files are either general resources ('file', shown in the Files tab) or daily
-- class materials ('material', shown in the Class content tab — slides & images).
ALTER TABLE files ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'file';

-- A 'test' assignment has an ordered set of questions. A 'choice' question stores
-- its options and the index of the correct one; a 'text' question is free-text
-- the student fills in and the teacher grades by hand.
CREATE TABLE IF NOT EXISTS questions (
  id            SERIAL PRIMARY KEY,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  prompt        TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'choice',
  options       JSONB NOT NULL DEFAULT '[]',
  correct_index INTEGER NOT NULL DEFAULT 0,
  position      INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE questions ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'choice';

-- A test submission records the student's chosen option per question
-- (a JSON object keyed by question id → chosen option index).
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS answers JSONB;

-- The teacher's per-question right/wrong marks for a graded test
-- (a JSON object keyed by question id → boolean correct).
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS marks JSONB;

-- The teacher's per-question points for a graded test
-- (a JSON object keyed by question id → number of points awarded).
ALTER TABLE submissions ADD COLUMN IF NOT EXISTS scores JSONB;

-- Tests are unpublished until the teacher publishes them (after adding questions).
-- Default true so existing rows and non-test assignments stay visible.
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS published BOOLEAN NOT NULL DEFAULT true;

-- An announcement can carry a meeting invite (renders a Join button).
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS meeting_id INTEGER REFERENCES meetings(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_enrollments_user    ON enrollments(user_id);
CREATE INDEX IF NOT EXISTS idx_assignments_course  ON assignments(course_id);
CREATE INDEX IF NOT EXISTS idx_submissions_student ON submissions(student_id);
CREATE INDEX IF NOT EXISTS idx_files_course        ON files(course_id);
CREATE INDEX IF NOT EXISTS idx_announcements_course ON announcements(course_id);
CREATE INDEX IF NOT EXISTS idx_questions_assignment ON questions(assignment_id);
-- Per-user connected cloud-storage accounts (Google Drive, …). One row per
-- (user, provider). Tokens are managed/refreshed server-side.
CREATE TABLE IF NOT EXISTS cloud_accounts (
  id            SERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL,
  account_email TEXT,
  access_token  TEXT NOT NULL,
  refresh_token TEXT,
  expires_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, provider)
);

-- In-app notifications: new assignments/files/announcements for students, new
-- submissions for teachers. One row per recipient; read_at NULL = unread.
CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id  INTEGER REFERENCES courses(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  link       TEXT,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Admin-issued invitations. An admin generates a single-use link for a student
-- or a teacher; whoever opens it creates an account with that role in the
-- admin's organization. A token is single-use (used_at set when consumed) and
-- expires.
CREATE TABLE IF NOT EXISTS invites (
  id         SERIAL PRIMARY KEY,
  token      TEXT NOT NULL UNIQUE,
  role       TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  used_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  used_at    TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Widen the role constraint on databases created before students could be
-- invited (the table above is only created once; existing DBs keep the old
-- CHECK until we drop and re-add it here). 'admin' stays permitted at the DB
-- level so the re-add never trips over a legacy row; the app only ever creates
-- student/teacher invites (see INVITE_ROLES).
ALTER TABLE invites DROP CONSTRAINT IF EXISTS invites_role_check;
ALTER TABLE invites ADD CONSTRAINT invites_role_check CHECK (role IN ('student', 'teacher', 'admin'));

-- Full-text search index over course content (assignment instructions, test
-- questions, announcements, and extracted file/slide text). One row per source;
-- `tsv` is auto-maintained from title+body so the assistant can search contents.
CREATE TABLE IF NOT EXISTS search_documents (
  id          SERIAL PRIMARY KEY,
  course_id   INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id   INTEGER NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  body        TEXT NOT NULL DEFAULT '',
  tsv         tsvector GENERATED ALWAYS AS (
                to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(body, ''))
              ) STORED,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_meetings_course      ON meetings(course_id);
CREATE INDEX IF NOT EXISTS idx_assignment_files_assignment ON assignment_files(assignment_id);
CREATE INDEX IF NOT EXISTS idx_cloud_accounts_user  ON cloud_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user   ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_search_documents_tsv    ON search_documents USING GIN (tsv);
CREATE INDEX IF NOT EXISTS idx_search_documents_course ON search_documents(course_id);

-- ===========================================================================
-- Multi-tenancy. Each organization is one tenant (a school/college/company).
-- Users, courses and invites belong to exactly one organization; every other
-- table inherits its tenant through the course or user it hangs off, so the
-- existing per-user access checks keep tenants isolated. Branding, previously a
-- single deployment-wide app_settings row, now lives per-organization.
--
-- Columns are added NULLable; boot-time backfill (tenancy.js) assigns any legacy
-- pre-multi-tenant rows to a Default Organization, and the app always stamps the
-- organization on insert. app_settings is left in place (vestigial) so an
-- in-place upgrade can copy its branding into the Default Organization.
-- ===========================================================================
CREATE TABLE IF NOT EXISTS organizations (
  id               SERIAL PRIMARY KEY,
  name             TEXT NOT NULL,
  join_code        TEXT NOT NULL UNIQUE,   -- legacy per-org code; onboarding is via invites now
  theme_color      TEXT,
  icon_stored_name TEXT,
  icon_mime        TEXT,
  font_family      TEXT,
  font_size        TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users   ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE invites ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_users_org   ON users(organization_id);
CREATE INDEX IF NOT EXISTS idx_courses_org ON courses(organization_id);
CREATE INDEX IF NOT EXISTS idx_invites_org ON invites(organization_id);

-- Self-service password recovery: a single-use, expiring token per request.
-- The token is emailed (or, until SMTP is wired up, logged server-side) as a
-- link the user opens to set a new password.
CREATE TABLE IF NOT EXISTS password_resets (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token      TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);

-- Optional per-user profile photo, stored on disk like branding icons. Served
-- by ?user=<id> since <img> tags can't send an auth header (avatars aren't
-- sensitive); the initials avatar is the fallback when unset.
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_stored_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_mime TEXT;

-- Billing lives on the organization: the school/college is the customer and
-- pays per student seat; students/parents never pay Desk directly. The old
-- per-user subscription_* columns are vestigial (kept so in-place upgrades
-- don't break) and are no longer read.
-- subscription_ends_at is the single source of access truth: access is granted
-- strictly until that timestamp (extended by trial, demo pass, or each paid
-- Stripe invoice) — never open-ended, so a missed webhook fails closed.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS subscription_ends_at TIMESTAMPTZ;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
CREATE INDEX IF NOT EXISTS idx_orgs_stripe_sub ON organizations(stripe_subscription_id);

-- Session revocation: the JWT carries the token_version it was minted with, and
-- requireAuth rejects tokens whose version no longer matches. Bumping the
-- version (password change/reset, "log out everywhere") invalidates every
-- outstanding token for that user at once.
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

-- Admin user management: a suspended user keeps their data but can't sign in
-- (and their existing sessions die on the next request). Preferred over
-- deletion, which cascades away coursework.
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;

-- Org-scoped audit trail: who did what, when, to which record. Rows are written
-- fire-and-forget from the request path (a failed audit write never fails the
-- action) and read only by that org's admins. user_id survives user deletion so
-- history stays intact; `details` holds action-specific context (never secrets).
CREATE TABLE IF NOT EXISTS audit_log (
  id              BIGSERIAL PRIMARY KEY,
  organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         INTEGER,
  user_name       TEXT,
  action          TEXT NOT NULL,
  entity_type     TEXT,
  entity_id       INTEGER,
  details         JSONB NOT NULL DEFAULT '{}',
  ip              TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_org_time ON audit_log(organization_id, created_at DESC);

-- ===========================================================================
-- Institution profile foundation.
-- institution_type drives the capability map (capabilities.js) — which modules
-- exist for this org — and the client's vocabulary swap (teacher vs professor).
-- grading_scheme is a pure DISPLAY/normalization layer over raw points
-- (assignments.points, submissions.grade stay the stored truth), so adding or
-- switching schemes never migrates data. NULL means the points default.
-- ===========================================================================
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS institution_type TEXT NOT NULL DEFAULT 'school';
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_institution_type_check;
ALTER TABLE organizations ADD CONSTRAINT organizations_institution_type_check
  CHECK (institution_type IN ('school', 'college', 'university'));
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS grading_scheme JSONB;
