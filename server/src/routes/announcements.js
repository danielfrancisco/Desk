import { Router } from "express";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCourseAccess, isCourseTeacher } from "../middleware/courseAccess.js";
import { notifyUsers, courseStudentIds } from "./notifications.js";
import { reindexAnnouncement } from "../search.js";
import { audit } from "../audit.js";

// Nested under /api/courses/:courseId/announcements
export const courseAnnouncements = Router({ mergeParams: true });
courseAnnouncements.use(requireAuth, requireCourseAccess);

courseAnnouncements.get("/", async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT a.id, a.title, a.body, a.created_at, a.meeting_id,
              m.join_url, m.scheduled_at, u.name AS author_name
       FROM announcements a
       JOIN users u ON u.id = a.author_id
       LEFT JOIN meetings m ON m.id = a.meeting_id
       WHERE a.course_id = $1 ORDER BY a.created_at DESC`,
      [req.courseId]
    );
    res.json({ announcements: rows });
  } catch (err) {
    next(err);
  }
});

courseAnnouncements.post("/", async (req, res, next) => {
  try {
    if (!(await isCourseTeacher(req.user.id, req.courseId))) {
      return res.status(403).json({ error: "Only the course teacher can post announcements" });
    }
    const { title, body } = req.body || {};
    if (!title?.trim()) return res.status(400).json({ error: "title is required" });
    const { rows } = await query(
      `INSERT INTO announcements (course_id, author_id, title, body)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.courseId, req.user.id, title.trim(), body?.trim() || ""]
    );
    await reindexAnnouncement(rows[0].id);
    audit(req, "announcement.create", {
      entityType: "announcement",
      entityId: rows[0].id,
      details: { title: rows[0].title, course_id: req.courseId },
    });
    await notifyUsers(await courseStudentIds(req.courseId), {
      courseId: req.courseId,
      type: "announcement",
      title: `New announcement: ${rows[0].title}`,
      link: `/courses/${req.courseId}?tab=announcements`,
    });
    res.status(201).json({ announcement: rows[0] });
  } catch (err) {
    next(err);
  }
});
