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
      "Open a page in the Desk interface for the user — true zero-click navigation, the page opens immediately on their screen. Call this whenever the user asks to open, go to, take me to, show, view, or join a course, assignment, file, or meeting, instead of describing where to click or handing them a link. Resolve names to ids first if needed (e.g. list_my_courses, list_assignments, list_meetings). To join a meeting, navigate to its meeting page.",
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
    } else if (target === "meeting") {
      const { rows } = await query("SELECT course_id FROM meetings WHERE id = $1", [resourceId]);
      if (!rows.length) throw new Error(`Meeting ${resourceId} not found.`);
      await assertCourseAccess(user, rows[0].course_id);
    } else {
      throw new Error(`Unknown navigation target: ${target}`);
    }

    return { navigated: true, target, id: resourceId };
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
    const { rows } = await query("SELECT course_id FROM assignments WHERE id = $1", [assignment_id]);
    if (!rows.length) throw new Error(`Assignment ${assignment_id} not found.`);
    const courseId = rows[0].course_id;
    await assertCourseAccess(user, courseId);
    if (await isCourseTeacher(user.id, courseId)) {
      throw new Error("Teachers cannot submit to their own assignments.");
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
      course_id: course.id,
      name: course.name,
      note: "Awaiting the teacher's confirmation in the app — the course is NOT deleted yet.",
    };
  },
};

export async function executeTool(user, name, input) {
  const handler = handlers[name];
  if (!handler) throw new Error(`Unknown tool: ${name}`);
  return handler(user, input || {});
}
