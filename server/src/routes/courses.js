import { Router } from "express";
import crypto from "node:crypto";
import { unlink } from "node:fs/promises";
import { resolve, join, basename } from "node:path";
import config from "../config.js";
import { query } from "../db.js";
import { requireAuth, requireTeacher } from "../middleware/auth.js";
import { requireCourseAccess } from "../middleware/courseAccess.js";
import { audit } from "../audit.js";

const uploadDir = resolve(config.uploadDir);

const router = Router();
router.use(requireAuth);

const newCourseCode = () =>
  crypto.randomBytes(4).toString("hex").toUpperCase();

// Courses the user teaches or is enrolled in.
router.get("/", async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT DISTINCT c.id, c.name, c.description, c.code, c.teacher_id, c.created_at,
              u.name AS teacher_name,
              (c.teacher_id = $1) AS is_teacher
       FROM courses c
       JOIN users u ON u.id = c.teacher_id
       LEFT JOIN enrollments e ON e.course_id = c.id
       WHERE c.teacher_id = $1 OR e.user_id = $1
       ORDER BY c.created_at DESC`,
      [req.user.id]
    );
    // Hide the join code from non-teachers.
    res.json({
      courses: rows.map((c) => ({ ...c, code: c.is_teacher ? c.code : undefined })),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/", requireTeacher, async (req, res, next) => {
  try {
    const { name, description } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: "name is required" });
    // The course lands in the teacher's own organization (derived from their
    // row, so it never depends on the request carrying the org).
    const { rows } = await query(
      `INSERT INTO courses (name, description, code, teacher_id, organization_id)
       SELECT $1, $2, $3, $4, organization_id FROM users WHERE id = $4
       RETURNING *`,
      [name.trim(), description?.trim() || "", newCourseCode(), req.user.id]
    );
    audit(req, "course.create", {
      entityType: "course",
      entityId: rows[0].id,
      details: { name: rows[0].name },
    });
    res.status(201).json({ course: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post("/join", async (req, res, next) => {
  try {
    const code = (req.body?.code || "").trim().toUpperCase();
    if (!code) return res.status(400).json({ error: "code is required" });
    // A student can only join a course inside their own organization — a code
    // from another tenant resolves to nothing here.
    const { rows } = await query(
      "SELECT * FROM courses WHERE code = $1 AND organization_id = (SELECT organization_id FROM users WHERE id = $2)",
      [code, req.user.id]
    );
    const course = rows[0];
    if (!course) return res.status(404).json({ error: "No course with that code" });
    if (course.teacher_id === req.user.id) {
      return res.status(400).json({ error: "You teach this course" });
    }
    await query(
      `INSERT INTO enrollments (course_id, user_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [course.id, req.user.id]
    );
    res.json({ course: { ...course, code: undefined } });
  } catch (err) {
    next(err);
  }
});

router.get("/:courseId", requireCourseAccess, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT c.*, u.name AS teacher_name FROM courses c
       JOIN users u ON u.id = c.teacher_id WHERE c.id = $1`,
      [req.courseId]
    );
    const course = rows[0];
    const isTeacher = course.teacher_id === req.user.id;
    const people = await query(
      `SELECT u.id, u.name, u.email FROM enrollments e
       JOIN users u ON u.id = e.user_id
       WHERE e.course_id = $1 ORDER BY u.name`,
      [req.courseId]
    );
    res.json({
      course: {
        ...course,
        code: isTeacher ? course.code : undefined,
        is_teacher: isTeacher,
        students: people.rows,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Edit a course's name/description (owning teacher only).
router.patch("/:courseId", requireCourseAccess, async (req, res, next) => {
  try {
    const { rows } = await query("SELECT teacher_id FROM courses WHERE id = $1", [req.courseId]);
    if (!rows[0] || rows[0].teacher_id !== req.user.id) {
      return res.status(403).json({ error: "Only the course teacher can edit this course" });
    }
    const { name, description } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: "name is required" });
    const updated = await query(
      "UPDATE courses SET name = $1, description = $2 WHERE id = $3 RETURNING *",
      [name.trim(), description?.trim() || "", req.courseId]
    );
    res.json({ course: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Delete a course (owning teacher only). FK cascades remove its enrollments,
// assignments, submissions, files, announcements and meetings; we also unlink the
// stored file blobs from disk so nothing is left orphaned.
router.delete("/:courseId", requireCourseAccess, async (req, res, next) => {
  try {
    const { rows } = await query("SELECT teacher_id FROM courses WHERE id = $1", [req.courseId]);
    const course = rows[0];
    if (!course || course.teacher_id !== req.user.id) {
      return res.status(403).json({ error: "Only the course teacher can delete this course" });
    }
    const files = await query("SELECT stored_name FROM files WHERE course_id = $1", [req.courseId]);
    const named = await query("SELECT name FROM courses WHERE id = $1", [req.courseId]);
    await query("DELETE FROM courses WHERE id = $1", [req.courseId]);
    await Promise.all(
      files.rows.map((f) => unlink(join(uploadDir, basename(f.stored_name))).catch(() => {}))
    );
    audit(req, "course.delete", {
      entityType: "course",
      entityId: req.courseId,
      details: { name: named.rows[0]?.name },
    });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
