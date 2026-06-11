import { query } from "../db.js";

// Resolves whether the user can see a course (teacher of it, or enrolled).
export async function canAccessCourse(userId, courseId) {
  const { rows } = await query(
    `SELECT 1 FROM courses c
     LEFT JOIN enrollments e ON e.course_id = c.id AND e.user_id = $1
     WHERE c.id = $2 AND (c.teacher_id = $1 OR e.user_id IS NOT NULL)
     LIMIT 1`,
    [userId, courseId]
  );
  return rows.length > 0;
}

export async function isCourseTeacher(userId, courseId) {
  const { rows } = await query(
    "SELECT 1 FROM courses WHERE id = $1 AND teacher_id = $2",
    [courseId, userId]
  );
  return rows.length > 0;
}

// Express middleware variant: expects :courseId param.
export function requireCourseAccess(req, res, next) {
  const courseId = Number(req.params.courseId);
  if (!Number.isInteger(courseId)) {
    return res.status(400).json({ error: "Invalid course id" });
  }
  canAccessCourse(req.user.id, courseId)
    .then((ok) => {
      if (!ok) return res.status(404).json({ error: "Course not found" });
      req.courseId = courseId;
      next();
    })
    .catch(next);
}
