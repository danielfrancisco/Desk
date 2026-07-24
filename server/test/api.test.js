import test from "node:test";
import assert from "node:assert/strict";
import {
  startServer,
  stopServer,
  serverLog,
  dbq,
  get,
  post,
  patch,
  del,
  newOrg,
  newStudent,
  newTeacher,
} from "./helpers.js";

// End-to-end API suite: boots the real server against a scratch database and
// drives it over HTTP, asserting the security properties the platform depends
// on (tenancy isolation, fail-closed billing, role checks, session revocation,
// content protection, quotas). Tests run in file order and share state.

let orgA; // { token, user } — admin of org A
let orgB;
let teacher; // teacher in org A (via invite flow)
let student; // student in org A (via invite flow)
let courseId;

test.before(async () => {
  await startServer();
  orgA = await newOrg("Alpha School");
  orgB = await newOrg("Beta College");
});

test.after(async () => {
  await stopServer();
});

// ---------------------------------------------------------------- auth basics

test("registering an organization creates a trialing admin account", async () => {
  assert.equal(orgA.user.role, "admin");
  assert.equal(orgA.user.organization.subscription_status, "trialing");
  assert.equal(orgA.user.subscription_active, true);
  assert.equal(orgA.user.organization.join_code, undefined, "the org join code is never exposed");
});

test("students join via an invite; missing context and duplicate emails are rejected", async () => {
  student = await newStudent(orgA.token, "Ana Student");
  assert.equal(student.user.role, "student");

  const noContext = await post("/auth/register", {
    name: "X",
    email: "x@test.dev",
    password: "password123",
  });
  assert.equal(noContext.status, 400, "registration needs an invite or an organization name");

  const inv = await post("/invites", { role: "student" }, { token: orgA.token });
  const dupe = await post("/auth/register", {
    name: "Ana Again",
    email: "anastudent@test.dev",
    password: "password123",
    invite: inv.data.invite.token,
  });
  assert.equal(dupe.status, 409);
  // The failed registration left the invite unconsumed; revoke it so the org's
  // single active student-invite slot is free for later tests.
  await del(`/invites/${inv.data.invite.id}`, { token: orgA.token });
});

test("login works, rejects wrong passwords, and never reveals which emails exist", async () => {
  const ok = await post("/auth/login", { email: "anastudent@test.dev", password: "password123" });
  assert.equal(ok.status, 200);
  assert.ok(ok.data.token);

  const bad = await post("/auth/login", { email: "anastudent@test.dev", password: "wrong-password" });
  assert.equal(bad.status, 401);

  const ghost = await post("/auth/login", { email: "ghost@test.dev", password: "wrong-password" });
  assert.equal(ghost.status, 401);
  assert.equal(bad.data.error, ghost.data.error, "same error for wrong password and unknown email");
});

test("short passwords are rejected", async () => {
  const r = await post("/auth/register", {
    name: "Weak",
    email: "weak@test.dev",
    password: "short",
    orgName: "Weak School",
  });
  assert.equal(r.status, 400);
});

test("the auth rate limit kicks in per IP", async () => {
  let limited = false;
  for (let i = 0; i < 55; i += 1) {
    const r = await post(
      "/auth/login",
      { email: "hammer@test.dev", password: "x".repeat(8) },
      { ip: "203.0.113.7" }
    );
    if (r.status === 429) {
      limited = true;
      break;
    }
  }
  assert.ok(limited, "expected a 429 within 55 attempts from one IP");
});

// ------------------------------------------------------------------- invites

test("teacher invites are single-use and consumed by registration", async () => {
  const inv = await post("/invites", { role: "teacher" }, { token: orgA.token });
  assert.equal(inv.status, 201);
  const invToken = inv.data.invite.token;

  const check = await get(`/invites/${invToken}`);
  assert.equal(check.status, 200);
  assert.equal(check.data.role, "teacher");

  const reg = await post("/auth/register", {
    name: "Tomas Teacher",
    email: "tomasteacher@test.dev",
    password: "password123",
    invite: invToken,
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.role, "teacher");
  teacher = { token: reg.data.token, user: reg.data.user };

  const reuse = await post("/auth/register", {
    name: "Imposter",
    email: "imposter@test.dev",
    password: "password123",
    invite: invToken,
  });
  assert.equal(reuse.status, 400, "a consumed invite is dead");
});

test("students can't create invites or read the admin API", async () => {
  assert.equal((await post("/invites", { role: "teacher" }, { token: student.token })).status, 403);
  assert.equal((await get("/admin/users", { token: student.token })).status, 403);
  assert.equal((await get("/admin/audit", { token: student.token })).status, 403);
});

// ------------------------------------------------------------------ courses

test("teachers create courses; students join by course code; roles are enforced", async () => {
  assert.equal(
    (await post("/courses", { name: "Nope" }, { token: student.token })).status,
    403,
    "students can't create courses"
  );

  const c = await post("/courses", { name: "Algebra I", description: "Numbers" }, { token: teacher.token });
  assert.equal(c.status, 201);
  courseId = c.data.course.id;

  const join = await post("/courses/join", { code: c.data.course.code }, { token: student.token });
  assert.equal(join.status, 200);

  const list = await get("/courses", { token: student.token });
  assert.equal(list.data.courses.length, 1);
  assert.equal(list.data.courses[0].code, undefined, "students don't see the course join code");
});

test("tenants are isolated: org B can't see or join org A content", async () => {
  const view = await get(`/courses/${courseId}`, { token: orgB.token });
  assert.ok([403, 404].includes(view.status));

  const teacherB = await newTeacher(orgB.token, "Bea TeacherB");
  const viewT = await get(`/courses/${courseId}`, { token: teacherB.token });
  assert.ok([403, 404].includes(viewT.status));

  const courseA = await dbq("SELECT code FROM courses WHERE id = $1", [courseId]);
  const cross = await post("/courses/join", { code: courseA.rows[0].code }, { token: orgB.token });
  assert.equal(cross.status, 404, "course codes don't resolve across organizations");
});

// ------------------------------------------------- assignments & test safety

let testAssignmentId;
let testQuestionId;
let homeworkId;

test("unpublished tests are invisible to students — list and direct id", async () => {
  const mk = await post(
    `/courses/${courseId}/assignments`,
    { title: "Midterm", type: "test", points: 100 },
    { token: teacher.token }
  );
  assert.equal(mk.status, 201);
  assert.equal(mk.data.assignment.published, false, "tests start unpublished");
  testAssignmentId = mk.data.assignment.id;

  const list = await get(`/courses/${courseId}/assignments`, { token: student.token });
  assert.equal(list.data.assignments.length, 0, "student list hides the unpublished test");

  const probe = await get(`/assignments/${testAssignmentId}`, { token: student.token });
  assert.equal(probe.status, 404, "probing the id doesn't leak the questions");

  const submit = await post(`/assignments/${testAssignmentId}/submissions`, { answers: {} }, { token: student.token });
  assert.equal(submit.status, 400, "can't submit to an unpublished test");
});

test("publishing requires questions; once published the student can see it", async () => {
  const early = await patch(`/assignments/${testAssignmentId}/publish`, { published: true }, { token: teacher.token });
  assert.equal(early.status, 400, "can't publish an empty test");

  const q = await post(
    `/assignments/${testAssignmentId}/questions`,
    { prompt: "2+2?", type: "choice", options: ["3", "4"], correct_index: 1 },
    { token: teacher.token }
  );
  assert.equal(q.status, 201);
  testQuestionId = q.data.questions[0].id;

  const pub = await patch(`/assignments/${testAssignmentId}/publish`, { published: true }, { token: teacher.token });
  assert.equal(pub.status, 200);

  const view = await get(`/assignments/${testAssignmentId}`, { token: student.token });
  assert.equal(view.status, 200);
  assert.equal(view.data.assignment.questions.length, 1);
  assert.equal(view.data.assignment.questions[0].correct_index, undefined, "answer key hidden until graded");
});

test("homework: student submits, teacher grades, grade lands in the audit log", async () => {
  const mk = await post(
    `/courses/${courseId}/assignments`,
    { title: "Essay 1", type: "homework", points: 100 },
    { token: teacher.token }
  );
  homeworkId = mk.data.assignment.id;

  const sub = await post(
    `/assignments/${homeworkId}/submissions`,
    { content: "My essay text" },
    { token: student.token }
  );
  assert.equal(sub.status, 201);

  assert.equal(
    (await patch(`/submissions/${sub.data.submission.id}/grade`, { grade: 88 }, { token: student.token })).status,
    403,
    "students can't grade"
  );

  const graded = await patch(
    `/submissions/${sub.data.submission.id}/grade`,
    { grade: 88, feedback: "Solid" },
    { token: teacher.token }
  );
  assert.equal(graded.status, 200);
  assert.equal(Number(graded.data.submission.grade), 88);

  const audit = await get("/admin/audit?limit=200", { token: orgA.token });
  assert.equal(audit.status, 200);
  const gradeEvent = audit.data.events.find((e) => e.action === "submission.grade");
  assert.ok(gradeEvent, "grading is audited");
  assert.equal(gradeEvent.details.grade, 88);
  assert.ok(
    audit.data.events.some((e) => e.action === "auth.login_failed"),
    "failed logins are audited"
  );
});

test("graded tests retain question-level evidence for the student's learning plan", async () => {
  const sub = await post(
    `/assignments/${testAssignmentId}/submissions`,
    { answers: { [testQuestionId]: 0 } },
    { token: student.token }
  );
  assert.equal(sub.status, 201);

  const graded = await patch(
    `/submissions/${sub.data.submission.id}/grade`,
    {
      grade: 0,
      feedback: "Review basic addition",
      marks: { [testQuestionId]: false },
    },
    { token: teacher.token }
  );
  assert.equal(graded.status, 200);
});

// --------------------------------------------------------------- AI toolset

test("assistant tools enforce the same data rules (in-process)", async () => {
  process.env.DATABASE_URL = (await import("./helpers.js")).TEST_DB_URL;
  const { executeTool } = await import("../src/ai/tools.js");

  const draft = await post(
    `/courses/${courseId}/assignments`,
    { title: "Final Exam", type: "test" },
    { token: teacher.token }
  );
  const finalId = draft.data.assignment.id;

  const studentUser = { ...student.user, organization_id: student.user.organization.id };
  const teacherUser = { ...teacher.user, organization_id: teacher.user.organization.id };

  const evidence = await executeTool(studentUser, "get_my_learning_evidence", {
    course_id: courseId,
  });
  assert.equal(evidence.has_graded_work, true);
  assert.equal(evidence.graded_assessment_count, 2);
  const testEvidence = evidence.assessments.find((a) => a.assignment_id === testAssignmentId);
  assert.equal(testEvidence.type, "test");
  assert.equal(testEvidence.feedback, "Review basic addition");
  assert.equal(testEvidence.questions.length, 1);
  assert.equal(testEvidence.questions[0].prompt, "2+2?");
  assert.equal(testEvidence.questions[0].response, "3");
  assert.equal(testEvidence.questions[0].correct, false);
  assert.equal(testEvidence.questions[0].correct_index, undefined, "answer key is never returned");

  await assert.rejects(
    () => executeTool(teacherUser, "get_my_learning_evidence", { course_id: courseId }),
    /only to students/i,
    "teachers cannot use the self-only evidence tool to inspect a student"
  );

  const newcomer = await newStudent(orgA.token, "Nora Newcomer");
  const course = await dbq("SELECT code FROM courses WHERE id = $1", [courseId]);
  const joined = await post(
    "/courses/join",
    { code: course.rows[0].code },
    { token: newcomer.token }
  );
  assert.equal(joined.status, 200);
  const newcomerUser = {
    ...newcomer.user,
    organization_id: newcomer.user.organization.id,
  };
  const newcomerEvidence = await executeTool(newcomerUser, "get_my_learning_evidence", {
    course_id: courseId,
  });
  assert.equal(newcomerEvidence.has_graded_work, false);
  assert.equal(newcomerEvidence.graded_assessment_count, 0);
  assert.deepEqual(newcomerEvidence.assessments, []);
  assert.match(newcomerEvidence.guidance, /provisional starter plan/i);

  const listed = await executeTool(studentUser, "list_assignments", { course_id: courseId });
  assert.ok(!listed.some((a) => a.id === finalId), "unpublished test hidden from the student tool");

  const materials = await executeTool(studentUser, "search_files", {
    query: "",
    course_id: courseId,
    kind: "material",
  });
  assert.ok(Array.isArray(materials), "the preflight can list a course's class-content materials");

  const people = await executeTool(studentUser, "list_course_people", { course_id: courseId });
  assert.equal(people.course.id, courseId);
  assert.equal(people.teacher.id, teacher.user.id);
  assert.ok(people.students.some((person) => person.id === student.user.id));

  const navigated = await executeTool(studentUser, "navigate", {
    target: "course",
    id: courseId,
    section: "files",
  });
  assert.deepEqual(navigated, {
    navigated: true,
    target: "course",
    id: courseId,
    section: "files",
  });
  await assert.rejects(
    () =>
      executeTool(studentUser, "navigate", {
        target: "assignment",
        id: homeworkId,
        section: "files",
      }),
    /only valid for course navigation.*assignment/i,
    "course sections cannot be attached to resource navigation"
  );

  const subRow = await dbq("SELECT id, grade FROM submissions WHERE assignment_id = $1", [homeworkId]);
  const gradeResult = await executeTool(teacherUser, "grade_submission", {
    submission_id: subRow.rows[0].id,
    grade: 10,
  });
  assert.equal(gradeResult.pending_confirmation, true, "AI grading needs in-app confirmation");
  const after = await dbq("SELECT grade FROM submissions WHERE id = $1", [subRow.rows[0].id]);
  assert.equal(Number(after.rows[0].grade), 88, "the grade tool wrote nothing");

  const announce = await executeTool(teacherUser, "post_announcement", {
    course_id: courseId,
    title: "Hello",
    body: "World",
  });
  assert.equal(announce.pending_confirmation, true, "AI announcements need in-app confirmation");
  const rows = await dbq("SELECT count(*)::int AS n FROM announcements WHERE course_id = $1", [courseId]);
  assert.equal(rows.rows[0].n, 0, "the announcement tool wrote nothing");

  await assert.rejects(
    () => executeTool(studentUser, "delete_course", { course_id: courseId }),
    /not its teacher/i,
    "students can't even stage a course deletion"
  );
});

// ------------------------------------------------------------------ billing

test("billing fails closed: an expired org is locked out until renewal", async () => {
  const orgId = orgA.user.organization.id;
  await dbq("UPDATE organizations SET subscription_ends_at = now() - interval '1 day' WHERE id = $1", [orgId]);

  assert.equal((await get("/courses", { token: teacher.token })).status, 402);
  assert.equal((await get("/courses", { token: student.token })).status, 402);

  assert.equal(
    (await post("/billing/checkout", undefined, { token: student.token })).status,
    403,
    "only admins can activate billing"
  );

  const renew = await post("/billing/checkout", undefined, { token: orgA.token });
  assert.equal(renew.status, 200);
  assert.equal(renew.data.activated, true, "demo mode grants a pass");
  assert.equal((await get("/courses", { token: teacher.token })).status, 200);
});

test("the Stripe webhook endpoint refuses to exist without Stripe configured", async () => {
  const r = await post("/billing/webhook", { type: "invoice.paid" });
  assert.equal(r.status, 404, "demo mode has no webhook — forged events land nowhere");
});

// -------------------------------------------------------- session revocation

test("changing the password revokes every other session", async () => {
  const oldToken = student.token;
  const changed = await post(
    "/auth/change-password",
    { current_password: "password123", new_password: "password456" },
    { token: oldToken }
  );
  assert.equal(changed.status, 200);
  assert.ok(changed.data.token, "a fresh token comes back");

  assert.equal((await get("/auth/me", { token: oldToken })).status, 401, "the old token is dead");
  assert.equal((await get("/auth/me", { token: changed.data.token })).status, 200);
  student.token = changed.data.token;
});

test("log out everywhere kills the current token too", async () => {
  const r = await post("/auth/logout-all", undefined, { token: student.token });
  assert.equal(r.status, 200);
  assert.equal((await get("/auth/me", { token: student.token })).status, 401);

  const relogin = await post("/auth/login", { email: "anastudent@test.dev", password: "password456" });
  assert.equal(relogin.status, 200);
  student.token = relogin.data.token;
});

// ------------------------------------------------------- admin user controls

test("suspension locks the account immediately and reversibly", async () => {
  const sid = student.user.id;
  assert.equal(
    (await patch(`/admin/users/${sid}/suspended`, { suspended: true }, { token: orgA.token })).status,
    200
  );
  assert.equal((await get("/auth/me", { token: student.token })).status, 401, "live session dies");
  assert.equal(
    (await post("/auth/login", { email: "anastudent@test.dev", password: "password456" })).status,
    403,
    "no new logins while suspended"
  );

  assert.equal(
    (await patch(`/admin/users/${sid}/suspended`, { suspended: false }, { token: orgA.token })).status,
    200
  );
  const back = await post("/auth/login", { email: "anastudent@test.dev", password: "password456" });
  assert.equal(back.status, 200);
  student.token = back.data.token;
});

test("role changes take effect immediately (old token revoked)", async () => {
  const extra = await newStudent(orgA.token, "Rolando Roleflip");
  const r = await patch(`/admin/users/${extra.user.id}/role`, { role: "teacher" }, { token: orgA.token });
  assert.equal(r.status, 200);
  assert.equal((await get("/auth/me", { token: extra.token })).status, 401, "pre-change token is dead");

  const relogin = await post("/auth/login", { email: "rolandoroleflip@test.dev", password: "password123" });
  assert.equal(relogin.data.user.role, "teacher");
});

test("admin safety rails: no self-demotion, no deleting teachers with courses, no orphaned orgs", async () => {
  assert.equal(
    (await patch(`/admin/users/${orgA.user.id}/role`, { role: "student" }, { token: orgA.token })).status,
    400,
    "can't change your own role"
  );
  assert.equal(
    (await del(`/admin/users/${orgA.user.id}`, { token: orgA.token })).status,
    400,
    "can't delete yourself (also the last admin)"
  );
  assert.equal(
    (await del(`/admin/users/${teacher.user.id}`, { token: orgA.token })).status,
    409,
    "deleting a teacher who owns courses is refused"
  );
  assert.equal(
    (await del(`/admin/users/${student.user.id}`, { token: orgB.token })).status,
    404,
    "admins can't touch users of other orgs"
  );
});

test("admin-issued password reset link works and is single-use", async () => {
  const extra = await newStudent(orgA.token, "Olvido Clave");
  const issued = await post(`/admin/users/${extra.user.id}/reset-password`, undefined, { token: orgA.token });
  assert.equal(issued.status, 200);
  const token = new URL(issued.data.link).searchParams.get("token");

  const reset = await post("/auth/reset", { token, password: "brand-new-pass" });
  assert.equal(reset.status, 200);

  const reuse = await post("/auth/reset", { token, password: "another-pass" });
  assert.equal(reuse.status, 400, "reset tokens are single-use");

  const login = await post("/auth/login", { email: "olvidoclave@test.dev", password: "brand-new-pass" });
  assert.equal(login.status, 200);
});

// ------------------------------------------- institution profile & grading

test("branding carries the institution profile; school is the default", async () => {
  const b = await get("/branding", { token: orgA.token });
  assert.equal(b.status, 200);
  assert.equal(b.data.institution_type, "school");
  assert.equal(b.data.capabilities.meetings, true, "shared-core module on");
  assert.equal(b.data.capabilities.parent_portal, true, "school-profile capability on");
  assert.equal(b.data.capabilities.terms, false, "college capability off for a school");
  assert.equal(b.data.grading_scheme, null, "points default = no scheme stored");
});

test("admins set the institution type; the capability map follows it", async () => {
  assert.equal(
    (await post("/branding", { institution_type: "college" }, { token: student.token })).status,
    403,
    "only admins change the institution profile"
  );
  assert.equal(
    (await post("/branding", { institution_type: "academy" }, { token: orgB.token })).status,
    400,
    "unknown types are rejected"
  );

  const set = await post("/branding", { institution_type: "college" }, { token: orgB.token });
  assert.equal(set.status, 200);
  assert.equal(set.data.institution_type, "college");
  assert.equal(set.data.capabilities.terms, true, "college capabilities switch on");
  assert.equal(set.data.capabilities.parent_portal, false, "school-only capability switches off");

  const a = await get("/branding", { token: orgA.token });
  assert.equal(a.data.institution_type, "school", "org A is untouched — the profile is per-tenant");
});

test("capability-gated modules stay reachable for types that have them", async () => {
  const tB = await newTeacher(orgB.token, "Marta MeetB");
  const c = await post("/courses", { name: "Calculus" }, { token: tB.token });
  const m = await post(
    `/courses/${c.data.course.id}/meetings`,
    { title: "Office hours", join_url: "https://meet.example.com/x" },
    { token: tB.token }
  );
  assert.equal(m.status, 201, "meetings are on for every institution type");
});

test("grading schemes: presets, custom validation, reset — raw points never move", async () => {
  let r = await post("/branding", { grading_scheme: "es_0_10" }, { token: orgA.token });
  assert.equal(r.status, 200);
  assert.equal(r.data.grading_scheme.preset, "es_0_10");
  assert.equal(r.data.grading_scheme.type, "scale");
  assert.equal(r.data.grading_scheme.max, 10);

  const sub = await dbq("SELECT grade FROM submissions WHERE assignment_id = $1", [homeworkId]);
  assert.equal(Number(sub.rows[0].grade), 88, "the scheme is display-only; stored points untouched");

  assert.equal(
    (await post("/branding", { grading_scheme: "klingon" }, { token: orgA.token })).status,
    400,
    "unknown presets are rejected"
  );
  assert.equal(
    (await post("/branding", { grading_scheme: { type: "scale", min: 10, max: 0 } }, { token: orgA.token })).status,
    400,
    "a scale needs min < max"
  );
  assert.equal(
    (await post("/branding", { grading_scheme: { type: "letter", bands: [] } }, { token: orgA.token })).status,
    400,
    "a letter scheme needs bands"
  );

  r = await post(
    "/branding",
    { grading_scheme: { type: "letter", bands: [{ min: 0, label: "F" }, { min: 90, label: "A" }] } },
    { token: orgA.token }
  );
  assert.equal(r.status, 200);
  assert.equal(r.data.grading_scheme.preset, "custom");
  assert.equal(r.data.grading_scheme.bands[0].label, "A", "bands come back sorted high to low");

  r = await post("/branding", { grading_scheme: "" }, { token: orgA.token });
  assert.equal(r.data.grading_scheme, null, "empty string resets to the points default");
});

test("theme preference persists in account settings", async () => {
  const r = await patch("/auth/settings", { theme: "dark" }, { token: student.token });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.settings.theme, "dark");
  const me = await get("/auth/me", { token: student.token });
  assert.equal(me.data.user.settings.theme, "dark");
});

// ------------------------------------------------------------ files & quota

test("uploads: quota is enforced per org and HTML never serves inline", async () => {
  const upload = async (name, bytes, type = "application/octet-stream") => {
    const fd = new FormData();
    fd.append("file", new Blob([bytes], { type }), name);
    const res = await fetch(`${(await import("./helpers.js")).BASE}/api/courses/${courseId}/files`, {
      method: "POST",
      headers: { Authorization: `Bearer ${teacher.token}`, "X-Forwarded-For": "10.77.0.1" },
      body: fd,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* ignore */
    }
    return { status: res.status, data };
  };

  const html = await upload("evil.html", "<script>alert(1)</script>", "text/html");
  assert.equal(html.status, 201);
  const raw = await fetch(
    `${(await import("./helpers.js")).BASE}/api/files/${html.data.file.id}/raw`,
    { headers: { Authorization: `Bearer ${teacher.token}` } }
  );
  assert.ok(
    raw.headers.get("content-type").includes("application/octet-stream"),
    "HTML uploads are served as opaque blobs, never executable on our origin"
  );

  const small = await upload("small.bin", new Uint8Array(400 * 1024));
  assert.equal(small.status, 201, "within the 1 MB test quota");
  const over = await upload("big.bin", new Uint8Array(800 * 1024));
  assert.equal(over.status, 413, "the upload that would cross the quota is refused");
});

test("file ids are numeric — traversal probes just 404", async () => {
  const r = await fetch(
    `${(await import("./helpers.js")).BASE}/api/files/..%2F..%2Fetc%2Fpasswd/download`,
    { headers: { Authorization: `Bearer ${teacher.token}` } }
  );
  assert.equal(r.status, 404);
});

// ---------------------------------------------------------------- misc guards

test("AI chat is absent without an API key; health says so", async () => {
  const status = await get("/ai/status");
  assert.equal(status.data.enabled, false);
  const chat = await post("/ai/chat", { messages: [{ role: "user", content: "hi" }] }, { token: student.token });
  assert.equal(chat.status, 404);

  const stats = await get("/ai/preflight-stats", { token: orgA.token });
  assert.equal(stats.status, 200);
  assert.equal(stats.data.preflight.total, 0);
  assert.equal(stats.data.preflight.resets_on_restart, true);
  assert.equal(
    (await get("/ai/preflight-stats", { token: student.token })).status,
    403,
    "only organization admins can inspect aggregate assistant metrics"
  );
});

test("no token, no API", async () => {
  assert.equal((await get("/courses")).status, 401);
  assert.equal((await get("/notifications")).status, 401);
  assert.equal((await get(`/courses/${courseId}/assignments`)).status, 401);
});

test("boot log announced the expected configuration", () => {
  const log = serverLog();
  assert.ok(log.includes("demo mode"), "billing booted in demo mode");
  assert.ok(log.includes("disabled (no ANTHROPIC_API_KEY)"), "AI disabled without a key");
});
