import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyCourseSectionPreflight,
  getPreflightStats,
  isCourseSectionInfoRequest,
  planCourseSectionPreflight,
  PREFLIGHT_MIN_CONFIDENCE,
  recordPreflightOutcome,
} from "../src/ai/preflight.js";

const courses = [
  { id: 11, name: "Biology 101" },
  { id: 22, name: "World History" },
];

const plan = (text, pathname = "/") =>
  planCourseSectionPreflight({ text, courses, pathname });

test("preflight recognizes read-only questions for each course section", () => {
  assert.deepEqual(plan("Any pending assignments in Biology?"), {
    course: { id: 11, name: "Biology 101" },
    section: "assignments",
    navigation: { target: "course", id: 11, section: "assignments" },
    tool: "list_assignments",
    input: { course_id: 11 },
  });

  assert.deepEqual(plan("What files are available in World History?"), {
    course: { id: 22, name: "World History" },
    section: "files",
    navigation: { target: "course", id: 22, section: "files" },
    tool: "search_files",
    input: { query: "", course_id: 22, kind: "file" },
  });

  assert.deepEqual(plan("Show the class slides for Biology"), {
    course: { id: 11, name: "Biology 101" },
    section: "content",
    navigation: { target: "course", id: 11, section: "content" },
    tool: "search_files",
    input: { query: "", course_id: 11, kind: "material" },
  });

  assert.deepEqual(plan("When is the next World History meeting?"), {
    course: { id: 22, name: "World History" },
    section: "announcements",
    navigation: { target: "course", id: 22, section: "announcements" },
    tool: "list_meetings",
    input: { course_id: 22, upcoming_only: true },
  });

  assert.deepEqual(plan("Who is the Biology teacher?"), {
    course: { id: 11, name: "Biology 101" },
    section: "people",
    navigation: { target: "course", id: 11, section: "people" },
    tool: "list_course_people",
    input: { course_id: 11 },
  });
});

test("preflight understands Spanish and normalized course names", () => {
  const spanishCourses = [{ id: 11, name: "Biología 101" }];
  assert.equal(isCourseSectionInfoRequest("¿Hay tareas pendientes en Biología?"), true);
  assert.deepEqual(
    planCourseSectionPreflight({
      text: "¿Hay tareas pendientes en Biología?",
      courses: spanishCourses,
      pathname: "/",
    }),
    {
    course: { id: 11, name: "Biología 101" },
    section: "assignments",
    navigation: { target: "course", id: 11, section: "assignments" },
    tool: "list_assignments",
    input: { course_id: 11 },
    }
  );
});

test("pending work implies Assignments and tolerates Biology/Biología wording", () => {
  assert.deepEqual(plan("do i have anything pending in biologia?"), {
    course: { id: 11, name: "Biology 101" },
    section: "assignments",
    navigation: { target: "course", id: 11, section: "assignments" },
    tool: "list_assignments",
    input: { course_id: 11 },
  });
});

test("the current course supplies context when no course name is written", () => {
  assert.deepEqual(plan("Any upcoming assignments?", "/courses/22"), {
    course: { id: 22, name: "World History" },
    section: "assignments",
    navigation: { target: "course", id: 22, section: "assignments" },
    tool: "list_assignments",
    input: { course_id: 22, upcoming_only: true },
  });
});

test("preflight stays out of writes, broad questions, and multi-section requests", () => {
  assert.equal(plan("Create an assignment in Biology"), null);
  assert.equal(plan("Help me draft an announcement for Biology"), null);
  assert.equal(plan("Explain photosynthesis for Biology"), null);
  assert.equal(plan("Compare assignments in Biology and World History"), null);
  assert.equal(plan("Show Biology assignments and files"), null);
});

test("preflight refuses ambiguous course aliases", () => {
  const ambiguousCourses = [
    { id: 1, name: "Biology 101" },
    { id: 2, name: "Biology 201" },
  ];
  assert.equal(
    planCourseSectionPreflight({
      text: "Any pending Biology assignments?",
      courses: ambiguousCourses,
      pathname: "/",
    }),
    null
  );
});

test("synonyms map to sections without weakening write protections", () => {
  assert.equal(plan("Can I see the docs for Biology?").section, "files");
  assert.equal(plan("What is on my Biology to do list?").section, "assignments");
  assert.equal(plan("Show the latest class updates in Biology").section, "announcements");
  assert.equal(plan("Who else is enrolled in Biology?").section, "people");
  assert.equal(plan("Could you grade this Biology assignment?"), null);
});

test("classification exposes confidence and privacy-safe rejection reasons", () => {
  const matched = classifyCourseSectionPreflight({
    text: "do i have anything pending in biologia?",
    courses,
    pathname: "/",
  });
  assert.equal(matched.matched, true);
  assert.ok(matched.confidence >= PREFLIGHT_MIN_CONFIDENCE);
  assert.equal(matched.sectionSource, "inferred");
  assert.equal(matched.courseMatch, "fuzzy_alias");

  const write = classifyCourseSectionPreflight({
    text: "Create a Biology assignment",
    courses,
  });
  assert.equal(write.reason, "write_intent");

  const multiple = classifyCourseSectionPreflight({
    text: "Show Biology assignments and files",
    courses,
  });
  assert.equal(multiple.reason, "multiple_sections");

  const lowConfidence = classifyCourseSectionPreflight({
    text: "Assignments?",
    courses: [{ id: 11, name: "Biology 101" }],
  });
  assert.equal(lowConfidence.reason, "low_confidence");
  assert.equal(lowConfidence.confidence, PREFLIGHT_MIN_CONFIDENCE - 1);
});

test("aggregate metrics retain counts only and stay organization-scoped", () => {
  const organizationId = "preflight-test-org";
  recordPreflightOutcome(organizationId, {
    matched: true,
    reason: "matched",
    section: "assignments",
  });
  recordPreflightOutcome(organizationId, {
    matched: false,
    reason: "ambiguous_course",
  });

  assert.deepEqual(getPreflightStats(organizationId), {
    total: 2,
    matched: 1,
    rejected: 1,
    reasons: { ambiguous_course: 1 },
    sections: { assignments: 1 },
    match_rate: 0.5,
    resets_on_restart: true,
  });
  assert.equal(getPreflightStats("another-org").total, 0);
});
