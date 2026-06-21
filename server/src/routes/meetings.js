import { Router } from "express";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import {
  requireCourseAccess,
  canAccessCourse,
  isCourseTeacher,
} from "../middleware/courseAccess.js";

// Validates a pasted meeting link (Zoom, Meet, Teams, …). Returns the normalized
// URL string, or throws a 400-style error message.
function normalizeJoinUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw new Error("join_url must be a valid URL");
  }
  if (!/^https?:$/.test(url.protocol)) {
    throw new Error("join_url must be an http(s) link");
  }
  return url.toString();
}

// --- nested under /api/courses/:courseId/meetings ---
export const courseMeetings = Router({ mergeParams: true });
courseMeetings.use(requireAuth, requireCourseAccess);

courseMeetings.get("/", async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT m.id, m.title, m.join_url, m.scheduled_at, m.created_at,
              u.name AS host_name
       FROM meetings m JOIN users u ON u.id = m.host_id
       WHERE m.course_id = $1
       ORDER BY m.scheduled_at DESC NULLS LAST, m.created_at DESC`,
      [req.courseId]
    );
    res.json({ meetings: rows });
  } catch (err) {
    next(err);
  }
});

courseMeetings.post("/", async (req, res, next) => {
  try {
    if (!(await isCourseTeacher(req.user.id, req.courseId))) {
      return res.status(403).json({ error: "Only the course teacher can schedule meetings" });
    }
    const { title, join_url, scheduled_at } = req.body || {};
    if (!title?.trim()) return res.status(400).json({ error: "title is required" });
    if (!join_url?.trim()) return res.status(400).json({ error: "join_url is required" });
    let normalizedUrl;
    try {
      normalizedUrl = normalizeJoinUrl(join_url);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }

    const { rows } = await query(
      `INSERT INTO meetings (course_id, host_id, title, join_url, scheduled_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.courseId, req.user.id, title.trim(), normalizedUrl, scheduled_at || null]
    );
    const meeting = rows[0];

    // Surface the invite in the announcements feed (with a Join button on the client).
    await query(
      `INSERT INTO announcements (course_id, author_id, title, body, meeting_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        req.courseId,
        req.user.id,
        `📹 ${meeting.title}`,
        `Online meeting. Join: ${meeting.join_url}`,
        meeting.id,
      ]
    );

    res.status(201).json({ meeting });
  } catch (err) {
    next(err);
  }
});

// --- /api/meetings/:id (for the join page) ---
const router = Router();
router.use(requireAuth);

router.get("/:id", async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT m.*, u.name AS host_name
       FROM meetings m JOIN users u ON u.id = m.host_id
       WHERE m.id = $1`,
      [Number(req.params.id)]
    );
    const meeting = rows[0];
    if (!meeting || !(await canAccessCourse(req.user.id, meeting.course_id))) {
      return res.status(404).json({ error: "Meeting not found" });
    }
    res.json({ meeting });
  } catch (err) {
    next(err);
  }
});

export default router;
