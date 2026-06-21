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

// --- nested under /api/courses/:courseId/assignments ---
export const courseAssignments = Router({ mergeParams: true });
courseAssignments.use(requireAuth, requireCourseAccess);

courseAssignments.get("/", async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT a.*,
              s.id IS NOT NULL AS submitted,
              s.grade,
              COALESCE(af.files, '[]'::json) AS files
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
    const { title, instructions, type, points, due_at, file_ids } = req.body || {};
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
    const assignment = rows[0];
    if (Array.isArray(file_ids) && file_ids.length) {
      await attachFilesToAssignment(assignment.id, req.courseId, file_ids);
    }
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
    res.json({
      assignment: { ...assignment, is_teacher: teacher, files: await assignmentFiles(id) },
      submission,
    });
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

export default router;
