import { query } from "../db.js";
import { canAccessCourse, isCourseTeacher } from "../middleware/courseAccess.js";

// Every tool runs with the requesting user's identity — the assistant can never
// see or do more than the signed-in user could through the regular UI.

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
      "Search course files by name or description. Call this when the user is looking for a file, document, slides, or other course material. Returns matching files with ids; the user can download a file at /files/<id>.",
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
    name: "create_assignment",
    description:
      "Create an assignment in a course. Teachers only. Confirm the details with the teacher before calling this — it is immediately visible to students.",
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
      "Post an announcement to a course. Teachers only. Confirm the wording with the teacher before calling this — it is immediately visible to students.",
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
      "Open a page in the Desk interface for the user — true zero-click navigation, the page opens immediately on their screen. Call this whenever the user asks to open, go to, take me to, show, or view a course, assignment, or file, instead of describing where to click or handing them a link. Resolve names to ids first if needed (e.g. list_my_courses, list_assignments).",
    input_schema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          enum: ["course", "assignment", "file", "home"],
          description: "Which kind of page to open.",
        },
        id: {
          type: "integer",
          description: "Id of the course, assignment, or file to open. Omit only when target is 'home'.",
        },
      },
      required: ["target"],
      additionalProperties: false,
    },
  },
];

async function assertCourseAccess(user, courseId) {
  if (!(await canAccessCourse(user.id, courseId))) {
    throw new Error(`No access to course ${courseId} (or it does not exist).`);
  }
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

  async search_files(user, { query: q, course_id }) {
    if (course_id) await assertCourseAccess(user, course_id);
    const params = [user.id, `%${q}%`];
    let courseFilter = "";
    if (course_id) {
      params.push(course_id);
      courseFilter = "AND f.course_id = $3";
    }
    const { rows } = await query(
      `SELECT f.id, f.original_name, f.description, f.mime_type, f.created_at,
              c.name AS course_name, c.id AS course_id
       FROM files f
       JOIN courses c ON c.id = f.course_id
       LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = $1
       WHERE (c.teacher_id = $1 OR e.user_id IS NOT NULL)
         AND (f.original_name ILIKE $2 OR f.description ILIKE $2)
         ${courseFilter}
       ORDER BY f.created_at DESC
       LIMIT 25`,
      params
    );
    return rows;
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
              s.id IS NOT NULL AS submitted, s.grade
       FROM assignments a
       JOIN courses c ON c.id = a.course_id
       LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = $1
       LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = $1
       WHERE (c.teacher_id = $1 OR e.user_id IS NOT NULL)
         ${filters.length ? "AND " + filters.join(" AND ") : ""}
       ORDER BY a.due_at NULLS LAST
       LIMIT 50`,
      params
    );
    return rows;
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

  async create_assignment(user, { course_id, title, instructions, type, points, due_at }) {
    if (!(await isCourseTeacher(user.id, course_id))) {
      throw new Error("Only the teacher of this course can create assignments.");
    }
    const { rows } = await query(
      `INSERT INTO assignments (course_id, title, instructions, type, points, due_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, title, type, points, due_at`,
      [course_id, title, instructions || "", type || "homework", points || 100, due_at || null]
    );
    return { created: true, assignment: rows[0] };
  },

  async post_announcement(user, { course_id, title, body }) {
    if (!(await isCourseTeacher(user.id, course_id))) {
      throw new Error("Only the teacher of this course can post announcements.");
    }
    const { rows } = await query(
      `INSERT INTO announcements (course_id, author_id, title, body)
       VALUES ($1, $2, $3, $4) RETURNING id, title, created_at`,
      [course_id, user.id, title, body]
    );
    return { posted: true, announcement: rows[0] };
  },

  // Resolves a navigation target to a UI path, enforcing the same access checks
  // as every other tool — the assistant can never open a page the user couldn't
  // reach themselves. The client reads this from the turn's `actions` and routes.
  async navigate(user, { target, id }) {
    if (target === "home") return { navigated: true, target, id: null };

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
    } else {
      throw new Error(`Unknown navigation target: ${target}`);
    }

    return { navigated: true, target, id: resourceId };
  },
};

export async function executeTool(user, name, input) {
  const handler = handlers[name];
  if (!handler) throw new Error(`Unknown tool: ${name}`);
  return handler(user, input || {});
}
