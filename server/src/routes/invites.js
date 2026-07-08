import { Router } from "express";
import crypto from "node:crypto";
import config, { smtpEnabled } from "../config.js";
import { query } from "../db.js";
import { requireAuth, requireAdmin } from "../middleware/auth.js";
import { deliverInvite } from "../mail.js";
import { audit } from "../audit.js";

const router = Router();

const INVITE_ROLES = ["student", "teacher"];
const INVITE_TTL_DAYS = 7;

// --- helpers shared with the registration route ---

// A valid invite is unused and unexpired. Returns { id, role, organization_id }
// or null.
export async function findValidInvite(token) {
  if (!token) return null;
  const { rows } = await query(
    "SELECT id, role, organization_id FROM invites WHERE token = $1 AND used_at IS NULL AND expires_at > now()",
    [token]
  );
  return rows[0] || null;
}

// Consume an invite once the invited user exists. The used_at guard makes it
// single-use even if two requests race.
export async function markInviteUsed(id, userId) {
  await query("UPDATE invites SET used_at = now(), used_by = $2 WHERE id = $1 AND used_at IS NULL", [
    id,
    userId,
  ]);
}

// --- routes (mounted at /api/invites) ---

// Public: the sign-up form checks a link before showing the form, so it can say
// "joining as a teacher" and fail early on a dead link. Reveals only the role.
router.get("/:token", async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT i.role, o.name AS organization_name
       FROM invites i JOIN organizations o ON o.id = i.organization_id
       WHERE i.token = $1 AND i.used_at IS NULL AND i.expires_at > now()`,
      [req.params.token]
    );
    if (!rows.length) return res.status(404).json({ error: "This invite link is invalid or has expired" });
    res.json({ valid: true, role: rows[0].role, organization: rows[0].organization_name });
  } catch (err) {
    next(err);
  }
});

// Admin: generate an invite link for a student or teacher in their org.
router.post("/", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const role = INVITE_ROLES.includes(req.body?.role) ? req.body.role : "student";
    // At most one active (pending, unexpired) invite per role in an org — an
    // admin keeps a single live student link and a single teacher link, no more.
    const existing = await query(
      `SELECT 1 FROM invites
       WHERE role = $1 AND used_at IS NULL AND expires_at > now()
         AND organization_id = (SELECT organization_id FROM users WHERE id = $2)`,
      [role, req.user.id]
    );
    if (existing.rows.length) {
      return res.status(409).json({
        error: "There's already an active invite for that role — revoke it to make a new one.",
      });
    }
    const token = crypto.randomBytes(24).toString("base64url");
    // organization_id is derived from the admin's own row — an admin can only
    // ever invite into their own organization.
    const { rows } = await query(
      `INSERT INTO invites (token, role, created_by, organization_id, expires_at)
       VALUES ($1, $2, $3, (SELECT organization_id FROM users WHERE id = $3),
               now() + ($4 || ' days')::interval)
       RETURNING id, token, role, expires_at`,
      [token, role, req.user.id, String(INVITE_TTL_DAYS)]
    );
    audit(req, "invite.create", {
      entityType: "invite",
      entityId: rows[0].id,
      details: { role },
    });
    // Optionally deliver the link by email (needs SMTP; otherwise the admin
    // copies the link from the UI as before).
    const email = String(req.body?.email || "").trim();
    let emailed = false;
    if (email && smtpEnabled()) {
      const org = await query(
        "SELECT name FROM organizations WHERE id = (SELECT organization_id FROM users WHERE id = $1)",
        [req.user.id]
      );
      await deliverInvite(email, {
        link: `${config.clientOrigin}/register?invite=${rows[0].token}`,
        role,
        orgName: org.rows[0]?.name || "your school",
      });
      emailed = true;
    }
    res.status(201).json({ invite: rows[0], emailed });
  } catch (err) {
    next(err);
  }
});

// Admin: list pending (unused, unexpired) invites in their organization.
router.get("/", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, token, role, expires_at, created_at FROM invites
       WHERE used_at IS NULL AND expires_at > now()
         AND organization_id = (SELECT organization_id FROM users WHERE id = $1)
       ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json({ invites: rows });
  } catch (err) {
    next(err);
  }
});

// Admin: revoke a pending invite (only within their own organization).
router.delete("/:id", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    await query(
      `DELETE FROM invites WHERE id = $1 AND used_at IS NULL
         AND organization_id = (SELECT organization_id FROM users WHERE id = $2)`,
      [Number(req.params.id), req.user.id]
    );
    audit(req, "invite.revoke", { entityType: "invite", entityId: Number(req.params.id) });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
