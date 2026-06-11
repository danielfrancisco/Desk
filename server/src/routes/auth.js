import { Router } from "express";
import bcrypt from "bcryptjs";
import rateLimit from "express-rate-limit";
import { query } from "../db.js";
import { signToken, requireAuth } from "../middleware/auth.js";
import { subscriptionActive } from "../middleware/subscription.js";

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
});

const USER_COLS =
  "id, name, email, role, settings, subscription_status, subscription_ends_at";

const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  settings: u.settings || {},
  subscription_active: subscriptionActive(u),
});

router.post("/register", authLimiter, async (req, res, next) => {
  try {
    const { name, email, password, role } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: "name, email and password are required" });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }
    if (role && !["student", "teacher", "admin"].includes(role)) {
      return res.status(400).json({ error: "role must be 'student', 'teacher' or 'admin'" });
    }
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, lower($2), $3, $4)
       ON CONFLICT (email) DO NOTHING
       RETURNING ${USER_COLS}`,
      [name.trim(), email.trim(), hash, role || "student"]
    );
    if (rows.length === 0) {
      return res.status(409).json({ error: "An account with that email already exists" });
    }
    const user = rows[0];
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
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
      `SELECT ${USER_COLS}, password_hash FROM users WHERE email = lower($1)`,
      [email.trim()]
    );
    const user = rows[0];
    const ok = user && (await bcrypt.compare(password, user.password_hash));
    if (!ok) return res.status(401).json({ error: "Invalid email or password" });
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

// Reads the DB (not just the JWT) so settings and subscription are fresh.
router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [
      req.user.id,
    ]);
    if (rows.length === 0) return res.status(401).json({ error: "Account not found" });
    res.json({ user: publicUser(rows[0]) });
  } catch (err) {
    next(err);
  }
});

const SETTING_KEYS = ["language"];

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
    const { rows } = await query(
      `UPDATE users SET settings = settings || $2::jsonb WHERE id = $1
       RETURNING ${USER_COLS}`,
      [req.user.id, JSON.stringify(patch)]
    );
    res.json({ user: publicUser(rows[0]) });
  } catch (err) {
    next(err);
  }
});

export default router;
