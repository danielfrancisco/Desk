import { Router } from "express";
import Stripe from "stripe";
import config, { stripeEnabled } from "../config.js";
import { query } from "../db.js";
import { requireAuth, requireAdmin, currentOrgId } from "../middleware/auth.js";
import { getOrgSubscription, subscriptionActive } from "../middleware/subscription.js";
import { audit } from "../audit.js";

const router = Router();

let stripeClient = null;
const stripe = () => {
  if (!stripeClient) stripeClient = new Stripe(config.billing.stripeSecretKey);
  return stripeClient;
};

// The number of paid seats = students in the organization (teachers and
// admins are free). Never below 1 so a brand-new org can still check out.
async function orgSeatCount(orgId) {
  const { rows } = await query(
    "SELECT count(*)::int AS n FROM users WHERE organization_id = $1 AND role = 'student'",
    [orgId]
  );
  return Math.max(1, rows[0].n);
}

// Stripe moved some fields between API versions; read both shapes so an SDK
// upgrade can't silently break renewals.
const subPeriodEnd = (sub) =>
  sub?.current_period_end ?? sub?.items?.data?.[0]?.current_period_end ?? null;
const invoiceSubId = (invoice) =>
  invoice?.subscription ?? invoice?.parent?.subscription_details?.subscription ?? null;

async function setOrgSubscription(orgId, fields) {
  const sets = [];
  const params = [orgId];
  for (const [col, val] of Object.entries(fields)) {
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  }
  await query(`UPDATE organizations SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`, params);
}

router.get("/status", requireAuth, async (req, res, next) => {
  try {
    const orgId = await currentOrgId(req);
    const org = await getOrgSubscription(orgId);
    const seats = req.user.role === "admin" ? await orgSeatCount(orgId) : undefined;
    res.json({
      active: subscriptionActive(org),
      status: org?.subscription_status || "none",
      ends_at: org?.subscription_ends_at || null,
      price_usd: config.billing.priceUsd,
      stripe: stripeEnabled(),
      seats,
    });
  } catch (err) {
    next(err);
  }
});

// Admin-only: the organization subscribes (per student seat). With Stripe
// configured this returns a hosted Checkout URL; in demo mode the org gets a
// free 30-day pass immediately.
router.post("/checkout", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const orgId = await currentOrgId(req);
    const org = await getOrgSubscription(orgId);
    if (!org) return res.status(400).json({ error: "No organization found" });
    if (subscriptionActive(org) && org.subscription_status === "active") {
      return res.status(409).json({ error: "The organization already has an active subscription" });
    }

    if (!stripeEnabled()) {
      await setOrgSubscription(orgId, {
        subscription_status: "active",
        subscription_ends_at: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      });
      audit(req, "billing.demo_activate", { details: { days: 30 } });
      return res.json({ activated: true });
    }

    const quantity = await orgSeatCount(orgId);
    const session = await stripe().checkout.sessions.create({
      mode: "subscription",
      // Priced inline from config so the charge follows priceUsd — no
      // pre-created Stripe Price to keep in sync.
      line_items: [
        {
          price_data: {
            currency: config.billing.currency,
            unit_amount: Math.round(config.billing.priceUsd * 100),
            recurring: { interval: "month" },
            product_data: { name: "Desk — per student seat" },
          },
          quantity,
        },
      ],
      ...(org.stripe_customer_id
        ? { customer: org.stripe_customer_id }
        : { customer_email: req.user.email }),
      client_reference_id: String(orgId),
      success_url: `${config.clientOrigin}/subscribe?success=1`,
      cancel_url: `${config.clientOrigin}/subscribe?canceled=1`,
    });
    audit(req, "billing.checkout_started", { details: { seats: quantity } });
    res.json({ url: session.url, seats: quantity });
  } catch (err) {
    next(err);
  }
});

// Admin-only: cancel the organization's subscription at period end. Access
// continues until subscription_ends_at, then the paywall returns.
router.post("/cancel", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const orgId = await currentOrgId(req);
    const org = await getOrgSubscription(orgId);
    if (!subscriptionActive(org)) {
      return res.status(409).json({ error: "No active subscription to cancel" });
    }
    if (stripeEnabled() && org.stripe_subscription_id) {
      await stripe().subscriptions.update(org.stripe_subscription_id, {
        cancel_at_period_end: true,
      });
    }
    await setOrgSubscription(orgId, { subscription_status: "canceled" });
    audit(req, "billing.cancel", { details: { ends_at: org.subscription_ends_at } });
    res.json({ canceled: true, ends_at: org.subscription_ends_at });
  } catch (err) {
    next(err);
  }
});

// Admin-only: true up the Stripe seat quantity to the current student count
// (e.g. after enrollment week). Prorations are handled by Stripe.
router.post("/sync-seats", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const orgId = await currentOrgId(req);
    const org = await getOrgSubscription(orgId);
    if (!stripeEnabled() || !org?.stripe_subscription_id) {
      return res.status(400).json({ error: "No Stripe subscription to sync" });
    }
    const seats = await orgSeatCount(orgId);
    const sub = await stripe().subscriptions.retrieve(org.stripe_subscription_id);
    const item = sub.items.data[0];
    if (item.quantity !== seats) {
      await stripe().subscriptions.update(org.stripe_subscription_id, {
        items: [{ id: item.id, quantity: seats }],
        proration_behavior: "create_prorations",
      });
    }
    res.json({ seats });
  } catch (err) {
    next(err);
  }
});

// Mounted with express.raw() in index.js — Stripe signs the raw body. The
// webhook secret is mandatory whenever Stripe is enabled (enforced at boot),
// so an unsigned payload is always rejected.
export async function stripeWebhook(req, res) {
  if (!stripeEnabled()) return res.status(404).end();
  let event;
  try {
    event = stripe().webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      config.billing.stripeWebhookSecret
    );
  } catch (err) {
    console.error("Stripe webhook verification failed:", err.message);
    return res.status(400).json({ error: "Invalid webhook signature" });
  }

  try {
    if (event.type === "checkout.session.completed") {
      const s = event.data.object;
      // Async payment methods complete later; invoice.paid covers those.
      if (s.payment_status === "paid" && s.subscription) {
        const sub = await stripe().subscriptions.retrieve(s.subscription);
        const end = subPeriodEnd(sub);
        await setOrgSubscription(Number(s.client_reference_id), {
          subscription_status: "active",
          subscription_ends_at: end ? new Date(end * 1000) : null,
          stripe_customer_id: s.customer,
          stripe_subscription_id: s.subscription,
        });
        audit(null, "billing.subscription_activated", {
          orgId: Number(s.client_reference_id),
          details: { ends_at: end ? new Date(end * 1000) : null },
        });
      }
    } else if (event.type === "invoice.paid") {
      // Each paid invoice extends access to the end of the period it covers.
      const subId = invoiceSubId(event.data.object);
      if (subId) {
        const sub = await stripe().subscriptions.retrieve(subId);
        const end = subPeriodEnd(sub);
        if (end) {
          await query(
            `UPDATE organizations SET subscription_status = 'active',
                    subscription_ends_at = $2, updated_at = now()
             WHERE stripe_subscription_id = $1`,
            [subId, new Date(end * 1000)]
          );
        }
      }
    } else if (event.type === "invoice.payment_failed") {
      // Access simply runs out at subscription_ends_at unless a retry succeeds.
      const subId = invoiceSubId(event.data.object);
      if (subId) {
        await query(
          `UPDATE organizations SET subscription_status = 'past_due', updated_at = now()
           WHERE stripe_subscription_id = $1`,
          [subId]
        );
      }
    } else if (event.type === "customer.subscription.updated") {
      const sub = event.data.object;
      const end = subPeriodEnd(sub);
      const status = sub.cancel_at_period_end
        ? "canceled"
        : sub.status === "active" || sub.status === "trialing"
          ? "active"
          : sub.status;
      await query(
        `UPDATE organizations SET subscription_status = $2,
                subscription_ends_at = COALESCE($3, subscription_ends_at), updated_at = now()
         WHERE stripe_subscription_id = $1`,
        [sub.id, status, end ? new Date(end * 1000) : null]
      );
    } else if (event.type === "customer.subscription.deleted") {
      await query(
        `UPDATE organizations SET subscription_status = 'canceled',
                subscription_ends_at = LEAST(subscription_ends_at, now()), updated_at = now()
         WHERE stripe_subscription_id = $1`,
        [event.data.object.id]
      );
    }
    res.json({ received: true });
  } catch (err) {
    console.error("Stripe webhook handling failed:", err);
    res.status(500).json({ error: "Webhook handling failed" });
  }
}

export default router;
