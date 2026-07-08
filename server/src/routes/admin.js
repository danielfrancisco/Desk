import { Router } from "express";
import crypto from "node:crypto";
import config, { smtpEnabled } from "../config.js";
import { query } from "../db.js";
import { requireAuth, requireAdmin, currentOrgId } from "../middleware/auth.js";
import { deliverPasswordReset } from "../mail.js";
import { audit } from "../audit.js";
import { orgStorageUsage } from "./files.js";

// Organization administration: user management and the audit trail. Everything
// here is admin-only and hard-scoped to the admin's own organization.
const router = Router();
router.use(requireAuth, requireAdmin);

// The target user of a management action — only resolves inside the caller's
// own organization, so cross-tenant ids 404 the same as nonexistent ones.
async function orgUser(req, id) {
  const orgId = await currentOrgId(req);
  const { rows } = await query(
    `SELECT id, name, email, role, suspended_at, organization_id
     FROM users WHERE id = $1 AND organization_id = $2`,
    [Number(id), orgId]
  );
  return rows[0] || null;
}

const otherAdminExists = async (orgId, excludeId) => {
  const { rows } = await query(
    "SELECT 1 FROM users WHERE organization_id = $1 AND role = 'admin' AND id <> $2 AND suspended_at IS NULL LIMIT 1",
    [orgId, excludeId]
  );
  return rows.length > 0;
};

router.get("/users", async (req, res, next) => {
  try {
    const orgId = await currentOrgId(req);
    const { rows } = await query(
      `SELECT u.id, u.name, u.email, u.role, u.created_at, u.suspended_at,
              (SELECT count(*) FROM enrollments e WHERE e.user_id = u.id)::int  AS enrollments,
              (SELECT count(*) FROM courses c WHERE c.teacher_id = u.id)::int   AS courses
       FROM users u WHERE u.organization_id = $1
       ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'teacher' THEN 1 ELSE 2 END, u.name`,
      [orgId]
    );
    res.json({ users: rows });
  } catch (err) {
    next(err);
  }
});

// Change a user's role. Bumps token_version because the JWT carries the role
// claim — the change takes effect on their next request, not their next login.
router.patch("/users/:id/role", async (req, res, next) => {
  try {
    const role = String(req.body?.role || "");
    if (!["student", "teacher", "admin"].includes(role)) {
      return res.status(400).json({ error: "role must be student, teacher or admin" });
    }
    const user = await orgUser(req, req.params.id);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.id === req.user.id) {
      return res.status(400).json({ error: "You can't change your own role" });
    }
    if (user.role === "admin" && role !== "admin" && !(await otherAdminExists(user.organization_id, user.id))) {
      return res.status(400).json({ error: "An organization needs at least one admin" });
    }
    await query("UPDATE users SET role = $1, token_version = token_version + 1 WHERE id = $2", [
      role,
      user.id,
    ]);
    audit(req, "user.role_change", {
      entityType: "user",
      entityId: user.id,
      details: { name: user.name, from: user.role, to: role },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Suspend / restore. Suspension kills existing sessions immediately (the
// requireAuth account check) and blocks new logins, but keeps all coursework.
router.patch("/users/:id/suspended", async (req, res, next) => {
  try {
    const suspend = req.body?.suspended === true;
    const user = await orgUser(req, req.params.id);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.id === req.user.id) {
      return res.status(400).json({ error: "You can't suspend your own account" });
    }
    if (suspend && user.role === "admin" && !(await otherAdminExists(user.organization_id, user.id))) {
      return res.status(400).json({ error: "An organization needs at least one admin" });
    }
    await query("UPDATE users SET suspended_at = $1 WHERE id = $2", [
      suspend ? new Date() : null,
      user.id,
    ]);
    audit(req, suspend ? "user.suspend" : "user.restore", {
      entityType: "user",
      entityId: user.id,
      details: { name: user.name },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Permanent removal. A teacher's courses (and everything under them) would
// cascade away, so that path is refused until the courses are gone — suspension
// is the reversible tool for "this person should lose access".
router.delete("/users/:id", async (req, res, next) => {
  try {
    const user = await orgUser(req, req.params.id);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.id === req.user.id) {
      return res.status(400).json({ error: "You can't delete your own account" });
    }
    if (user.role === "admin" && !(await otherAdminExists(user.organization_id, user.id))) {
      return res.status(400).json({ error: "An organization needs at least one admin" });
    }
    const owned = await query("SELECT count(*)::int AS n FROM courses WHERE teacher_id = $1", [user.id]);
    if (owned.rows[0].n > 0) {
      return res.status(409).json({
        error: "This user still teaches courses — delete or reassign those first (deleting them here would erase the courses and all their student work)",
      });
    }
    await query("DELETE FROM users WHERE id = $1", [user.id]);
    audit(req, "user.delete", {
      entityType: "user",
      entityId: user.id,
      details: { name: user.name, email: user.email, role: user.role },
    });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

// Issue a password reset on a user's behalf (the "teacher forgot their password
// on Sunday" path). Emails the link when SMTP is up; always returns it so the
// admin can hand it over directly.
router.post("/users/:id/reset-password", async (req, res, next) => {
  try {
    const user = await orgUser(req, req.params.id);
    if (!user) return res.status(404).json({ error: "User not found" });
    const token = crypto.randomBytes(32).toString("base64url");
    await query(
      `INSERT INTO password_resets (user_id, token, expires_at)
       VALUES ($1, $2, now() + interval '1 hour')`,
      [user.id, token]
    );
    const link = `${config.clientOrigin}/reset?token=${token}`;
    if (smtpEnabled()) await deliverPasswordReset(user.email, link);
    audit(req, "user.password_reset_issued", {
      entityType: "user",
      entityId: user.id,
      details: { name: user.name },
    });
    res.json({ link, emailed: smtpEnabled() });
  } catch (err) {
    next(err);
  }
});

// The organization's audit trail, newest first. `before` (an id) pages older.
router.get("/audit", async (req, res, next) => {
  try {
    const orgId = await currentOrgId(req);
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const before = Number(req.query.before) || null;
    const params = [orgId, limit];
    let where = "organization_id = $1";
    if (before) {
      params.push(before);
      where += " AND id < $3";
    }
    const { rows } = await query(
      `SELECT id, user_id, user_name, action, entity_type, entity_id, details, ip, created_at
       FROM audit_log WHERE ${where} ORDER BY id DESC LIMIT $2`,
      params
    );
    res.json({ events: rows });
  } catch (err) {
    next(err);
  }
});

router.get("/storage", async (req, res, next) => {
  try {
    const used = await orgStorageUsage(await currentOrgId(req));
    res.json({ used_bytes: used, quota_mb: config.storage.orgQuotaMb });
  } catch (err) {
    next(err);
  }
});

export default router;
