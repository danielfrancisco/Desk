import { query } from "../db.js";

// A user has access while their subscription is active with no end date
// (demo mode / Stripe auto-renew) or until a set end date passes
// (canceled-but-paid period, demo 30-day pass).
export const subscriptionActive = (u) =>
  (u.subscription_status === "active" && u.subscription_ends_at == null) ||
  (u.subscription_ends_at != null && new Date(u.subscription_ends_at) > new Date());

export async function getSubscription(userId) {
  const { rows } = await query(
    "SELECT subscription_status, subscription_ends_at, stripe_customer_id, stripe_subscription_id FROM users WHERE id = $1",
    [userId]
  );
  return rows[0] || null;
}

// Must run after requireAuth. Reads the DB (not the JWT) so a subscription
// bought or expired mid-session takes effect immediately.
export async function requireSubscription(req, res, next) {
  try {
    const sub = await getSubscription(req.user.id);
    if (!sub || !subscriptionActive(sub)) {
      return res.status(402).json({
        error: "An active subscription is required",
        code: "SUBSCRIPTION_REQUIRED",
      });
    }
    next();
  } catch (err) {
    next(err);
  }
}
