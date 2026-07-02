import { Router } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import config from "../config.js";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireSubscription } from "../middleware/subscription.js";

const router = Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (_req, file, cb) =>
      cb(null, `avatar-${randomUUID()}${path.extname(file.originalname).slice(0, 10)}`),
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) =>
    file.mimetype.startsWith("image/")
      ? cb(null, true)
      : cb(Object.assign(new Error("Photo must be an image"), { status: 400 })),
});

const pct = (earned, possible) =>
  possible > 0 ? Math.round((earned / possible) * 1000) / 10 : null;

// Public: profile photos are shown via <img>, which can't send an auth header,
// so the user id travels in the query string (avatars aren't sensitive). Defined
// before the auth guard below so it stays open.
router.get("/photo", async (req, res, next) => {
  try {
    const userId = Number(req.query.user);
    if (!Number.isInteger(userId)) return res.status(404).json({ error: "No photo" });
    const { rows } = await query(
      "SELECT avatar_stored_name, avatar_mime FROM users WHERE id = $1",
      [userId]
    );
    const u = rows[0];
    if (!u?.avatar_stored_name) return res.status(404).json({ error: "No photo" });
    res.type(u.avatar_mime || "image/png");
    res.sendFile(path.resolve(config.uploadDir, u.avatar_stored_name));
  } catch (err) {
    next(err);
  }
});

// Everything below is the signed-in user's own profile.
router.use(requireAuth, requireSubscription);

// The profile's personal data. Students get their grades across every course
// plus upcoming deadlines; teachers get the gradebook for each course they teach
// (so they can scan and spot a mis-entered grade). No upcoming for teachers.
router.get("/overview", async (req, res, next) => {
  try {
    if (req.user.role === "teacher") {
      const { rows: courses } = await query(
        "SELECT id, name FROM courses WHERE teacher_id = $1 ORDER BY name",
        [req.user.id]
      );
      const courseIds = courses.map((c) => c.id);
      if (!courseIds.length) return res.json({ role: "teacher", courses: [] });

      const { rows: assignments } = await query(
        "SELECT id, course_id, title, points FROM assignments WHERE course_id = ANY($1) AND published ORDER BY created_at",
        [courseIds]
      );
      const { rows: students } = await query(
        `SELECT e.course_id, u.id, u.name FROM enrollments e JOIN users u ON u.id = e.user_id
         WHERE e.course_id = ANY($1) ORDER BY u.name`,
        [courseIds]
      );
      const { rows: grades } = await query(
        `SELECT a.course_id, s.student_id, s.assignment_id, s.grade FROM submissions s
         JOIN assignments a ON a.id = s.assignment_id
         WHERE a.course_id = ANY($1) AND s.grade IS NOT NULL`,
        [courseIds]
      );

      const gradeMap = new Map(); // "student:assignment" -> grade
      for (const g of grades) gradeMap.set(`${g.student_id}:${g.assignment_id}`, Number(g.grade));
      const points = new Map(assignments.map((a) => [a.id, a.points]));

      const out = courses.map((c) => {
        const as = assignments.filter((a) => a.course_id === c.id);
        const sts = students.filter((s) => s.course_id === c.id);
        const studentRows = sts.map((st) => {
          const gradeObj = {};
          let earned = 0;
          let possible = 0;
          for (const a of as) {
            const grade = gradeMap.has(`${st.id}:${a.id}`) ? gradeMap.get(`${st.id}:${a.id}`) : null;
            gradeObj[a.id] = grade;
            if (grade != null) {
              earned += grade;
              possible += points.get(a.id);
            }
          }
          return { id: st.id, name: st.name, grades: gradeObj, percent: pct(earned, possible) };
        });
        return { course_id: c.id, course_name: c.name, assignments: as, students: studentRows };
      });
      return res.json({ role: "teacher", courses: out });
    }

    // Student: grades grouped by course + upcoming deadlines.
    const { rows: gradeRows } = await query(
      `SELECT c.id AS course_id, c.name AS course_name, a.title, a.points, s.grade
       FROM enrollments e
       JOIN courses c ON c.id = e.course_id
       JOIN assignments a ON a.course_id = c.id AND a.published
       JOIN submissions s ON s.assignment_id = a.id AND s.student_id = e.user_id
       WHERE e.user_id = $1 AND s.grade IS NOT NULL
       ORDER BY c.name, a.created_at`,
      [req.user.id]
    );
    const byCourse = new Map();
    for (const r of gradeRows) {
      if (!byCourse.has(r.course_id)) {
        byCourse.set(r.course_id, {
          course_id: r.course_id,
          course_name: r.course_name,
          assignments: [],
          earned: 0,
          possible: 0,
        });
      }
      const c = byCourse.get(r.course_id);
      const grade = Number(r.grade);
      c.assignments.push({ title: r.title, grade, points: r.points });
      c.earned += grade;
      c.possible += r.points;
    }
    const grades = [...byCourse.values()].map((c) => ({ ...c, percent: pct(c.earned, c.possible) }));

    const { rows: upcoming } = await query(
      `SELECT a.id, a.title, a.type, a.due_at, c.name AS course_name,
              (s.id IS NOT NULL) AS submitted
       FROM assignments a
       JOIN courses c ON c.id = a.course_id
       JOIN enrollments e ON e.course_id = c.id AND e.user_id = $1
       LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = $1
       WHERE a.published AND a.due_at IS NOT NULL AND a.due_at > now()
       ORDER BY a.due_at ASC LIMIT 8`,
      [req.user.id]
    );
    res.json({ role: "student", grades, upcoming });
  } catch (err) {
    next(err);
  }
});

router.post("/photo", upload.single("photo"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No photo uploaded" });
    const { rows } = await query("SELECT avatar_stored_name FROM users WHERE id = $1", [req.user.id]);
    const old = rows[0]?.avatar_stored_name;
    await query("UPDATE users SET avatar_stored_name = $1, avatar_mime = $2 WHERE id = $3", [
      req.file.filename,
      req.file.mimetype,
      req.user.id,
    ]);
    if (old) await fs.unlink(path.resolve(config.uploadDir, old)).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete("/photo", async (req, res, next) => {
  try {
    const { rows } = await query("SELECT avatar_stored_name FROM users WHERE id = $1", [req.user.id]);
    const old = rows[0]?.avatar_stored_name;
    await query("UPDATE users SET avatar_stored_name = NULL, avatar_mime = NULL WHERE id = $1", [
      req.user.id,
    ]);
    if (old) await fs.unlink(path.resolve(config.uploadDir, old)).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
