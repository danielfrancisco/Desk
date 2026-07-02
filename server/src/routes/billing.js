import { Router } from "express";
import Stripe from "stripe";
import config, { stripeEnabled } from "../config.js";
import { query } from "../db.js";
import { requireAuth, requireAdmin } from "../middleware/auth.js";
import { getSubscription, subscriptionActive } from "../middleware/subscription.js";

const router = Router();

let stripeClient = null;
const stripe = () => {
  if (!stripeClient) stripeClient = new Stripe(config.billing.stripeSecretKey);
  return stripeClient;
};

router.get("/status", requireAuth, async (req, res, next) => {
  try {
    const sub = await getSubscription(req.user.id);
    res.json({
      active: Boolean(sub && subscriptionActive(sub)),
      status: sub?.subscription_status || "none",
      ends_at: sub?.subscription_ends_at || null,
      price_usd: config.billing.priceUsd,
      stripe: stripeEnabled(),
    });
  } catch (err) {
    next(err);
  }
});

// With Stripe configured this returns a hosted Checkout URL; without it the
// subscription activates immediately for 30 days (demo mode, no payment).
router.post("/checkout", requireAuth, async (req, res, next) => {
  try {
    const sub = await getSubscription(req.user.id);
    if (sub && subscriptionActive(sub)) {
      return res.status(409).json({ error: "You already have an active subscription" });
    }

    if (!stripeEnabled()) {
      await query(
        `UPDATE users SET subscription_status = 'active',
                          subscription_ends_at = now() + interval '30 days'
         WHERE id = $1`,
        [req.user.id]
      );
      return res.json({ activated: true });
    }

    const session = await stripe().checkout.sessions.create({
      mode: "subscription",
      // Price the subscription inline from config so the charge follows
      // priceUsd — no pre-created Stripe Price to keep in sync.
      line_items: [
        {
          price_data: {
            currency: config.billing.currency,
            unit_amount: Math.round(config.billing.priceUsd * 100),
            recurring: { interval: "month" },
            product_data: { name: "Desk subscription" },
          },
          quantity: 1,
        },
      ],
      customer_email: req.user.email,
      client_reference_id: String(req.user.id),
      success_url: `${config.clientOrigin}/subscribe?success=1`,
      cancel_url: `${config.clientOrigin}/subscribe?canceled=1`,
    });
    res.json({ url: session.url });
  } catch (err) {
    next(err);
  }
});

// Only an admin may cancel the subscription (teachers/students cannot).
router.post("/cancel", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const sub = await getSubscription(req.user.id);
    if (!sub || !subscriptionActive(sub)) {
      return res.status(409).json({ error: "No active subscription to cancel" });
    }
    if (stripeEnabled() && sub.stripe_subscription_id) {
      await stripe().subscriptions.update(sub.stripe_subscription_id, {
        cancel_at_period_end: true,
      });
    }
    // Access continues until subscription_ends_at, then the paywall returns.
    await query(
      `UPDATE users SET subscription_status = 'canceled',
                        subscription_ends_at = COALESCE(subscription_ends_at, now() + interval '30 days')
       WHERE id = $1`,
      [req.user.id]
    );
    res.json({ canceled: true });
  } catch (err) {
    next(err);
  }
});

// Mounted with express.raw() in index.js — Stripe signs the raw body.
export async function stripeWebhook(req, res) {
  if (!stripeEnabled()) return res.status(404).end();
  let event;
  try {
    event = config.billing.stripeWebhookSecret
      ? stripe().webhooks.constructEvent(
          req.body,
          req.headers["stripe-signature"],
          config.billing.stripeWebhookSecret
        )
      : JSON.parse(req.body);
  } catch (err) {
    console.error("Stripe webhook verification failed:", err.message);
    return res.status(400).json({ error: "Invalid webhook payload" });
  }

  try {
    if (event.type === "checkout.session.completed") {
      const s = event.data.object;
      await query(
        `UPDATE users SET subscription_status = 'active',
                          subscription_ends_at = NULL,
                          stripe_customer_id = $2,
                          stripe_subscription_id = $3
         WHERE id = $1`,
        [Number(s.client_reference_id), s.customer, s.subscription]
      );
    } else if (event.type === "customer.subscription.deleted") {
      const s = event.data.object;
      await query(
        `UPDATE users SET subscription_status = 'canceled',
                          subscription_ends_at = now()
         WHERE stripe_subscription_id = $1`,
        [s.id]
      );
    }
    res.json({ received: true });
  } catch (err) {
    console.error("Stripe webhook handling failed:", err);
    res.status(500).json({ error: "Webhook handling failed" });
  }
}

export default router;
