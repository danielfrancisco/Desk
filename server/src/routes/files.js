import { Router } from "express";
import multer from "multer";
import crypto from "node:crypto";
import { mkdirSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { extname, join, resolve, basename } from "node:path";
import config from "../config.js";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCourseAccess, canAccessCourse, isCourseTeacher } from "../middleware/courseAccess.js";
import { notifyUsers, courseStudentIds } from "./notifications.js";
import { reindexFile, removeDocument } from "../search.js";
import { audit } from "../audit.js";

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
  // All file types are accepted (no filter) — Word/PowerPoint/Excel/PDF/media all
  // store as opaque blobs. Generous limit to fit slide decks and media.
  limits: { fileSize: 200 * 1024 * 1024 }, // 200 MB
});

// Combined bytes of an organization's stored course files — the number the
// per-org quota is enforced against (link resources are size 0).
export async function orgStorageUsage(orgId) {
  const { rows } = await query(
    `SELECT COALESCE(SUM(f.size_bytes), 0)::bigint AS used
     FROM files f JOIN courses c ON c.id = f.course_id
     WHERE c.organization_id = $1`,
    [orgId]
  );
  return Number(rows[0].used);
}

// Refuses the upload (and removes the already-written temp blob) when it would
// push the org past its storage quota. One tenant can't fill the disk.
async function enforceQuota(req, res) {
  const quotaBytes = config.storage.orgQuotaMb * 1024 * 1024;
  const { rows } = await query("SELECT organization_id FROM courses WHERE id = $1", [req.courseId]);
  const used = await orgStorageUsage(rows[0]?.organization_id);
  if (used + req.file.size > quotaBytes) {
    await unlink(req.file.path).catch(() => {});
    res.status(413).json({
      error: `Storage limit reached (${config.storage.orgQuotaMb} MB per organization) — delete unused files or contact support`,
    });
    return false;
  }
  return true;
}

const router = Router();
router.use(requireAuth);

// --- nested under /api/courses/:courseId/files ---
export const courseFiles = Router({ mergeParams: true });
courseFiles.use(requireAuth, requireCourseAccess);

// List / search files in a course. ?q= matches name and description.
courseFiles.get("/", async (req, res, next) => {
  try {
    const q = (req.query.q || "").trim();
    const kind = req.query.kind === "material" ? "material" : "file";
    const params = [req.courseId, kind];
    let where = "f.course_id = $1 AND f.kind = $2";
    if (q) {
      params.push(`%${q}%`);
      where += " AND (f.original_name ILIKE $3 OR f.description ILIKE $3)";
    }
    const { rows } = await query(
      `SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.description,
              f.created_at, f.uploader_id, f.link_url, u.name AS uploader_name
       FROM files f JOIN users u ON u.id = f.uploader_id
       WHERE ${where} ORDER BY f.created_at DESC`,
      params
    );
    // A file can be deleted by the course teacher or whoever uploaded it.
    const teacher = await isCourseTeacher(req.user.id, req.courseId);
    res.json({
      files: rows.map((f) => ({ ...f, can_delete: teacher || f.uploader_id === req.user.id })),
    });
  } catch (err) {
    next(err);
  }
});

courseFiles.post("/", upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "file is required" });
    const kind = req.body?.kind === "material" ? "material" : "file";
    const teacher = await isCourseTeacher(req.user.id, req.courseId);
    // Class-content materials are teacher-only and limited to slides and images.
    if (kind === "material") {
      if (!teacher) {
        return res.status(403).json({ error: "Only the course teacher can add class content" });
      }
      const mt = req.file.mimetype || "";
      const okMime =
        mt.startsWith("image/") ||
        mt === "application/pdf" ||
        mt.includes("presentation") ||
        mt === "application/vnd.ms-powerpoint";
      const okExt = /\.(png|jpe?g|gif|webp|svg|bmp|pdf|ppt|pptx|key|odp)$/i.test(req.file.originalname || "");
      if (!okMime && !okExt) {
        await unlink(req.file.path).catch(() => {});
        return res.status(400).json({ error: "Only images and presentation slides can be uploaded here" });
      }
    }
    if (!(await enforceQuota(req, res))) return;
    const { rows } = await query(
      `INSERT INTO files (course_id, uploader_id, original_name, stored_name, mime_type, size_bytes, description, kind)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, original_name, mime_type, size_bytes, description, created_at`,
      [
        req.courseId,
        req.user.id,
        req.file.originalname,
        req.file.filename,
        req.file.mimetype,
        req.file.size,
        req.body?.description?.trim() || "",
        kind,
      ]
    );
    // A teacher adding a file/material notifies the students.
    if (teacher) {
      await notifyUsers(await courseStudentIds(req.courseId), {
        courseId: req.courseId,
        type: "file",
        title:
          kind === "material"
            ? `New class content: ${rows[0].original_name}`
            : `New file: ${rows[0].original_name}`,
        link: `/courses/${req.courseId}?tab=${kind === "material" ? "content" : "files"}`,
      });
    }
    // Extract + index the contents in the background (don't block the upload).
    reindexFile(rows[0].id).catch(() => {});
    audit(req, "file.upload", {
      entityType: "file",
      entityId: rows[0].id,
      details: { name: rows[0].original_name, size: req.file.size, kind, course_id: req.courseId },
    });
    res.status(201).json({ file: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Teacher adds a link as a course resource (no file blob).
courseFiles.post("/link", async (req, res, next) => {
  try {
    if (!(await isCourseTeacher(req.user.id, req.courseId))) {
      return res.status(403).json({ error: "Only the course teacher can add links" });
    }
    let url;
    try {
      url = new URL(String(req.body?.url || "").trim());
      if (!/^https?:$/.test(url.protocol)) throw new Error();
    } catch {
      return res.status(400).json({ error: "Enter a valid http(s) link" });
    }
    const title = String(req.body?.title || "").trim() || url.hostname;
    const { rows } = await query(
      `INSERT INTO files (course_id, uploader_id, original_name, stored_name, mime_type, size_bytes, description, link_url)
       VALUES ($1, $2, $3, '', 'text/uri-list', 0, $4, $5)
       RETURNING id, original_name, mime_type, size_bytes, description, link_url, created_at`,
      [req.courseId, req.user.id, title, req.body?.description?.trim() || "", url.toString()]
    );
    await reindexFile(rows[0].id);
    await notifyUsers(await courseStudentIds(req.courseId), {
      courseId: req.courseId,
      type: "file",
      title: `New file: ${rows[0].original_name}`,
      link: `/courses/${req.courseId}?tab=files`,
    });
    res.status(201).json({ file: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Non-numeric ids (including traversal probes like ../../etc/passwd) resolve
// to null and fall through to the same 404 as a missing row.
const fileIdParam = (req) => (Number.isInteger(Number(req.params.id)) ? Number(req.params.id) : null);

// --- /api/files/:id/download ---
router.get("/:id/download", async (req, res, next) => {
  try {
    const { rows } = await query("SELECT * FROM files WHERE id = $1", [fileIdParam(req)]);
    const file = rows[0];
    if (!file || !(await canAccessCourse(req.user.id, file.course_id))) {
      return res.status(404).json({ error: "File not found" });
    }
    if (file.link_url) return res.redirect(file.link_url); // link resource, not a blob
    res.download(join(uploadDir, basename(file.stored_name)), file.original_name);
  } catch (err) {
    next(err);
  }
});

// --- /api/files/:id --- delete a file (course teacher or the uploader).
router.delete("/:id", async (req, res, next) => {
  try {
    const { rows } = await query("SELECT * FROM files WHERE id = $1", [fileIdParam(req)]);
    const file = rows[0];
    if (!file || !(await canAccessCourse(req.user.id, file.course_id))) {
      return res.status(404).json({ error: "File not found" });
    }
    const allowed =
      file.uploader_id === req.user.id || (await isCourseTeacher(req.user.id, file.course_id));
    if (!allowed) return res.status(403).json({ error: "Not allowed to delete this file" });

    await query("DELETE FROM files WHERE id = $1", [file.id]);
    await removeDocument("file", file.id);
    if (file.stored_name) {
      await unlink(join(uploadDir, basename(file.stored_name))).catch(() => {}); // best-effort
    }
    audit(req, "file.delete", {
      entityType: "file",
      entityId: file.id,
      details: { name: file.original_name, course_id: file.course_id },
    });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

// --- /api/files/:id/raw --- inline bytes (Content-Type from the stored mime),
// used by the in-app preview, which fetches it authenticated as a blob.
router.get("/:id/raw", async (req, res, next) => {
  try {
    const { rows } = await query("SELECT * FROM files WHERE id = $1", [fileIdParam(req)]);
    const file = rows[0];
    if (!file || !(await canAccessCourse(req.user.id, file.course_id))) {
      return res.status(404).json({ error: "File not found" });
    }
    if (file.link_url) return res.redirect(file.link_url); // link resource, not a blob
    // Only types that are safe to render inline keep their MIME; anything
    // else (e.g. an uploaded .html file) is served as an opaque blob so user
    // content can never execute on our origin.
    const INLINE_SAFE = /^(image\/|video\/|audio\/|application\/pdf$|text\/plain$)/;
    res.type(INLINE_SAFE.test(file.mime_type || "") ? file.mime_type : "application/octet-stream");
    res.setHeader("Content-Disposition", "inline");
    res.sendFile(join(uploadDir, basename(file.stored_name)));
  } catch (err) {
    next(err);
  }
});

export default router;
