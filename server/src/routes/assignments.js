import { Router } from "express";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import {
  requireCourseAccess,
  canAccessCourse,
  isCourseTeacher,
} from "../middleware/courseAccess.js";
import { notifyUsers, courseStudentIds } from "./notifications.js";
import { reindexAssignment, removeDocument } from "../search.js";
import { audit } from "../audit.js";

const router = Router();
router.use(requireAuth);

// A non-numeric id can't exist — 404 it before it reaches a query as NaN.
router.param("id", (req, res, next, value) =>
  Number.isInteger(Number(value)) ? next() : res.status(404).json({ error: "Assignment not found" })
);

const ASSIGNMENT_TYPES = ["homework", "test", "activity"];

// Links existing course files to an assignment. Silently skips ids that aren't
// files of this course, so a bad id can never attach across courses.
async function attachFilesToAssignment(assignmentId, courseId, fileIds) {
  for (const raw of fileIds) {
    const fileId = Number(raw);
    if (!Number.isInteger(fileId)) continue;
    const { rows } = await query(
      "SELECT 1 FROM files WHERE id = $1 AND course_id = $2",
      [fileId, courseId]
    );
    if (!rows.length) continue;
    await query(
      `INSERT INTO assignment_files (assignment_id, file_id) VALUES ($1, $2)
       ON CONFLICT (assignment_id, file_id) DO NOTHING`,
      [assignmentId, fileId]
    );
  }
}

async function assignmentFiles(assignmentId) {
  const { rows } = await query(
    `SELECT f.id, f.original_name, f.mime_type, f.size_bytes
     FROM assignment_files af JOIN files f ON f.id = af.file_id
     WHERE af.assignment_id = $1 ORDER BY af.id`,
    [assignmentId]
  );
  return rows;
}

// Test questions. `includeCorrect` is false for students taking the test — the
// correct answer is only revealed once their submission has been graded.
async function assignmentQuestions(assignmentId, includeCorrect) {
  const { rows } = await query(
    `SELECT id, prompt, type, options, correct_index, position
     FROM questions WHERE assignment_id = $1 ORDER BY position, id`,
    [assignmentId]
  );
  return rows.map((q) =>
    includeCorrect
      ? q
      : { id: q.id, prompt: q.prompt, type: q.type, options: q.options, position: q.position }
  );
}

// --- nested under /api/courses/:courseId/assignments ---
export const courseAssignments = Router({ mergeParams: true });
courseAssignments.use(requireAuth, requireCourseAccess);

courseAssignments.get("/", async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT a.*,
              s.id IS NOT NULL AS submitted,
              s.grade,
              COALESCE(af.files, '[]'::json) AS files,
              (SELECT COUNT(*)::int FROM questions q WHERE q.assignment_id = a.id) AS question_count
       FROM assignments a
       LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = $1
       LEFT JOIN (
         SELECT af.assignment_id,
                json_agg(json_build_object(
                  'id', f.id, 'original_name', f.original_name,
                  'mime_type', f.mime_type, 'size_bytes', f.size_bytes
                ) ORDER BY af.id) AS files
         FROM assignment_files af JOIN files f ON f.id = af.file_id
         GROUP BY af.assignment_id
       ) af ON af.assignment_id = a.id
       WHERE a.course_id = $2
       ORDER BY a.due_at NULLS LAST, a.created_at DESC`,
      [req.user.id, req.courseId]
    );
    // An unpublished or question-less test isn't ready, so students don't see it.
    const teacher = await isCourseTeacher(req.user.id, req.courseId);
    const assignments = teacher
      ? rows
      : rows.filter((a) => a.type !== "test" || (a.published && a.question_count > 0));
    res.json({ assignments });
  } catch (err) {
    next(err);
  }
});

courseAssignments.post("/", async (req, res, next) => {
  try {
    if (!(await isCourseTeacher(req.user.id, req.courseId))) {
      return res.status(403).json({ error: "Only the course teacher can create assignments" });
    }
    const { title, instructions, type, points, due_at, file_ids } = req.body || {};
    if (!title?.trim()) return res.status(400).json({ error: "title is required" });
    if (type && !ASSIGNMENT_TYPES.includes(type)) {
      return res.status(400).json({ error: `type must be one of ${ASSIGNMENT_TYPES.join(", ")}` });
    }
    // Tests start unpublished (the teacher publishes after adding questions);
    // everything else is published right away.
    const assignmentType = type || "homework";
    const { rows } = await query(
      `INSERT INTO assignments (course_id, title, instructions, type, points, due_at, published)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        req.courseId,
        title.trim(),
        instructions?.trim() || "",
        assignmentType,
        Number.isFinite(Number(points)) ? Number(points) : 100,
        due_at || null,
        assignmentType !== "test",
      ]
    );
    const assignment = rows[0];
    if (Array.isArray(file_ids) && file_ids.length) {
      await attachFilesToAssignment(assignment.id, req.courseId, file_ids);
    }
    await reindexAssignment(assignment.id);
    // Tests notify on publish (they start hidden); everything else notifies now.
    if (assignmentType !== "test") {
      await notifyUsers(await courseStudentIds(req.courseId), {
        courseId: req.courseId,
        type: "assignment",
        title: `New assignment: ${assignment.title}`,
        link: `/assignments/${assignment.id}`,
      });
    }
    audit(req, "assignment.create", {
      entityType: "assignment",
      entityId: assignment.id,
      details: { title: assignment.title, type: assignmentType, course_id: req.courseId },
    });
    res.status(201).json({ assignment: { ...assignment, files: await assignmentFiles(assignment.id) } });
  } catch (err) {
    next(err);
  }
});

// --- /api/assignments/:id ---
router.get("/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await canAccessCourse(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    const teacher = await isCourseTeacher(req.user.id, assignment.course_id);
    // An unpublished test doesn't exist as far as students are concerned — the
    // list already hides it, and probing by id must not reveal its questions.
    if (!teacher && assignment.type === "test" && !assignment.published) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    let submission = null;
    if (!teacher) {
      const sub = await query(
        `SELECT s.*, f.original_name AS file_name FROM submissions s
         LEFT JOIN files f ON f.id = s.file_id
         WHERE s.assignment_id = $1 AND s.student_id = $2`,
        [id, req.user.id]
      );
      submission = sub.rows[0] || null;
    }
    // Reveal the correct answers to the teacher, or to a student whose test has
    // already been graded.
    const revealAnswers = teacher || submission?.graded_at != null;
    res.json({
      assignment: {
        ...assignment,
        is_teacher: teacher,
        files: await assignmentFiles(id),
        questions: await assignmentQuestions(id, revealAnswers),
      },
      submission,
    });
  } catch (err) {
    next(err);
  }
});

// Delete an assignment (course teacher only). FK cascades remove its submissions,
// attached-file links and questions; the underlying course files are kept.
router.delete("/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    await query("DELETE FROM assignments WHERE id = $1", [id]);
    await removeDocument("assignment", id);
    audit(req, "assignment.delete", {
      entityType: "assignment",
      entityId: id,
      details: { title: assignment.title, course_id: assignment.course_id },
    });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

// Edit an assignment's details (title, instructions, points, due date). Teacher
// only; works for any assignment type. Editing a test's questions is separate.
router.patch("/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    const { title, instructions, points, due_at } = req.body || {};
    if (!title?.trim()) return res.status(400).json({ error: "title is required" });
    const updated = await query(
      `UPDATE assignments
         SET title = $1, instructions = $2, points = $3, due_at = $4
       WHERE id = $5 RETURNING *`,
      [
        title.trim(),
        instructions?.trim() || "",
        Number.isFinite(Number(points)) ? Number(points) : assignment.points,
        due_at || null,
        id,
      ]
    );
    await reindexAssignment(id);
    res.json({ assignment: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Teacher attaches an existing course file (the homework/test material) to an assignment.
router.post("/:id/files", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    const fileId = Number(req.body?.file_id);
    if (!Number.isInteger(fileId)) return res.status(400).json({ error: "file_id is required" });
    const ok = await query(
      "SELECT 1 FROM files WHERE id = $1 AND course_id = $2",
      [fileId, assignment.course_id]
    );
    if (!ok.rows.length) return res.status(400).json({ error: "File not found in this course" });
    await query(
      `INSERT INTO assignment_files (assignment_id, file_id) VALUES ($1, $2)
       ON CONFLICT (assignment_id, file_id) DO NOTHING`,
      [id, fileId]
    );
    res.status(201).json({ files: await assignmentFiles(id) });
  } catch (err) {
    next(err);
  }
});

router.delete("/:id/files/:fileId", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    await query(
      "DELETE FROM assignment_files WHERE assignment_id = $1 AND file_id = $2",
      [id, Number(req.params.fileId)]
    );
    res.json({ files: await assignmentFiles(id) });
  } catch (err) {
    next(err);
  }
});

// Teacher adds a question to a test — either multiple-choice or free-text.
router.post("/:id/questions", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    const prompt = String(req.body?.prompt || "").trim();
    if (!prompt) return res.status(400).json({ error: "prompt is required" });
    const type = req.body?.type === "text" ? "text" : "choice";

    let options = [];
    let correctIndex = 0;
    if (type === "choice") {
      options = (Array.isArray(req.body?.options) ? req.body.options : [])
        .map((o) => String(o || "").trim())
        .filter(Boolean);
      correctIndex = Number(req.body?.correct_index);
      if (options.length < 2) return res.status(400).json({ error: "at least two options are required" });
      if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
        return res.status(400).json({ error: "correct_index must point to one of the options" });
      }
    }

    const { rows: posRows } = await query(
      "SELECT COALESCE(MAX(position) + 1, 0) AS pos FROM questions WHERE assignment_id = $1",
      [id]
    );
    await query(
      `INSERT INTO questions (assignment_id, prompt, type, options, correct_index, position)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
      [id, prompt, type, JSON.stringify(options), correctIndex, posRows[0].pos]
    );
    await reindexAssignment(id);
    res.status(201).json({ questions: await assignmentQuestions(id, true) });
  } catch (err) {
    next(err);
  }
});

// Teacher edits a question in place (prompt, type, options, correct answer).
router.patch("/:id/questions/:qid", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    const prompt = String(req.body?.prompt || "").trim();
    if (!prompt) return res.status(400).json({ error: "prompt is required" });
    const type = req.body?.type === "text" ? "text" : "choice";

    let options = [];
    let correctIndex = 0;
    if (type === "choice") {
      options = (Array.isArray(req.body?.options) ? req.body.options : [])
        .map((o) => String(o || "").trim())
        .filter(Boolean);
      correctIndex = Number(req.body?.correct_index);
      if (options.length < 2) return res.status(400).json({ error: "at least two options are required" });
      if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
        return res.status(400).json({ error: "correct_index must point to one of the options" });
      }
    }

    const result = await query(
      `UPDATE questions SET prompt = $1, type = $2, options = $3::jsonb, correct_index = $4
       WHERE id = $5 AND assignment_id = $6`,
      [prompt, type, JSON.stringify(options), correctIndex, Number(req.params.qid), id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Question not found" });
    res.json({ questions: await assignmentQuestions(id, true) });
  } catch (err) {
    next(err);
  }
});

// Teacher removes a question from a test.
router.delete("/:id/questions/:qid", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    await query("DELETE FROM questions WHERE id = $1 AND assignment_id = $2", [
      Number(req.params.qid),
      id,
    ]);
    await reindexAssignment(id);
    res.json({ questions: await assignmentQuestions(id, true) });
  } catch (err) {
    next(err);
  }
});

// Teacher publishes/unpublishes a test. Publishing requires at least one question.
router.patch("/:id/publish", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    const published = req.body?.published !== false;
    if (published) {
      const q = await query("SELECT 1 FROM questions WHERE assignment_id = $1 LIMIT 1", [id]);
      if (!q.rows.length) {
        return res.status(400).json({ error: "Add at least one question before publishing" });
      }
    }
    await query("UPDATE assignments SET published = $1 WHERE id = $2", [published, id]);
    audit(req, published ? "assignment.publish" : "assignment.unpublish", {
      entityType: "assignment",
      entityId: id,
      details: { title: assignment.title, course_id: assignment.course_id },
    });
    if (published) {
      await notifyUsers(await courseStudentIds(assignment.course_id), {
        courseId: assignment.course_id,
        type: "assignment",
        title: `New test: ${assignment.title}`,
        link: `/assignments/${id}`,
      });
    }
    res.json({ published });
  } catch (err) {
    next(err);
  }
});

// Teacher reopens a published test for editing — this discards all student
// submissions/grades (editing the questions would invalidate them) and unpublishes.
router.post("/:id/reopen", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
    const assignment = rows[0];
    if (!assignment || !(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    const wiped = await query("DELETE FROM submissions WHERE assignment_id = $1", [id]);
    await query("UPDATE assignments SET published = false WHERE id = $1", [id]);
    audit(req, "assignment.reopen", {
      entityType: "assignment",
      entityId: id,
      details: { title: assignment.title, discarded_submissions: wiped.rowCount },
    });
    res.json({ reopened: true });
  } catch (err) {
    next(err);
  }
});

export default router;
