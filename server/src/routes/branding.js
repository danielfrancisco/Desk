import { Router } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import config from "../config.js";
import { query } from "../db.js";
import { requireAuth, requireAdmin } from "../middleware/auth.js";

const router = Router();

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

// Typography is stored as keys; the client maps them to actual font stacks.
const FONT_FAMILIES = ["serif", "rounded", "typewriter"];
const FONT_SIZES = ["compact", "large"];

const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (_req, file, cb) =>
      cb(null, `branding-${randomUUID()}${path.extname(file.originalname).slice(0, 10)}`),
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) =>
    file.mimetype.startsWith("image/")
      ? cb(null, true)
      : cb(Object.assign(new Error("Icon must be an image"), { status: 400 })),
});

const getBranding = async () =>
  (
    await query(
      "SELECT theme_color, icon_stored_name, icon_mime, font_family, font_size, updated_at FROM app_settings WHERE id = 1"
    )
  ).rows[0];

const publicBranding = (b) => ({
  theme_color: b?.theme_color || null,
  font_family: b?.font_family || null,
  font_size: b?.font_size || null,
  // Cache-busted URL so a re-upload shows up immediately.
  icon: b?.icon_stored_name
    ? `/api/branding/icon?v=${new Date(b.updated_at).getTime()}`
    : null,
});

// Public: the landing and login pages need branding before authentication.
router.get("/", async (_req, res, next) => {
  try {
    res.json(publicBranding(await getBranding()));
  } catch (err) {
    next(err);
  }
});

router.get("/icon", async (_req, res, next) => {
  try {
    const b = await getBranding();
    if (!b?.icon_stored_name) return res.status(404).json({ error: "No icon set" });
    res.type(b.icon_mime || "image/png");
    res.sendFile(path.resolve(config.uploadDir, b.icon_stored_name));
  } catch (err) {
    next(err);
  }
});

// Admin: accepts JSON ({theme_color, font_family, font_size}) or multipart
// (icon file + the same fields). Empty string resets a field to the default.
router.post("/", requireAuth, requireAdmin, upload.single("icon"), async (req, res, next) => {
  try {
    const old = await getBranding();
    const sets = [];
    const params = [];
    const dropUpload = () => (req.file ? fs.unlink(req.file.path).catch(() => {}) : null);

    const color = req.body?.theme_color;
    if (color !== undefined) {
      if (color !== "" && !HEX_COLOR.test(color)) {
        await dropUpload();
        return res.status(400).json({ error: "theme_color must be a hex code like #1a73e8" });
      }
      params.push(color === "" ? null : color);
      sets.push(`theme_color = $${params.length}`);
    }

    for (const [field, allowed] of [
      ["font_family", FONT_FAMILIES],
      ["font_size", FONT_SIZES],
    ]) {
      const value = req.body?.[field];
      if (value === undefined) continue;
      if (value !== "" && !allowed.includes(value)) {
        await dropUpload();
        return res.status(400).json({ error: `${field} must be one of: ${allowed.join(", ")}` });
      }
      params.push(value === "" ? null : value);
      sets.push(`${field} = $${params.length}`);
    }

    if (req.file) {
      params.push(req.file.filename);
      sets.push(`icon_stored_name = $${params.length}`);
      params.push(req.file.mimetype);
      sets.push(`icon_mime = $${params.length}`);
    }

    if (sets.length > 0) {
      await query(`UPDATE app_settings SET ${sets.join(", ")}, updated_at = now() WHERE id = 1`, params);
      if (req.file && old?.icon_stored_name) {
        await fs.unlink(path.resolve(config.uploadDir, old.icon_stored_name)).catch(() => {});
      }
    }
    res.json(publicBranding(await getBranding()));
  } catch (err) {
    next(err);
  }
});

router.delete("/icon", requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const old = await getBranding();
    await query(
      "UPDATE app_settings SET icon_stored_name = NULL, icon_mime = NULL, updated_at = now() WHERE id = 1"
    );
    if (old?.icon_stored_name) {
      await fs.unlink(path.resolve(config.uploadDir, old.icon_stored_name)).catch(() => {});
    }
    res.json(publicBranding(await getBranding()));
  } catch (err) {
    next(err);
  }
});

export default router;
