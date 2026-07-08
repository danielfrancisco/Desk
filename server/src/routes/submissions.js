import { Router } from "express";
import { query } from "../db.js";
import { requireAuth, requireTeacher } from "../middleware/auth.js";
import { canAccessCourse, isCourseTeacher } from "../middleware/courseAccess.js";
import { notifyUsers, courseTeacherId } from "./notifications.js";
import { audit } from "../audit.js";

const router = Router();
router.use(requireAuth);

// A non-numeric id can't exist — 404 it before it reaches a query as NaN.
router.param("id", (req, res, next, value) =>
  Number.isInteger(Number(value)) ? next() : res.status(404).json({ error: "Submission not found" })
);

async function getAssignment(id) {
  const { rows } = await query("SELECT * FROM assignments WHERE id = $1", [id]);
  return rows[0] || null;
}

// --- nested under /api/assignments/:assignmentId/submissions ---
export const assignmentSubmissions = Router({ mergeParams: true });
assignmentSubmissions.use(requireAuth);

// Student submits (or re-submits before grading).
assignmentSubmissions.post("/", async (req, res, next) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    const assignment = await getAssignment(assignmentId);
    if (!assignment || !(await canAccessCourse(req.user.id, assignment.course_id))) {
      return res.status(404).json({ error: "Assignment not found" });
    }
    if (await isCourseTeacher(req.user.id, assignment.course_id)) {
      return res.status(400).json({ error: "Teachers cannot submit to their own assignments" });
    }
    const { content, file_id, link_url, answers } = req.body || {};

    // A test is submitted as a set of answers (one per question); everything else
    // is text / a file / a link.
    let answersJson = null;
    if (assignment.type === "test") {
      if (!assignment.published) {
        return res.status(400).json({ error: "This test isn't available yet" });
      }
      const { rows: qs } = await query(
        "SELECT id, type FROM questions WHERE assignment_id = $1",
        [assignmentId]
      );
      if (qs.length === 0) return res.status(400).json({ error: "This test has no questions yet" });
      const given = answers && typeof answers === "object" ? answers : {};
      answersJson = {};
      for (const q of qs) {
        const a = given[q.id];
        if (q.type === "text") {
          if (typeof a !== "string" || !a.trim()) {
            return res.status(400).json({ error: "Answer every question before submitting" });
          }
          answersJson[q.id] = a.trim();
        } else {
          if (!Number.isInteger(a)) {
            return res.status(400).json({ error: "Answer every question before submitting" });
          }
          answersJson[q.id] = a;
        }
      }
    } else if (!content?.trim() && !file_id && !link_url?.trim()) {
      return res.status(400).json({ error: "Provide a file or a link" });
    }

    let normalizedLink = null;
    if (link_url?.trim()) {
      try {
        const u = new URL(link_url.trim());
        if (!/^https?:$/.test(u.protocol)) throw new Error();
        normalizedLink = u.toString();
      } catch {
        return res.status(400).json({ error: "link_url must be an http(s) link" });
      }
    }
    const { rows } = await query(
      `INSERT INTO submissions (assignment_id, student_id, content, file_id, link_url, answers)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (assignment_id, student_id)
       DO UPDATE SET content = EXCLUDED.content,
                     file_id = EXCLUDED.file_id,
                     link_url = EXCLUDED.link_url,
                     answers = EXCLUDED.answers,
                     submitted_at = now()
       WHERE submissions.graded_at IS NULL
       RETURNING *`,
      [
        assignmentId,
        req.user.id,
        content?.trim() || "",
        file_id || null,
        normalizedLink,
        answersJson ? JSON.stringify(answersJson) : null,
      ]
    );
    if (rows.length === 0) {
      return res.status(409).json({ error: "Submission already graded; it can no longer be changed" });
    }
    const teacherId = await courseTeacherId(assignment.course_id);
    if (teacherId) {
      await notifyUsers([teacherId], {
        courseId: assignment.course_id,
        type: "submission",
        title: `${req.user.name} submitted ${assignment.title}`,
        link: `/assignments/${assignmentId}`,
      });
    }
    res.status(201).json({ submission: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Teacher lists all submissions for an assignment.
assignmentSubmissions.get("/", async (req, res, next) => {
  try {
    const assignmentId = Number(req.params.assignmentId);
    const assignment = await getAssignment(assignmentId);
    if (!assignment) return res.status(404).json({ error: "Assignment not found" });
    if (!(await isCourseTeacher(req.user.id, assignment.course_id))) {
      return res.status(403).json({ error: "Only the course teacher can view all submissions" });
    }
    const { rows } = await query(
      `SELECT s.*, u.name AS student_name, u.email AS student_email,
              f.original_name AS file_name
       FROM submissions s JOIN users u ON u.id = s.student_id
       LEFT JOIN files f ON f.id = s.file_id
       WHERE s.assignment_id = $1 ORDER BY s.submitted_at DESC`,
      [assignmentId]
    );
    res.json({ submissions: rows });
  } catch (err) {
    next(err);
  }
});

// --- /api/submissions/:id/grade ---
router.patch("/:id/grade", requireTeacher, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query(
      `SELECT s.*, a.course_id, a.points FROM submissions s
       JOIN assignments a ON a.id = s.assignment_id WHERE s.id = $1`,
      [id]
    );
    const submission = rows[0];
    if (!submission || !(await isCourseTeacher(req.user.id, submission.course_id))) {
      return res.status(404).json({ error: "Submission not found" });
    }
    // Store the final score to one decimal place (whole numbers stay whole).
    const grade = Math.round(Number(req.body?.grade) * 10) / 10;
    if (!Number.isFinite(grade) || grade < 0 || grade > submission.points) {
      return res.status(400).json({ error: `grade must be between 0 and ${submission.points}` });
    }
    // For a test: the teacher's per-question right/wrong marks (drive the ✓/✗ the
    // student sees) and per-question points.
    const marks =
      req.body?.marks && typeof req.body.marks === "object" ? JSON.stringify(req.body.marks) : null;
    const scores =
      req.body?.scores && typeof req.body.scores === "object" ? JSON.stringify(req.body.scores) : null;
    const updated = await query(
      `UPDATE submissions SET grade = $1, feedback = $2, marks = $3::jsonb, scores = $4::jsonb, graded_at = now()
       WHERE id = $5 RETURNING *`,
      [grade, req.body?.feedback?.trim() || null, marks, scores, id]
    );
    audit(req, "submission.grade", {
      entityType: "submission",
      entityId: id,
      details: {
        assignment_id: submission.assignment_id,
        student_id: submission.student_id,
        grade,
        points: submission.points,
        previous_grade: submission.grade,
      },
    });
    res.json({ submission: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
