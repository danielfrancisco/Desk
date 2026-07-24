import crypto from "node:crypto";
import { query } from "../db.js";
import { canAccessCourse, isCourseTeacher } from "../middleware/courseAccess.js";
import { reindexAssignment, reindexFile } from "../search.js";
import { notifyUsers, courseStudentIds } from "../routes/notifications.js";
import { audit } from "../audit.js";

// Every tool runs with the requesting user's identity — the assistant can never
// see or do more than the signed-in user could through the regular UI. The goal
// is full parity: anything a user can do in the UI, the assistant can do too —
// EXCEPT school-wide branding and billing, which are admin-only, high-risk
// actions deliberately kept out of the assistant's reach (the assistant isn't
// even shown to admins).

export const toolDefinitions = [
  {
    name: "list_my_courses",
    description:
      "List the courses the current user teaches or is enrolled in. Call this first when you need a course_id for another tool.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "search_files",
    description:
      "Search course files by name or description. Call this when the user is looking for a file, document, slides, or other course material. An empty query lists files, and kind can restrict the result to the Files or Class content tab. Returns matching files with ids; the user can download a file at /files/<id>.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Keywords to match against file names and descriptions. Use few, broad keywords.",
        },
        course_id: {
          type: "integer",
          description: "Restrict the search to one course. Omit to search every course the user belongs to.",
        },
        kind: {
          type: "string",
          enum: ["file", "material"],
          description: "Restrict to regular course files or class-content materials. Omit to search both.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "search_content",
    description:
      "Search the full text INSIDE the course materials — assignment instructions, test questions, announcements, and the extracted contents of uploaded files and slides — not just their titles. Use this to answer questions about what the materials actually say (e.g. 'what's on the biology test', 'summarize the slides about photosynthesis', 'which handout mentions the lab safety rules'). Returns ranked matches, each with a short snippet, the source type/id, and a link. Prefer this over search_files when the user asks about content rather than just locating a file by name. Scoped to the user's own courses.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look for — keywords or a short phrase." },
        course_id: {
          type: "integer",
          description: "Restrict to one course. Omit to search every course the user belongs to.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "list_assignments",
    description:
      "List assignments (homework, tests, activities) visible to the user, including due dates and — for students — whether they already submitted. Call this for questions about homework, deadlines, or upcoming work.",
    input_schema: {
      type: "object",
      properties: {
        course_id: {
          type: "integer",
          description: "Restrict to one course. Omit for all of the user's courses.",
        },
        upcoming_only: {
          type: "boolean",
          description: "If true, only assignments due in the future.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_my_learning_evidence",
    description:
      "Get the current student's own graded learning evidence for a personalized learning plan. Returns graded assignments and tests only: scores, teacher feedback, and — for graded tests — the student's answer and whether it was correct for each question. It never returns another student's work, ungraded work, unpublished test content, or answer keys. Call this whenever a student asks what to study, how to improve, for a study/learning plan, or for a personalized learning path. If has_graded_work is false, be explicit that there is not enough assessment evidence yet and give a provisional starter strategy instead.",
    input_schema: {
      type: "object",
      properties: {
        course_id: {
          type: "integer",
          description: "Restrict the evidence to one of the student's courses. Omit for all of their courses.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_announcements",
    description: "List recent announcements in a course.",
    input_schema: {
      type: "object",
      properties: {
        course_id: { type: "integer" },
      },
      required: ["course_id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_course_people",
    description:
      "List the teacher and enrolled students in a course. Use this for read-only questions about the course roster, teacher, students, classmates, or enrollment.",
    input_schema: {
      type: "object",
      properties: {
        course_id: { type: "integer" },
      },
      required: ["course_id"],
      additionalProperties: false,
    },
  },
  {
    name: "create_assignment",
    description:
      "Create an assignment in a course. Teachers only. This opens an in-app confirmation the teacher must accept before anything is created (tests start unpublished either way).",
    input_schema: {
      type: "object",
      properties: {
        course_id: { type: "integer" },
        title: { type: "string" },
        instructions: { type: "string" },
        type: { type: "string", enum: ["homework", "test", "activity"] },
        points: { type: "integer", description: "Max points, default 100." },
        due_at: {
          type: "string",
          description: "Due date as an ISO 8601 timestamp, e.g. 2026-06-17T23:59:00Z. Omit if no due date.",
        },
      },
      required: ["course_id", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "post_announcement",
    description:
      "Post an announcement to a course. Teachers only. This opens an in-app confirmation showing the exact wording; nothing is visible to students until the teacher accepts it.",
    input_schema: {
      type: "object",
      properties: {
        course_id: { type: "integer" },
        title: { type: "string" },
        body: { type: "string" },
      },
      required: ["course_id", "title", "body"],
      additionalProperties: false,
    },
  },
  {
    name: "navigate",
    description:
      "Open the relevant page in the Desk interface for the user. For every request scoped to exactly one course, call this even if the request is informational rather than an explicit command to open something. Set target='course' and choose the matching section, or navigate directly to a concrete assignment, file, or meeting when that is the better destination. Resolve names to ids first.",
    input_schema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          enum: ["course", "assignment", "file", "meeting", "home"],
          description: "Which kind of page to open.",
        },
        id: {
          type: "integer",
          description: "Id of the course, assignment, file, or meeting to open. Omit only when target is 'home'.",
        },
        section: {
          type: "string",
          enum: ["assignments", "files", "content", "announcements", "people"],
          description:
            "Course tab to open. Use only with target='course': assignments for homework/tests/deadlines/grades, files for documents, content for class materials/slides, announcements for announcements/meetings, or people for the roster.",
        },
      },
      required: ["target"],
      additionalProperties: false,
    },
  },
  {
    name: "list_meetings",
    description:
      "List video meetings for the user's courses, including the join_url. Use this for 'join the latest meeting', 'what meetings do I have', or to find a meeting id before navigating to it.",
    input_schema: {
      type: "object",
      properties: {
        course_id: { type: "integer", description: "Restrict to one course. Omit for all of the user's courses." },
        upcoming_only: { type: "boolean", description: "If true, only meetings scheduled in the future." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_meeting",
    description:
      "Schedule a video meeting for a course and invite the students (posts an announcement with a Join button). Teachers only. The user must give you the meeting link (a Zoom/Meet/Teams/etc. URL) — you cannot create the video room yourself. Confirm the title and link before calling.",
    input_schema: {
      type: "object",
      properties: {
        course_id: { type: "integer" },
        title: { type: "string" },
        join_url: { type: "string", description: "The meeting link the teacher provides (http/https)." },
        scheduled_at: {
          type: "string",
          description: "When the meeting starts, as an ISO 8601 timestamp. Omit if not scheduled.",
        },
      },
      required: ["course_id", "title", "join_url"],
      additionalProperties: false,
    },
  },
  {
    name: "attach_file_to_assignment",
    description:
      "Attach an existing course file (e.g. the homework/test document) to an assignment so students can download it. Teachers only. The file must already be uploaded to the course — you cannot upload new files yourself; ask the teacher to upload it via the Files section first, then attach it by id (use search_files to find the id).",
    input_schema: {
      type: "object",
      properties: {
        assignment_id: { type: "integer" },
        file_id: { type: "integer" },
      },
      required: ["assignment_id", "file_id"],
      additionalProperties: false,
    },
  },
  {
    name: "submit_assignment",
    description:
      "Submit a student's work to an assignment — text, an already-uploaded file (by id), and/or a link (e.g. a cloud document). You cannot upload a new file yourself; if the student needs to upload one, tell them to use the Submit area on the assignment page. Provide at least one of content, file_id, or link_url.",
    input_schema: {
      type: "object",
      properties: {
        assignment_id: { type: "integer" },
        content: { type: "string", description: "Typed answer text." },
        file_id: { type: "integer", description: "Id of an already-uploaded course file to submit." },
        link_url: { type: "string", description: "A link to the work (http/https), e.g. a cloud doc." },
      },
      required: ["assignment_id"],
      additionalProperties: false,
    },
  },
  {
    name: "download_file",
    description:
      "Download a file to the user's device. Call this once per file — e.g. for 'download all my pending assignment files', resolve the pending assignments with list_assignments (each includes its attached files) and call download_file for each file id. The download happens immediately in the user's browser.",
    input_schema: {
      type: "object",
      properties: {
        file_id: { type: "integer" },
      },
      required: ["file_id"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_course",
    description:
      "Delete one of the teacher's OWN courses. This does NOT delete immediately — it opens a confirmation in the app where the teacher must type the course name to confirm. Only the course's own teacher can delete it. Resolve the course name to an id with list_my_courses first. After calling, tell the user you've opened a confirmation in the app; never claim the course is already deleted.",
    input_schema: {
      type: "object",
      properties: {
        course_id: { type: "integer" },
      },
      required: ["course_id"],
      additionalProperties: false,
    },
  },
  {
    name: "create_course",
    description:
      "Create a new course. Teachers only — the current user becomes its teacher and gets a join code to share with students. Confirm the course name with the teacher before calling.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The course name, e.g. 'Philosophy'." },
        description: { type: "string", description: "Optional short description." },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "join_course",
    description:
      "Enroll the current user in a course using its join code (the code a teacher shares). Use when the user says e.g. 'join the class with code ABCD1234'.",
    input_schema: {
      type: "object",
      properties: {
        code: { type: "string", description: "The course join code." },
      },
      required: ["code"],
      additionalProperties: false,
    },
  },
  {
    name: "update_course",
    description:
      "Rename a course or change its description. Only the course's own teacher can do this. Resolve the id with list_my_courses first. Pass only the fields to change — omitted fields are left as they are.",
    input_schema: {
      type: "object",
      properties: {
        course_id: { type: "integer" },
        name: { type: "string", description: "New name. Omit to keep the current one." },
        description: { type: "string", description: "New description. Omit to keep the current one." },
      },
      required: ["course_id"],
      additionalProperties: false,
    },
  },
  {
    name: "update_assignment",
    description:
      "Edit an existing assignment's title, instructions, points, or due date. Teachers only. Pass only the fields to change — omitted fields keep their current values; pass due_at as an empty string to clear the due date. Confirm the changes before calling. To edit a test's questions, use add_question / remove_question.",
    input_schema: {
      type: "object",
      properties: {
        assignment_id: { type: "integer" },
        title: { type: "string" },
        instructions: { type: "string" },
        points: { type: "integer" },
        due_at: { type: "string", description: "ISO 8601 timestamp, or an empty string to clear the due date." },
      },
      required: ["assignment_id"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_assignment",
    description:
      "Delete an assignment and all of its submissions. Teachers only. This does NOT delete immediately — it opens a confirmation in the app the teacher must accept. After calling, tell the user you've opened a confirmation; never claim it is already deleted.",
    input_schema: {
      type: "object",
      properties: { assignment_id: { type: "integer" } },
      required: ["assignment_id"],
      additionalProperties: false,
    },
  },
  {
    name: "set_assignment_published",
    description:
      "Publish or unpublish a test so students can (or can't) see and take it. Teachers only. Publishing requires the test to have at least one question. Pass published=false to hide it again. This does NOT apply immediately — it opens a confirmation in the app the teacher must accept; after calling, say you've opened a confirmation.",
    input_schema: {
      type: "object",
      properties: {
        assignment_id: { type: "integer" },
        published: { type: "boolean", description: "true to publish (default), false to unpublish." },
      },
      required: ["assignment_id"],
      additionalProperties: false,
    },
  },
  {
    name: "reopen_assignment",
    description:
      "Reopen a published test for editing. WARNING: this DISCARDS ALL student submissions and grades for the test and unpublishes it. Teachers only. It does NOT apply immediately — it opens a confirmation dialog in the app the teacher must accept; after calling, spell out that accepting will discard every submission.",
    input_schema: {
      type: "object",
      properties: { assignment_id: { type: "integer" } },
      required: ["assignment_id"],
      additionalProperties: false,
    },
  },
  {
    name: "add_question",
    description:
      "Add a question to a test assignment. Teachers only. A 'choice' question needs at least two options and correct_index pointing at the right one; a 'text' question is free-text the teacher grades by hand.",
    input_schema: {
      type: "object",
      properties: {
        assignment_id: { type: "integer" },
        prompt: { type: "string", description: "The question text." },
        type: { type: "string", enum: ["choice", "text"], description: "Defaults to 'choice'." },
        options: {
          type: "array",
          items: { type: "string" },
          description: "Answer options for a choice question (at least two).",
        },
        correct_index: { type: "integer", description: "0-based index of the correct option (choice questions)." },
      },
      required: ["assignment_id", "prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_question",
    description: "Remove a question from a test. Teachers only.",
    input_schema: {
      type: "object",
      properties: {
        assignment_id: { type: "integer" },
        question_id: { type: "integer" },
      },
      required: ["assignment_id", "question_id"],
      additionalProperties: false,
    },
  },
  {
    name: "detach_file_from_assignment",
    description:
      "Remove an attached file from an assignment (the file itself stays in the course). Teachers only. The opposite of attach_file_to_assignment.",
    input_schema: {
      type: "object",
      properties: {
        assignment_id: { type: "integer" },
        file_id: { type: "integer" },
      },
      required: ["assignment_id", "file_id"],
      additionalProperties: false,
    },
  },
  {
    name: "add_file_link",
    description:
      "Add a link (e.g. a cloud document or website) as a course resource in the Files section. Teachers only. Unlike uploading a file, you CAN do this yourself because it's just a URL. The class is notified.",
    input_schema: {
      type: "object",
      properties: {
        course_id: { type: "integer" },
        url: { type: "string", description: "The http(s) link to share." },
        title: { type: "string", description: "Display name. Defaults to the link's host." },
        description: { type: "string" },
      },
      required: ["course_id", "url"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_file",
    description:
      "Delete a course file (or remove a shared link). Allowed for the course teacher or whoever uploaded it. This does NOT delete immediately — it opens a confirmation in the app the user must accept. After calling, say you've opened a confirmation; never claim it is already deleted. Find the id with search_files.",
    input_schema: {
      type: "object",
      properties: { file_id: { type: "integer" } },
      required: ["file_id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_submissions",
    description:
      "List the students' submissions for an assignment — who submitted, when, their grade if graded, and the submission_id needed to grade it. Teachers only. Use for 'who turned in the essay', 'show me submissions', or to find a submission_id before grading.",
    input_schema: {
      type: "object",
      properties: { assignment_id: { type: "integer" } },
      required: ["assignment_id"],
      additionalProperties: false,
    },
  },
  {
    name: "grade_submission",
    description:
      "Grade a student's submission: a numeric grade (0 to the assignment's max points) and optional written feedback. Teachers only. Get the submission_id from list_submissions. This does NOT save immediately — it opens a confirmation in the app showing the student, grade and feedback, which the teacher must accept; after calling, say you've opened the confirmation. (Per-question marking of auto-graded multiple-choice tests isn't supported here — set the overall grade.)",
    input_schema: {
      type: "object",
      properties: {
        submission_id: { type: "integer" },
        grade: { type: "number", description: "Score between 0 and the assignment's max points." },
        feedback: { type: "string", description: "Optional feedback for the student." },
      },
      required: ["submission_id", "grade"],
      additionalProperties: false,
    },
  },
  {
    name: "list_notifications",
    description:
      "List the user's recent in-app notifications (new assignments, files, announcements, submissions), newest first, each marked read or unread.",
    input_schema: {
      type: "object",
      properties: {
        unread_only: { type: "boolean", description: "If true, only notifications not yet read." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "mark_notifications_read",
    description: "Mark all of the user's notifications as read.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "update_settings",
    description:
      "Change the user's own preferences. Currently the interface language. Use when the user says e.g. 'switch the app to Spanish'.",
    input_schema: {
      type: "object",
      properties: {
        language: { type: "string", enum: ["en", "es"], description: "Interface language code." },
      },
      required: ["language"],
      additionalProperties: false,
    },
  },
];

async function assertCourseAccess(user, courseId) {
  if (!(await canAccessCourse(user.id, courseId))) {
    throw new Error(`No access to course ${courseId} (or it does not exist).`);
  }
}

// Loads an assignment and asserts the user teaches its course — the guard shared
// by every teacher-only assignment tool.
async function loadTeacherAssignment(user, assignmentId) {
  const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [assignmentId]);
  const assignment = rows[0];
  if (!assignment || !(await isCourseTeacher(user.id, assignment.course_id))) {
    throw new Error(`Assignment ${assignmentId} not found, or you are not its teacher.`);
  }
  return assignment;
}

const handlers = {
  async list_my_courses(user) {
    const { rows } = await query(
      `SELECT DISTINCT c.id, c.name, c.description, u.name AS teacher_name,
              (c.teacher_id = $1) AS you_teach_it
       FROM courses c
       JOIN users u ON u.id = c.teacher_id
       LEFT JOIN enrollments e ON e.course_id = c.id
       WHERE c.teacher_id = $1 OR e.user_id = $1
       ORDER BY c.id`,
      [user.id]
    );
    return rows;
  },

  async search_files(user, { query: q, course_id, kind }) {
    if (course_id) await assertCourseAccess(user, course_id);
    const params = [user.id, `%${String(q || "").trim()}%`];
    const filters = [];
    if (course_id) {
      params.push(course_id);
      filters.push(`f.course_id = $${params.length}`);
    }
    if (kind) {
      params.push(kind);
      filters.push(`f.kind = $${params.length}`);
    }
    const { rows } = await query(
      `SELECT f.id, f.original_name, f.description, f.mime_type, f.kind, f.created_at,
              c.name AS course_name, c.id AS course_id
       FROM files f
       JOIN courses c ON c.id = f.course_id
       LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = $1
       WHERE (c.teacher_id = $1 OR e.user_id IS NOT NULL)
         AND (f.original_name ILIKE $2 OR f.description ILIKE $2)
         ${filters.length ? `AND ${filters.join(" AND ")}` : ""}
       ORDER BY f.created_at DESC
       LIMIT 25`,
      params
    );
    return rows;
  },

  async search_content(user, { query: q, course_id }) {
    if (!q || !q.trim()) return [];
    if (course_id) await assertCourseAccess(user, course_id);
    const params = [user.id, q];
    let courseFilter = "";
    if (course_id) {
      params.push(course_id);
      courseFilter = "AND sd.course_id = $3";
    }
    const { rows } = await query(
      `SELECT sd.source_type, sd.source_id, sd.course_id, sd.title,
              ts_headline('simple', sd.body, plainto_tsquery('simple', $2),
                          'MaxFragments=1, MaxWords=30, MinWords=10, ShortWord=2') AS snippet
       FROM search_documents sd
       JOIN courses c ON c.id = sd.course_id
       LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = $1
       WHERE (c.teacher_id = $1 OR e.user_id IS NOT NULL)
         AND sd.tsv @@ plainto_tsquery('simple', $2)
         -- Academic integrity: a test's contents (instructions + questions) are
         -- searchable only by its teacher — never surface them to students.
         AND NOT (
           sd.source_type = 'assignment' AND c.teacher_id <> $1
           AND EXISTS (SELECT 1 FROM assignments a WHERE a.id = sd.source_id AND a.type = 'test')
         )
         ${courseFilter}
       ORDER BY ts_rank(sd.tsv, plainto_tsquery('simple', $2)) DESC
       LIMIT 8`,
      params
    );
    const linkFor = (type, id, courseId) =>
      type === "assignment"
        ? `/assignments/${id}`
        : type === "file"
          ? `/files/${id}`
          : `/courses/${courseId}?tab=announcements`;
    return rows.map((r) => ({
      type: r.source_type,
      id: r.source_id,
      title: r.title,
      // ts_headline highlights matches with <b>…</b> by default — strip the tags.
      snippet: (r.snippet || "").replace(/<\/?b>/g, "").replace(/\s+/g, " ").trim(),
      link: linkFor(r.source_type, r.source_id, r.course_id),
    }));
  },

  async list_assignments(user, { course_id, upcoming_only } = {}) {
    if (course_id) await assertCourseAccess(user, course_id);
    const params = [user.id];
    const filters = [];
    if (course_id) {
      params.push(course_id);
      filters.push(`a.course_id = $${params.length}`);
    }
    if (upcoming_only) filters.push("a.due_at IS NOT NULL AND a.due_at > now()");
    const { rows } = await query(
      `SELECT a.id, a.title, a.type, a.points, a.due_at, a.instructions,
              c.name AS course_name, c.id AS course_id,
              s.id IS NOT NULL AS submitted, s.grade,
              COALESCE(af.files, '[]'::json) AS files
       FROM assignments a
       JOIN courses c ON c.id = a.course_id
       LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = $1
       LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = $1
       LEFT JOIN (
         SELECT af.assignment_id,
                json_agg(json_build_object('id', f.id, 'name', f.original_name) ORDER BY af.id) AS files
         FROM assignment_files af JOIN files f ON f.id = af.file_id
         GROUP BY af.assignment_id
       ) af ON af.assignment_id = a.id
       WHERE (c.teacher_id = $1 OR e.user_id IS NOT NULL)
         -- Same visibility rule as the REST list: students never see a test
         -- that is unpublished or still has no questions (the teacher is
         -- still writing it).
         AND (c.teacher_id = $1 OR a.type <> 'test'
              OR (a.published AND EXISTS (SELECT 1 FROM questions q WHERE q.assignment_id = a.id)))
         ${filters.length ? "AND " + filters.join(" AND ") : ""}
       ORDER BY a.due_at NULLS LAST
       LIMIT 50`,
      params
    );
    return rows;
  },

  async get_my_learning_evidence(user, { course_id } = {}) {
    if (user.role !== "student") {
      throw new Error("Personal learning evidence is available only to students for their own work.");
    }
    if (course_id) await assertCourseAccess(user, course_id);

    const params = [user.id];
    let courseFilter = "";
    if (course_id) {
      params.push(course_id);
      courseFilter = "AND a.course_id = $2";
    }
    const { rows } = await query(
      `SELECT s.id AS submission_id, s.assignment_id, s.grade, s.feedback,
              s.graded_at, s.answers, s.marks, s.scores,
              a.course_id, a.title, a.instructions, a.type, a.points,
              c.name AS course_name
       FROM submissions s
       JOIN assignments a ON a.id = s.assignment_id
       JOIN courses c ON c.id = a.course_id
       JOIN enrollments e ON e.course_id = a.course_id AND e.user_id = s.student_id
       WHERE s.student_id = $1 AND s.graded_at IS NOT NULL
         AND (a.type <> 'test' OR a.published)
         ${courseFilter}
       ORDER BY s.graded_at DESC
       LIMIT 30`,
      params
    );

    const testIds = rows.filter((r) => r.type === "test").map((r) => r.assignment_id);
    let questionsByAssignment = new Map();
    if (testIds.length) {
      const questionResult = await query(
        `SELECT id, assignment_id, prompt, type, options, correct_index, position
         FROM questions
         WHERE assignment_id = ANY($1::int[])
         ORDER BY assignment_id, position, id`,
        [testIds]
      );
      questionsByAssignment = questionResult.rows.reduce((map, question) => {
        const current = map.get(question.assignment_id) || [];
        current.push(question);
        map.set(question.assignment_id, current);
        return map;
      }, new Map());
    }

    const valueFor = (record, questionId) =>
      record && typeof record === "object"
        ? record[questionId] ?? record[String(questionId)]
        : undefined;
    const cleanText = (value, max) =>
      typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

    const assessments = rows.map((row) => {
      const grade = row.grade == null ? null : Number(row.grade);
      const points = Number(row.points);
      const assessment = {
        submission_id: row.submission_id,
        assignment_id: row.assignment_id,
        course_id: row.course_id,
        course_name: row.course_name,
        title: row.title,
        type: row.type,
        instructions: cleanText(row.instructions, 2_000),
        grade,
        points,
        percentage:
          grade != null && Number.isFinite(points) && points > 0
            ? Math.round((grade / points) * 1_000) / 10
            : null,
        feedback: cleanText(row.feedback, 2_000) || null,
        graded_at: row.graded_at,
      };
      if (row.type !== "test") return assessment;

      assessment.questions = (questionsByAssignment.get(row.assignment_id) || []).map((question) => {
        const answer = valueFor(row.answers, question.id);
        const recordedMark = valueFor(row.marks, question.id);
        const correct =
          typeof recordedMark === "boolean"
            ? recordedMark
            : question.type === "choice" && Number.isInteger(answer)
              ? answer === question.correct_index
              : null;
        const rawScore = valueFor(row.scores, question.id);
        const selectedAnswer =
          question.type === "choice"
            ? Array.isArray(question.options) && Number.isInteger(answer)
              ? question.options[answer] ?? null
              : null
            : cleanText(answer, 2_000) || null;
        return {
          question_id: question.id,
          prompt: cleanText(question.prompt, 2_000),
          response: selectedAnswer,
          correct,
          score: rawScore != null && Number.isFinite(Number(rawScore)) ? Number(rawScore) : null,
        };
      });
      return assessment;
    });

    return {
      has_graded_work: assessments.length > 0,
      graded_assessment_count: assessments.length,
      scope: course_id ? { course_id } : { all_courses: true },
      assessments,
      ...(assessments.length === 0
        ? {
            guidance:
              "No graded assignments or tests are available yet. Build a provisional starter plan from the student's current course context and evidence-based learning strategies; do not claim identified strengths or weaknesses.",
          }
        : {}),
    };
  },

  async list_announcements(user, { course_id }) {
    await assertCourseAccess(user, course_id);
    const { rows } = await query(
      `SELECT a.id, a.title, a.body, a.created_at, u.name AS author_name
       FROM announcements a JOIN users u ON u.id = a.author_id
       WHERE a.course_id = $1 ORDER BY a.created_at DESC LIMIT 20`,
      [course_id]
    );
    return rows;
  },

  async list_course_people(user, { course_id }) {
    await assertCourseAccess(user, course_id);
    const [courseResult, studentsResult] = await Promise.all([
      query(
        `SELECT c.id, c.name, u.id AS teacher_id, u.name AS teacher_name, u.email AS teacher_email
         FROM courses c JOIN users u ON u.id = c.teacher_id
         WHERE c.id = $1`,
        [course_id]
      ),
      query(
        `SELECT u.id, u.name, u.email
         FROM enrollments e JOIN users u ON u.id = e.user_id
         WHERE e.course_id = $1
         ORDER BY u.name`,
        [course_id]
      ),
    ]);
    const course = courseResult.rows[0];
    return {
      course: { id: course.id, name: course.name },
      teacher: {
        id: course.teacher_id,
        name: course.teacher_name,
        email: course.teacher_email,
      },
      students: studentsResult.rows,
    };
  },

  // Client-confirmed: creating an assignment makes it (or, for a test, will
  // eventually make it) student-visible, so the write goes through
  // POST /courses/:id/assignments only after the teacher accepts the in-app
  // dialog — that route also notifies the class and forces tests to start
  // unpublished. Nothing is written here.
  async create_assignment(user, { course_id, title, instructions, type, points, due_at }) {
    if (!(await isCourseTeacher(user.id, course_id))) {
      throw new Error("Only the teacher of this course can create assignments.");
    }
    if (!title?.trim()) throw new Error("A title is required.");
    const assignmentType = ["homework", "test", "activity"].includes(type) ? type : "homework";
    const { rows } = await query("SELECT name FROM courses WHERE id = $1", [course_id]);
    return {
      pending_confirmation: true,
      kind: "create_assignment",
      id: course_id,
      name: title.trim(),
      vars: { type: assignmentType, course: rows[0].name },
      body: {
        title: title.trim(),
        instructions: instructions?.trim() || "",
        type: assignmentType,
        points: Number.isFinite(Number(points)) ? Number(points) : 100,
        due_at: due_at || null,
      },
      note: "Awaiting the teacher's confirmation in the app — nothing is created yet.",
    };
  },

  // Client-confirmed: an announcement reaches every student the moment it
  // exists, so the write goes through POST /courses/:id/announcements (which
  // also notifies the class) only after the teacher accepts the dialog.
  async post_announcement(user, { course_id, title, body }) {
    if (!(await isCourseTeacher(user.id, course_id))) {
      throw new Error("Only the teacher of this course can post announcements.");
    }
    if (!title?.trim()) throw new Error("A title is required.");
    const { rows } = await query("SELECT name FROM courses WHERE id = $1", [course_id]);
    return {
      pending_confirmation: true,
      kind: "announce",
      id: course_id,
      name: title.trim(),
      vars: { course: rows[0].name },
      body: { title: title.trim(), body: body?.trim() || "" },
      note: "Awaiting the teacher's confirmation in the app — nothing is posted yet.",
    };
  },

  // Resolves a navigation target to a UI path, enforcing the same access checks
  // as every other tool — the assistant can never open a page the user couldn't
  // reach themselves. The client reads this from the turn's `actions` and routes.
  async navigate(user, { target, id, section }) {
    const courseSections = new Set(["assignments", "files", "content", "announcements", "people"]);
    if (section !== undefined && (target !== "course" || !courseSections.has(section))) {
      throw new Error(`Section '${section}' is only valid for course navigation, not target '${target}'.`);
    }
    if (target === "home") return { navigated: true, target, id: null, section: null };

    const resourceId = Number(id);
    if (!Number.isInteger(resourceId)) {
      throw new Error(`A numeric id is required to open a ${target}.`);
    }

    if (target === "course") {
      await assertCourseAccess(user, resourceId);
    } else if (target === "assignment") {
      const { rows } = await query("SELECT course_id FROM assignments WHERE id = $1", [resourceId]);
      if (!rows.length) throw new Error(`Assignment ${resourceId} not found.`);
      await assertCourseAccess(user, rows[0].course_id);
    } else if (target === "file") {
      const { rows } = await query("SELECT course_id FROM files WHERE id = $1", [resourceId]);
      if (!rows.length) throw new Error(`File ${resourceId} not found.`);
      await assertCourseAccess(user, rows[0].course_id);
    } else if (target === "meeting") {
      const { rows } = await query("SELECT course_id FROM meetings WHERE id = $1", [resourceId]);
      if (!rows.length) throw new Error(`Meeting ${resourceId} not found.`);
      await assertCourseAccess(user, rows[0].course_id);
    } else {
      throw new Error(`Unknown navigation target: ${target}`);
    }

    return { navigated: true, target, id: resourceId, section: section || null };
  },

  async list_meetings(user, { course_id, upcoming_only } = {}) {
    if (course_id) await assertCourseAccess(user, course_id);
    const params = [user.id];
    const filters = [];
    if (course_id) {
      params.push(course_id);
      filters.push(`m.course_id = $${params.length}`);
    }
    if (upcoming_only) filters.push("m.scheduled_at IS NOT NULL AND m.scheduled_at > now()");
    const { rows } = await query(
      `SELECT m.id, m.title, m.join_url, m.scheduled_at, m.created_at,
              c.name AS course_name, c.id AS course_id
       FROM meetings m
       JOIN courses c ON c.id = m.course_id
       LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = $1
       WHERE (c.teacher_id = $1 OR e.user_id IS NOT NULL)
         ${filters.length ? "AND " + filters.join(" AND ") : ""}
       ORDER BY m.scheduled_at DESC NULLS LAST, m.created_at DESC
       LIMIT 25`,
      params
    );
    return rows;
  },

  async create_meeting(user, { course_id, title, join_url, scheduled_at }) {
    if (!(await isCourseTeacher(user.id, course_id))) {
      throw new Error("Only the teacher of this course can schedule meetings.");
    }
    let url;
    try {
      url = new URL(String(join_url).trim());
      if (!/^https?:$/.test(url.protocol)) throw new Error();
    } catch {
      throw new Error("join_url must be a valid http(s) meeting link.");
    }
    const { rows } = await query(
      `INSERT INTO meetings (course_id, host_id, title, join_url, scheduled_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, title, join_url, scheduled_at`,
      [course_id, user.id, title, url.toString(), scheduled_at || null]
    );
    const meeting = rows[0];
    await query(
      `INSERT INTO announcements (course_id, author_id, title, body, meeting_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [course_id, user.id, `📹 ${meeting.title}`, `Online meeting. Join: ${meeting.join_url}`, meeting.id]
    );
    return { created: true, meeting };
  },

  async attach_file_to_assignment(user, { assignment_id, file_id }) {
    const { rows } = await query("SELECT course_id FROM assignments WHERE id = $1", [assignment_id]);
    if (!rows.length) throw new Error(`Assignment ${assignment_id} not found.`);
    const courseId = rows[0].course_id;
    if (!(await isCourseTeacher(user.id, courseId))) {
      throw new Error("Only the teacher of this course can attach files to assignments.");
    }
    const fileOk = await query("SELECT 1 FROM files WHERE id = $1 AND course_id = $2", [file_id, courseId]);
    if (!fileOk.rows.length) throw new Error(`File ${file_id} is not a file of this course.`);
    await query(
      `INSERT INTO assignment_files (assignment_id, file_id) VALUES ($1, $2)
       ON CONFLICT (assignment_id, file_id) DO NOTHING`,
      [assignment_id, file_id]
    );
    return { attached: true, assignment_id, file_id };
  },

  async submit_assignment(user, { assignment_id, content, file_id, link_url }) {
    const { rows } = await query("SELECT course_id, type FROM assignments WHERE id = $1", [assignment_id]);
    if (!rows.length) throw new Error(`Assignment ${assignment_id} not found.`);
    const { course_id: courseId, type } = rows[0];
    await assertCourseAccess(user, courseId);
    if (await isCourseTeacher(user.id, courseId)) {
      throw new Error("Teachers cannot submit to their own assignments.");
    }
    // A test is taken question by question in the app — never submitted through
    // the assistant (which would create a blank, answer-less submission).
    if (type === "test") {
      throw new Error(
        "This is a test — it must be taken in the app, not submitted through the assistant. Open it with the navigate tool so the student can take it themselves."
      );
    }
    if (!content?.trim() && !file_id && !link_url?.trim()) {
      throw new Error("Provide content, a file_id, or a link_url to submit.");
    }
    let normalizedLink = null;
    if (link_url?.trim()) {
      try {
        const u = new URL(link_url.trim());
        if (!/^https?:$/.test(u.protocol)) throw new Error();
        normalizedLink = u.toString();
      } catch {
        throw new Error("link_url must be a valid http(s) link.");
      }
    }
    if (file_id) {
      const fileOk = await query("SELECT 1 FROM files WHERE id = $1 AND course_id = $2", [file_id, courseId]);
      if (!fileOk.rows.length) throw new Error(`File ${file_id} is not a file of this course.`);
    }
    const result = await query(
      `INSERT INTO submissions (assignment_id, student_id, content, file_id, link_url)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (assignment_id, student_id)
       DO UPDATE SET content = EXCLUDED.content,
                     file_id = EXCLUDED.file_id,
                     link_url = EXCLUDED.link_url,
                     submitted_at = now()
       WHERE submissions.graded_at IS NULL
       RETURNING id, submitted_at`,
      [assignment_id, user.id, content?.trim() || "", file_id || null, normalizedLink]
    );
    if (result.rows.length === 0) {
      throw new Error("This submission was already graded and can no longer be changed.");
    }
    return { submitted: true, assignment_id };
  },

  // Client-executed: the server only validates access and echoes the file id/name;
  // Assistant.jsx triggers the authenticated download from the turn's `actions`.
  async download_file(user, { file_id }) {
    const { rows } = await query("SELECT id, course_id, original_name FROM files WHERE id = $1", [file_id]);
    const file = rows[0];
    if (!file || !(await canAccessCourse(user.id, file.course_id))) {
      throw new Error(`File ${file_id} not found.`);
    }
    return { download: true, file_id: file.id, name: file.original_name };
  },

  // Client-confirmed: the server only verifies ownership. The actual delete waits
  // for the teacher to confirm (by typing the course name) in the in-app dialog,
  // which then calls DELETE /api/courses/:id. Nothing is deleted here.
  async delete_course(user, { course_id }) {
    const { rows } = await query("SELECT id, name, teacher_id FROM courses WHERE id = $1", [course_id]);
    const course = rows[0];
    if (!course || course.teacher_id !== user.id) {
      throw new Error(`Course ${course_id} not found, or you are not its teacher.`);
    }
    return {
      pending_confirmation: true,
      kind: "course",
      id: course.id,
      name: course.name,
      note: "Awaiting the teacher's confirmation in the app — the course is NOT deleted yet.",
    };
  },

  async create_course(user, { name, description }) {
    if (user.role !== "teacher") {
      throw new Error("Only teachers can create courses.");
    }
    if (!name?.trim()) throw new Error("A course name is required.");
    const code = crypto.randomBytes(4).toString("hex").toUpperCase();
    const { rows } = await query(
      `INSERT INTO courses (name, description, code, teacher_id, organization_id)
       SELECT $1, $2, $3, $4, organization_id FROM users WHERE id = $4
       RETURNING id, name, description, code`,
      [name.trim(), description?.trim() || "", code, user.id]
    );
    return { created: true, course: rows[0] };
  },

  async join_course(user, { code }) {
    const joinCode = String(code || "").trim().toUpperCase();
    if (!joinCode) throw new Error("A join code is required.");
    // Scoped to the user's own organization — a code from another tenant won't
    // resolve, so the assistant can't cross-enroll a user into another org.
    const { rows } = await query(
      "SELECT id, name, teacher_id FROM courses WHERE code = $1 AND organization_id = (SELECT organization_id FROM users WHERE id = $2)",
      [joinCode, user.id]
    );
    const course = rows[0];
    if (!course) throw new Error("No course has that join code.");
    if (course.teacher_id === user.id) {
      throw new Error("You teach this course — you can't join your own course as a student.");
    }
    await query(
      "INSERT INTO enrollments (course_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [course.id, user.id]
    );
    return { joined: true, course: { id: course.id, name: course.name } };
  },

  async update_course(user, { course_id, name, description }) {
    const { rows } = await query(
      "SELECT id, name, description, teacher_id FROM courses WHERE id = $1",
      [course_id]
    );
    const course = rows[0];
    if (!course || course.teacher_id !== user.id) {
      throw new Error(`Course ${course_id} not found, or you are not its teacher.`);
    }
    const newName = name?.trim() || course.name;
    const newDesc = description === undefined ? course.description : description?.trim() || "";
    const updated = await query(
      "UPDATE courses SET name = $1, description = $2 WHERE id = $3 RETURNING id, name, description",
      [newName, newDesc, course_id]
    );
    return { updated: true, course: updated.rows[0] };
  },

  async update_assignment(user, { assignment_id, title, instructions, points, due_at }) {
    const a = await loadTeacherAssignment(user, assignment_id);
    const newTitle = title?.trim() || a.title;
    const newInstr = instructions === undefined ? a.instructions : instructions?.trim() || "";
    const newPoints = Number.isFinite(Number(points)) ? Number(points) : a.points;
    // Omitted due_at keeps the current date; an empty string clears it.
    const newDue = due_at === undefined ? a.due_at : due_at?.trim() ? due_at : null;
    const { rows } = await query(
      `UPDATE assignments SET title = $1, instructions = $2, points = $3, due_at = $4
       WHERE id = $5 RETURNING id, title, type, points, due_at, published`,
      [newTitle, newInstr, newPoints, newDue, assignment_id]
    );
    await reindexAssignment(assignment_id);
    return { updated: true, assignment: rows[0] };
  },

  async delete_assignment(user, { assignment_id }) {
    const a = await loadTeacherAssignment(user, assignment_id);
    return {
      pending_confirmation: true,
      kind: "assignment",
      id: a.id,
      name: a.title,
      note: "Awaiting the teacher's confirmation in the app — nothing is deleted yet.",
    };
  },

  // Client-confirmed like the delete tools: validates, then opens an in-app
  // dialog. The actual publish goes through PATCH /assignments/:id/publish
  // (which also notifies the class) only when the teacher accepts.
  async set_assignment_published(user, { assignment_id, published }) {
    const a = await loadTeacherAssignment(user, assignment_id);
    const makePublished = published !== false;
    if (makePublished) {
      const q = await query("SELECT 1 FROM questions WHERE assignment_id = $1 LIMIT 1", [assignment_id]);
      if (!q.rows.length) throw new Error("Add at least one question before publishing this test.");
    }
    return {
      pending_confirmation: true,
      kind: makePublished ? "publish" : "unpublish",
      id: a.id,
      name: a.title,
      body: { published: makePublished },
      note: "Awaiting the teacher's confirmation in the app — the test's visibility has NOT changed yet.",
    };
  },

  // Client-confirmed: destructive (discards every submission), so the dialog
  // is mandatory. The actual reopen is POST /assignments/:id/reopen.
  async reopen_assignment(user, { assignment_id }) {
    const a = await loadTeacherAssignment(user, assignment_id);
    return {
      pending_confirmation: true,
      kind: "reopen",
      id: a.id,
      name: a.title,
      note: "Awaiting the teacher's confirmation in the app — nothing is discarded yet.",
    };
  },

  async add_question(user, { assignment_id, prompt, type, options, correct_index }) {
    await loadTeacherAssignment(user, assignment_id);
    const text = String(prompt || "").trim();
    if (!text) throw new Error("A question prompt is required.");
    const qType = type === "text" ? "text" : "choice";
    let opts = [];
    let correct = 0;
    if (qType === "choice") {
      opts = (Array.isArray(options) ? options : []).map((o) => String(o || "").trim()).filter(Boolean);
      correct = Number(correct_index);
      if (opts.length < 2) throw new Error("A choice question needs at least two options.");
      if (!Number.isInteger(correct) || correct < 0 || correct >= opts.length) {
        throw new Error("correct_index must point to one of the options.");
      }
    }
    const { rows: posRows } = await query(
      "SELECT COALESCE(MAX(position) + 1, 0) AS pos FROM questions WHERE assignment_id = $1",
      [assignment_id]
    );
    const { rows } = await query(
      `INSERT INTO questions (assignment_id, prompt, type, options, correct_index, position)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6) RETURNING id, prompt, type, position`,
      [assignment_id, text, qType, JSON.stringify(opts), correct, posRows[0].pos]
    );
    await reindexAssignment(assignment_id);
    return { added: true, question: rows[0] };
  },

  async remove_question(user, { assignment_id, question_id }) {
    await loadTeacherAssignment(user, assignment_id);
    await query("DELETE FROM questions WHERE id = $1 AND assignment_id = $2", [question_id, assignment_id]);
    await reindexAssignment(assignment_id);
    return { removed: true, question_id };
  },

  async detach_file_from_assignment(user, { assignment_id, file_id }) {
    await loadTeacherAssignment(user, assignment_id);
    await query("DELETE FROM assignment_files WHERE assignment_id = $1 AND file_id = $2", [
      assignment_id,
      file_id,
    ]);
    return { detached: true, assignment_id, file_id };
  },

  async add_file_link(user, { course_id, url, title, description }) {
    if (!(await isCourseTeacher(user.id, course_id))) {
      throw new Error("Only the teacher of this course can add links.");
    }
    let parsed;
    try {
      parsed = new URL(String(url || "").trim());
      if (!/^https?:$/.test(parsed.protocol)) throw new Error();
    } catch {
      throw new Error("Provide a valid http(s) link.");
    }
    const linkTitle = String(title || "").trim() || parsed.hostname;
    const { rows } = await query(
      `INSERT INTO files (course_id, uploader_id, original_name, stored_name, mime_type, size_bytes, description, link_url)
       VALUES ($1, $2, $3, '', 'text/uri-list', 0, $4, $5)
       RETURNING id, original_name, link_url`,
      [course_id, user.id, linkTitle, description?.trim() || "", parsed.toString()]
    );
    await reindexFile(rows[0].id);
    await notifyUsers(await courseStudentIds(course_id), {
      courseId: course_id,
      type: "file",
      title: `New file: ${rows[0].original_name}`,
      link: `/courses/${course_id}?tab=files`,
    });
    return { added: true, file: rows[0] };
  },

  async delete_file(user, { file_id }) {
    const { rows } = await query(
      "SELECT id, course_id, original_name, uploader_id FROM files WHERE id = $1",
      [file_id]
    );
    const file = rows[0];
    if (!file || !(await canAccessCourse(user.id, file.course_id))) {
      throw new Error(`File ${file_id} not found.`);
    }
    const allowed = file.uploader_id === user.id || (await isCourseTeacher(user.id, file.course_id));
    if (!allowed) {
      throw new Error("You can only delete a file you uploaded, or one in a course you teach.");
    }
    return {
      pending_confirmation: true,
      kind: "file",
      id: file.id,
      name: file.original_name,
      note: "Awaiting the user's confirmation in the app — the file is NOT deleted yet.",
    };
  },

  async list_submissions(user, { assignment_id }) {
    const a = await loadTeacherAssignment(user, assignment_id);
    const { rows } = await query(
      `SELECT s.id AS submission_id, s.student_id, u.name AS student_name,
              s.submitted_at, s.grade, s.graded_at IS NOT NULL AS graded,
              s.content, s.link_url, f.original_name AS file_name
       FROM submissions s JOIN users u ON u.id = s.student_id
       LEFT JOIN files f ON f.id = s.file_id
       WHERE s.assignment_id = $1 ORDER BY s.submitted_at DESC`,
      [assignment_id]
    );
    return { assignment: { id: a.id, title: a.title, points: a.points }, submissions: rows };
  },

  // Client-confirmed: a grade changes a student's record, so it is enforced
  // behind an in-app dialog (not just a prompt instruction — a prompt-injected
  // or misbehaving model can never grade silently). The actual write goes
  // through PATCH /submissions/:id/grade when the teacher accepts.
  async grade_submission(user, { submission_id, grade, feedback }) {
    const { rows } = await query(
      `SELECT s.id, a.course_id, a.points, a.title, u.name AS student_name
       FROM submissions s
       JOIN assignments a ON a.id = s.assignment_id
       JOIN users u ON u.id = s.student_id
       WHERE s.id = $1`,
      [submission_id]
    );
    const submission = rows[0];
    if (!submission || !(await isCourseTeacher(user.id, submission.course_id))) {
      throw new Error(`Submission ${submission_id} not found, or you are not the teacher of its course.`);
    }
    const score = Math.round(Number(grade) * 10) / 10;
    if (!Number.isFinite(score) || score < 0 || score > submission.points) {
      throw new Error(`Grade must be a number between 0 and ${submission.points}.`);
    }
    return {
      pending_confirmation: true,
      kind: "grade",
      id: submission.id,
      name: submission.student_name,
      vars: { grade: score, points: submission.points, assignment: submission.title },
      body: { grade: score, feedback: feedback?.trim() || undefined },
      note: "Awaiting the teacher's confirmation in the app — the grade is NOT saved yet.",
    };
  },

  async list_notifications(user, { unread_only } = {}) {
    const { rows } = await query(
      `SELECT id, type, title, link, read_at, created_at
       FROM notifications WHERE user_id = $1 ${unread_only ? "AND read_at IS NULL" : ""}
       ORDER BY created_at DESC LIMIT 30`,
      [user.id]
    );
    return { notifications: rows, unread: rows.filter((n) => n.read_at == null).length };
  },

  async mark_notifications_read(user) {
    await query(
      "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL",
      [user.id]
    );
    return { marked_read: true };
  },

  async update_settings(user, { language }) {
    if (!["en", "es"].includes(language)) {
      throw new Error("Supported languages are 'en' and 'es'.");
    }
    await query("UPDATE users SET settings = settings || $2::jsonb WHERE id = $1", [
      user.id,
      JSON.stringify({ language }),
    ]);
    return { updated: true, language };
  },
};

// Direct-write tools whose successful execution lands in the org audit trail
// (confirmation-gated tools are audited by the REST route that finally runs).
const AUDITED_WRITES = new Set([
  "create_course",
  "update_course",
  "join_course",
  "create_meeting",
  "update_assignment",
  "add_question",
  "remove_question",
  "attach_file_to_assignment",
  "detach_file_from_assignment",
  "add_file_link",
  "submit_assignment",
]);

export async function executeTool(user, name, input) {
  const handler = handlers[name];
  if (!handler) throw new Error(`Unknown tool: ${name}`);
  const result = await handler(user, input || {});
  if (AUDITED_WRITES.has(name) && !result?.pending_confirmation) {
    // Keep the recorded input compact — instructions/bodies can be long.
    const brief = {};
    for (const [k, v] of Object.entries(input || {})) {
      brief[k] = typeof v === "string" && v.length > 200 ? `${v.slice(0, 200)}…` : v;
    }
    audit(null, `ai.${name}`, { user, details: brief });
  }
  return result;
}
