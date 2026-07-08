import { Router } from "express";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import rateLimit from "express-rate-limit";
import config from "../config.js";
import { query, withTransaction } from "../db.js";
import { signToken, requireAuth } from "../middleware/auth.js";
import { hasAccess } from "../middleware/subscription.js";
import { findValidInvite, markInviteUsed } from "./invites.js";
import { deliverPasswordReset } from "../mail.js";
import { audit } from "../audit.js";

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
});

// The user plus their organization, in the shape every auth response uses.
async function fetchUser(id) {
  const { rows } = await query(
    `SELECT u.id, u.name, u.email, u.role, u.settings, u.avatar_stored_name, u.token_version,
            u.organization_id, o.name AS organization_name,
            o.subscription_status AS org_subscription_status,
            o.subscription_ends_at AS org_subscription_ends_at
     FROM users u JOIN organizations o ON o.id = u.organization_id
     WHERE u.id = $1`,
    [id]
  );
  return rows[0] || null;
}

const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  settings: u.settings || {},
  subscription_active: hasAccess(u),
  // Cache-busted by the stored filename (a fresh UUID on each upload).
  avatar: u.avatar_stored_name
    ? `/api/me/photo?user=${u.id}&v=${encodeURIComponent(u.avatar_stored_name)}`
    : null,
  organization: {
    id: u.organization_id,
    name: u.organization_name,
    subscription_status: u.org_subscription_status,
    subscription_ends_at: u.org_subscription_ends_at,
  },
});

const respondWithUser = async (res, userId, status = 200) => {
  const user = await fetchUser(userId);
  res.status(status).json({ token: signToken(user), user: publicUser(user) });
};

// Inserts a user into an existing organization. Returns the new id, or null if
// the email is already taken (the unique constraint short-circuits the insert).
async function createUser({ name, email, hash, role, organizationId }, db = query) {
  const { rows } = await db(
    `INSERT INTO users (name, email, password_hash, role, organization_id)
     VALUES ($1, lower($2), $3, $4, $5)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    [name.trim(), email.trim(), hash, role, organizationId]
  );
  return rows[0]?.id || null;
}

const newJoinCode = () => crypto.randomBytes(4).toString("hex").toUpperCase();

// Creates a brand-new organization and its first admin (the owner) atomically —
// if the email is taken, the whole thing rolls back so no empty org is left.
async function createOrgWithOwner({ orgName, name, email, hash }) {
  return withTransaction(async (client) => {
    const db = (text, params) => client.query(text, params);
    // A new organization starts on a full free trial, so the admin lands
    // straight in the product; billing lives on their admin console.
    const { rows } = await db(
      `INSERT INTO organizations (name, join_code, subscription_status, subscription_ends_at)
       VALUES ($1, $2, 'trialing', now() + ($3 || ' days')::interval) RETURNING id`,
      [orgName, newJoinCode(), String(config.billing.trialDays)]
    );
    const userId = await createUser(
      { name, email, hash, role: "admin", organizationId: rows[0].id },
      db
    );
    if (!userId) {
      const err = new Error("An account with that email already exists");
      err.code = "EMAIL_TAKEN";
      throw err;
    }
    return userId;
  });
}

router.post("/register", authLimiter, async (req, res, next) => {
  try {
    const { name, email, password, invite, orgName } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: "name, email and password are required" });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }
    const hash = await bcrypt.hash(password, 10);

    // Two ways to register, and the registrant never freely picks their role:
    //   • invite link       → the invited role (student/teacher), in the inviter's org
    //   • organization name  → creates a new org and makes you its admin (owner)
    let userId;
    if (invite) {
      const inviteRow = await findValidInvite(invite);
      if (!inviteRow) {
        return res.status(400).json({ error: "This invite link is invalid or has expired" });
      }
      userId = await createUser({
        name,
        email,
        hash,
        role: inviteRow.role,
        organizationId: inviteRow.organization_id,
      });
      if (!userId) {
        return res.status(409).json({ error: "An account with that email already exists" });
      }
      await markInviteUsed(inviteRow.id, userId);
    } else if (orgName?.trim()) {
      try {
        userId = await createOrgWithOwner({ orgName: orgName.trim(), name, email, hash });
      } catch (err) {
        if (err.code === "EMAIL_TAKEN") return res.status(409).json({ error: err.message });
        throw err;
      }
    } else {
      return res.status(400).json({
        error: "Provide an invite link, or an organization name to create a new organization.",
      });
    }

    const created = await fetchUser(userId);
    audit(req, orgName?.trim() ? "org.create" : "user.register", {
      user: created,
      details: { role: created.role, ...(orgName?.trim() ? { org_name: orgName.trim() } : {}) },
    });
    await respondWithUser(res, userId, 201);
  } catch (err) {
    next(err);
  }
});

router.post("/login", authLimiter, async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: "email and password are required" });
    }
    const { rows } = await query(
      "SELECT id, name, organization_id, password_hash, suspended_at FROM users WHERE email = lower($1)",
      [email.trim()]
    );
    const row = rows[0];
    const ok = row && (await bcrypt.compare(password, row.password_hash));
    if (!ok) {
      // Failed attempts are auditable (when the email maps to a real account)
      // so an admin can spot someone hammering a user's password.
      if (row) {
        audit(req, "auth.login_failed", {
          user: { id: row.id, name: row.name, organization_id: row.organization_id },
        });
      }
      return res.status(401).json({ error: "Invalid email or password" });
    }
    if (row.suspended_at) {
      return res.status(403).json({ error: "This account has been suspended by your administrator" });
    }
    audit(req, "auth.login", {
      user: { id: row.id, name: row.name, organization_id: row.organization_id },
    });
    await respondWithUser(res, row.id);
  } catch (err) {
    next(err);
  }
});

const RESET_TTL_MINUTES = 60;

// Request a password reset link. Always returns a generic 200 (even for an
// unknown email) so the endpoint can't be used to probe which emails exist.
router.post("/forgot", authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (email) {
      const { rows } = await query("SELECT id FROM users WHERE email = $1", [email]);
      if (rows.length) {
        const token = crypto.randomBytes(32).toString("base64url");
        await query(
          `INSERT INTO password_resets (user_id, token, expires_at)
           VALUES ($1, $2, now() + ($3 || ' minutes')::interval)`,
          [rows[0].id, token, String(RESET_TTL_MINUTES)]
        );
        await deliverPasswordReset(email, `${config.clientOrigin}/reset?token=${token}`);
      }
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Complete a reset: consume a valid token and set the new password, then log the
// user straight in. The guarded UPDATE makes the token strictly single-use.
router.post("/reset", authLimiter, async (req, res, next) => {
  try {
    const { token, password } = req.body || {};
    if (!token || !password) {
      return res.status(400).json({ error: "token and password are required" });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }
    const consumed = await query(
      `UPDATE password_resets SET used_at = now()
       WHERE token = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING user_id`,
      [token]
    );
    if (!consumed.rows.length) {
      return res.status(400).json({ error: "This reset link is invalid or has expired" });
    }
    const hash = await bcrypt.hash(password, 10);
    // Bumping token_version signs out every existing session — whoever holds a
    // stolen token loses it the moment the real owner resets the password.
    await query(
      "UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2",
      [hash, consumed.rows[0].user_id]
    );
    const resetUser = await fetchUser(consumed.rows[0].user_id);
    audit(req, "auth.password_reset", { user: resetUser });
    await respondWithUser(res, consumed.rows[0].user_id);
  } catch (err) {
    next(err);
  }
});

// Change password while signed in — verifies the current password first.
router.post("/change-password", requireAuth, async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body || {};
    if (!current_password || !new_password) {
      return res.status(400).json({ error: "current_password and new_password are required" });
    }
    if (new_password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }
    const { rows } = await query("SELECT password_hash FROM users WHERE id = $1", [req.user.id]);
    const ok = rows.length && (await bcrypt.compare(current_password, rows[0].password_hash));
    if (!ok) return res.status(401).json({ error: "Current password is incorrect" });
    const hash = await bcrypt.hash(new_password, 10);
    // Bump token_version to revoke all sessions, then hand this one a fresh
    // token so the user who made the change stays signed in.
    await query(
      "UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2",
      [hash, req.user.id]
    );
    audit(req, "auth.password_change");
    await respondWithUser(res, req.user.id);
  } catch (err) {
    next(err);
  }
});

// "Log out everywhere": bump token_version so every outstanding token for this
// account — including the one making this request — stops working.
router.post("/logout-all", requireAuth, async (req, res, next) => {
  try {
    await query("UPDATE users SET token_version = token_version + 1 WHERE id = $1", [req.user.id]);
    audit(req, "auth.logout_all");
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Reads the DB (not just the JWT) so settings and subscription are fresh.
router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const user = await fetchUser(req.user.id);
    if (!user) return res.status(401).json({ error: "Account not found" });
    res.json({ user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

const SETTING_KEYS = ["language", "theme"];

router.patch("/settings", requireAuth, async (req, res, next) => {
  try {
    const patch = {};
    for (const key of SETTING_KEYS) {
      const v = req.body?.[key];
      if (v !== undefined) {
        if (typeof v !== "string" || v.length > 32) {
          return res.status(400).json({ error: `Invalid value for ${key}` });
        }
        patch[key] = v;
      }
    }
    await query(
      "UPDATE users SET settings = settings || $2::jsonb WHERE id = $1",
      [req.user.id, JSON.stringify(patch)]
    );
    res.json({ user: publicUser(await fetchUser(req.user.id)) });
  } catch (err) {
    next(err);
  }
});

export default router;
