import { Router } from "express";
import { query } from "../db.js";
import { requireAuth, requireTeacher } from "../middleware/auth.js";
import { canAccessCourse, isCourseTeacher } from "../middleware/courseAccess.js";

const router = Router();
router.use(requireAuth);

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
    const { content, file_id, link_url } = req.body || {};
    if (!content?.trim() && !file_id && !link_url?.trim()) {
      return res.status(400).json({ error: "Provide content, a file, or a link" });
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
      `INSERT INTO submissions (assignment_id, student_id, content, file_id, link_url)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (assignment_id, student_id)
       DO UPDATE SET content = EXCLUDED.content,
                     file_id = EXCLUDED.file_id,
                     link_url = EXCLUDED.link_url,
                     submitted_at = now()
       WHERE submissions.graded_at IS NULL
       RETURNING *`,
      [assignmentId, req.user.id, content?.trim() || "", file_id || null, normalizedLink]
    );
    if (rows.length === 0) {
      return res.status(409).json({ error: "Submission already graded; it can no longer be changed" });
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
    const grade = Number(req.body?.grade);
    if (!Number.isFinite(grade) || grade < 0 || grade > submission.points) {
      return res.status(400).json({ error: `grade must be between 0 and ${submission.points}` });
    }
    const updated = await query(
      `UPDATE submissions SET grade = $1, feedback = $2, graded_at = now()
       WHERE id = $3 RETURNING *`,
      [grade, req.body?.feedback?.trim() || null, id]
    );
    res.json({ submission: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
