import { Router } from "express";
import multer from "multer";
import crypto from "node:crypto";
import { mkdirSync } from "node:fs";
import { extname, join, resolve, basename } from "node:path";
import config from "../config.js";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCourseAccess, canAccessCourse } from "../middleware/courseAccess.js";

const uploadDir = resolve(config.uploadDir);
mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (_req, file, cb) => {
    const ext = extname(file.originalname).slice(0, 12);
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB
});

const router = Router();
router.use(requireAuth);

// --- nested under /api/courses/:courseId/files ---
export const courseFiles = Router({ mergeParams: true });
courseFiles.use(requireAuth, requireCourseAccess);

// List / search files in a course. ?q= matches name and description.
courseFiles.get("/", async (req, res, next) => {
  try {
    const q = (req.query.q || "").trim();
    const params = [req.courseId];
    let where = "f.course_id = $1";
    if (q) {
      params.push(`%${q}%`);
      where += " AND (f.original_name ILIKE $2 OR f.description ILIKE $2)";
    }
    const { rows } = await query(
      `SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.description,
              f.created_at, u.name AS uploader_name
       FROM files f JOIN users u ON u.id = f.uploader_id
       WHERE ${where} ORDER BY f.created_at DESC`,
      params
    );
    res.json({ files: rows });
  } catch (err) {
    next(err);
  }
});

courseFiles.post("/", upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "file is required" });
    const { rows } = await query(
      `INSERT INTO files (course_id, uploader_id, original_name, stored_name, mime_type, size_bytes, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, original_name, mime_type, size_bytes, description, created_at`,
      [
        req.courseId,
        req.user.id,
        req.file.originalname,
        req.file.filename,
        req.file.mimetype,
        req.file.size,
        req.body?.description?.trim() || "",
      ]
    );
    res.status(201).json({ file: rows[0] });
  } catch (err) {
    next(err);
  }
});

// --- /api/files/:id/download ---
router.get("/:id/download", async (req, res, next) => {
  try {
    const { rows } = await query("SELECT * FROM files WHERE id = $1", [
      Number(req.params.id),
    ]);
    const file = rows[0];
    if (!file || !(await canAccessCourse(req.user.id, file.course_id))) {
      return res.status(404).json({ error: "File not found" });
    }
    res.download(join(uploadDir, basename(file.stored_name)), file.original_name);
  } catch (err) {
    next(err);
  }
});

export default router;
