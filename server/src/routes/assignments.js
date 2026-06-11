import { Router } from "express";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import {
  requireCourseAccess,
  canAccessCourse,
  isCourseTeacher,
} from "../middleware/courseAccess.js";

const router = Router();
router.use(requireAuth);

const ASSIGNMENT_TYPES = ["homework", "test", "activity"];

// --- nested under /api/courses/:courseId/assignments ---
export const courseAssignments = Router({ mergeParams: true });
courseAssignments.use(requireAuth, requireCourseAccess);

courseAssignments.get("/", async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT a.*,
              s.id IS NOT NULL AS submitted,
              s.grade
       FROM assignments a
       LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = $1
       WHERE a.course_id = $2
       ORDER BY a.due_at NULLS LAST, a.created_at DESC`,
      [req.user.id, req.courseId]
    );
    res.json({ assignments: rows });
  } catch (err) {
    next(err);
  }
});

courseAssignments.post("/", async (req, res, next) => {
  try {
    if (!(await isCourseTeacher(req.user.id, req.courseId))) {
      return res.status(403).json({ error: "Only the course teacher can create assignments" });
    }
    const { title, instructions, type, points, due_at } = req.body || {};
    if (!title?.trim()) return res.status(400).json({ error: "title is required" });
    if (type && !ASSIGNMENT_TYPES.includes(type)) {
      return res.status(400).json({ error: `type must be one of ${ASSIGNMENT_TYPES.join(", ")}` });
    }
    const { rows } = await query(
      `INSERT INTO assignments (course_id, title, instructions, type, points, due_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [
        req.courseId,
        title.trim(),
        instructions?.trim() || "",
        type || "homework",
        Number.isFinite(Number(points)) ? Number(points) : 100,
        due_at || null,
      ]
    );
    res.status(201).json({ assignment: rows[0] });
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
    let submission = null;
    if (!teacher) {
      const sub = await query(
        "SELECT * FROM submissions WHERE assignment_id = $1 AND student_id = $2",
        [id, req.user.id]
      );
      submission = sub.rows[0] || null;
    }
    res.json({ assignment: { ...assignment, is_teacher: teacher }, submission });
  } catch (err) {
    next(err);
  }
});

export default router;
