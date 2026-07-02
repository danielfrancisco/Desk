import jwt from "jsonwebtoken";
import config from "../config.js";
import { query } from "../db.js";

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, name: user.name, email: user.email, org: user.organization_id },
    config.jwtSecret,
    { expiresIn: "7d" }
  );
}

const userFromPayload = (payload) => ({
  id: payload.sub,
  role: payload.role,
  name: payload.name,
  email: payload.email,
  organization_id: payload.org ?? null,
});

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Authentication required" });
  try {
    req.user = userFromPayload(jwt.verify(token, config.jwtSecret));
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

// Like requireAuth but never rejects: populates req.user when a valid token is
// present, otherwise leaves it undefined. For endpoints that are public but
// tailor their response to the caller when signed in (e.g. per-org branding).
export function optionalAuth(req, _res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (token) {
    try {
      req.user = userFromPayload(jwt.verify(token, config.jwtSecret));
    } catch {
      /* ignore a bad/expired token — treat as anonymous */
    }
  }
  next();
}

// The signed-in user's organization. Prefers the JWT claim; falls back to a DB
// lookup so tokens issued before multi-tenancy (no `org` claim) still resolve.
export async function currentOrgId(req) {
  if (!req.user) return null;
  if (req.user.organization_id != null) return req.user.organization_id;
  const { rows } = await query("SELECT organization_id FROM users WHERE id = $1", [req.user.id]);
  return rows[0]?.organization_id ?? null;
}

export function requireTeacher(req, res, next) {
  if (req.user?.role !== "teacher") {
    return res.status(403).json({ error: "Teacher role required" });
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ error: "Admin role required" });
  }
  next();
}
