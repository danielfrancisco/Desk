import { query } from "../db.js";
import { currentOrgId } from "./auth.js";

// Access is org-level and strictly time-boxed: the organization (school or
// college) has access until subscription_ends_at — a trial, a demo pass, or
// the period covered by the last paid Stripe invoice. There is no open-ended
// "active" state, so a missed renewal webhook fails closed, not open.
export const subscriptionActive = (org) =>
  org?.subscription_ends_at != null && new Date(org.subscription_ends_at) > new Date();

export async function getOrgSubscription(orgId) {
  if (orgId == null) return null;
  const { rows } = await query(
    `SELECT id, name, subscription_status, subscription_ends_at,
            stripe_customer_id, stripe_subscription_id
     FROM organizations WHERE id = $1`,
    [orgId]
  );
  return rows[0] || null;
}

// Whether a user may use the app: their organization's subscription (or trial)
// must be current. Applies to every role — an admin whose org has lapsed is
// routed to the billing page by the client, which is exactly where they renew.
export const hasAccess = (user) =>
  user?.org_subscription_ends_at != null && new Date(user.org_subscription_ends_at) > new Date();

// Must run after requireAuth. Reads the DB (not the JWT) so a renewal or
// expiry mid-session takes effect immediately.
export async function requireSubscription(req, res, next) {
  try {
    const org = await getOrgSubscription(await currentOrgId(req));
    if (!subscriptionActive(org)) {
      return res.status(402).json({
        error: "Your organization's subscription is not active",
        code: "SUBSCRIPTION_REQUIRED",
      });
    }
    next();
  } catch (err) {
    next(err);
  }
}
