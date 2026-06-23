import { Router } from "express";
import { query } from "../db.js";

// --- helpers used by other routes to create notifications (best-effort) ---

export async function notifyUsers(userIds, { courseId = null, type, title, link = null }) {
  try {
    const ids = (userIds || []).filter((id) => Number.isInteger(id));
    if (!ids.length) return;
    await query(
      `INSERT INTO notifications (user_id, course_id, type, title, link)
       SELECT uid, $2, $3, $4, $5 FROM unnest($1::int[]) AS uid`,
      [ids, courseId, type, title, link]
    );
  } catch (err) {
    console.error("notifyUsers failed:", err.message);
  }
}

export async function courseStudentIds(courseId) {
  const { rows } = await query("SELECT user_id FROM enrollments WHERE course_id = $1", [courseId]);
  return rows.map((r) => r.user_id);
}

export async function courseTeacherId(courseId) {
  const { rows } = await query("SELECT teacher_id FROM courses WHERE id = $1", [courseId]);
  return rows[0]?.teacher_id ?? null;
}

// --- routes (mounted at /api/notifications, behind auth) ---

const router = Router();

router.get("/", async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, course_id, type, title, link, read_at, created_at
       FROM notifications WHERE user_id = $1
       ORDER BY created_at DESC LIMIT 30`,
      [req.user.id]
    );
    const unread = rows.filter((n) => n.read_at == null).length;
    res.json({ notifications: rows, unread });
  } catch (err) {
    next(err);
  }
});

// Mark all of the user's notifications as read.
router.post("/read", async (req, res, next) => {
  try {
    await query(
      "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL",
      [req.user.id]
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
