import { Router } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import config from "../config.js";
import { query } from "../db.js";
import { requireAuth, requireAdmin, optionalAuth, currentOrgId } from "../middleware/auth.js";
import { capabilitiesFor, isInstitutionType } from "../capabilities.js";
import { normalizeScheme } from "../grading.js";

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

const getBranding = async (orgId) =>
  orgId == null
    ? null
    : (
        await query(
          "SELECT id, theme_color, icon_stored_name, icon_mime, font_family, font_size, institution_type, grading_scheme, updated_at FROM organizations WHERE id = $1",
          [orgId]
        )
      ).rows[0];

const publicBranding = (b) => ({
  theme_color: b?.theme_color || null,
  font_family: b?.font_family || null,
  font_size: b?.font_size || null,
  // The institution profile: what kind of place this is (drives the client's
  // vocabulary swap), the resolved capability map (drives module gating), and
  // how grades are displayed. Signed-out visitors on an invite link get them
  // too, so the sign-up page already speaks the right vocabulary.
  institution_type: b?.institution_type || "school",
  capabilities: capabilitiesFor(b?.institution_type),
  grading_scheme: b?.grading_scheme || null,
  // Single source of truth for the displayed price — the landing and paywall
  // pages read it from here so the number never drifts between pages.
  price_usd: config.billing.priceUsd,
  // Cache-busted, org-scoped URL. The icon is fetched by <img>/<link rel=icon>,
  // which can't send an auth header, so the org id travels in the query string
  // (icons aren't sensitive). Empty until this org uploads one.
  icon:
    b?.icon_stored_name && b?.id
      ? `/api/branding/icon?org=${b.id}&v=${new Date(b.updated_at).getTime()}`
      : null,
});

// Resolve an org from an anonymous sign-up context: an invite token. Lets the
// (logged-out) create-account page wear the inviting org's branding. Returns
// only branding-relevant ids — nothing sensitive.
const orgIdFromQuery = async (req) => {
  const { invite } = req.query;
  if (invite) {
    const { rows } = await query(
      "SELECT organization_id FROM invites WHERE token = $1 AND used_at IS NULL AND expires_at > now()",
      [invite]
    );
    return rows[0]?.organization_id ?? null;
  }
  return null;
};

// Public but org-aware: signed-in users get their organization's branding; a
// signed-out visitor arriving via an invite/sign-up link gets that org's
// branding; otherwise the plain Desk defaults.
router.get("/", optionalAuth, async (req, res, next) => {
  try {
    const orgId = (await orgIdFromQuery(req)) ?? (await currentOrgId(req));
    res.json(publicBranding(await getBranding(orgId)));
  } catch (err) {
    next(err);
  }
});

router.get("/icon", async (req, res, next) => {
  try {
    const orgId = Number(req.query.org);
    const b = Number.isInteger(orgId) ? await getBranding(orgId) : null;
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
    const orgId = await currentOrgId(req);
    const old = await getBranding(orgId);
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

    const instType = req.body?.institution_type;
    if (instType !== undefined) {
      if (!isInstitutionType(instType)) {
        await dropUpload();
        return res
          .status(400)
          .json({ error: "institution_type must be school, college or university" });
      }
      params.push(instType);
      sets.push(`institution_type = $${params.length}`);
    }

    // A preset name, a custom scheme object, or "" to reset to the points
    // default. Stored resolved so the client never needs the preset table.
    const scheme = req.body?.grading_scheme;
    if (scheme !== undefined) {
      if (scheme === "") {
        params.push(null);
        sets.push(`grading_scheme = $${params.length}`);
      } else {
        const norm = normalizeScheme(scheme);
        if (norm.error) {
          await dropUpload();
          return res.status(400).json({ error: norm.error });
        }
        params.push(JSON.stringify(norm.scheme));
        sets.push(`grading_scheme = $${params.length}`);
      }
    }

    if (req.file) {
      params.push(req.file.filename);
      sets.push(`icon_stored_name = $${params.length}`);
      params.push(req.file.mimetype);
      sets.push(`icon_mime = $${params.length}`);
    }

    if (sets.length > 0) {
      params.push(orgId);
      await query(
        `UPDATE organizations SET ${sets.join(", ")}, updated_at = now() WHERE id = $${params.length}`,
        params
      );
      if (req.file && old?.icon_stored_name) {
        await fs.unlink(path.resolve(config.uploadDir, old.icon_stored_name)).catch(() => {});
      }
    }
    res.json(publicBranding(await getBranding(orgId)));
  } catch (err) {
    next(err);
  }
});

router.delete("/icon", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const orgId = await currentOrgId(req);
    const old = await getBranding(orgId);
    await query(
      "UPDATE organizations SET icon_stored_name = NULL, icon_mime = NULL, updated_at = now() WHERE id = $1",
      [orgId]
    );
    if (old?.icon_stored_name) {
      await fs.unlink(path.resolve(config.uploadDir, old.icon_stored_name)).catch(() => {});
    }
    res.json(publicBranding(await getBranding(orgId)));
  } catch (err) {
    next(err);
  }
});

export default router;
