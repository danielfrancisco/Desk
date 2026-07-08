import express from "express";
import helmet from "helmet";
import cors from "cors";
import config, { aiEnabled, googleDriveEnabled, stripeEnabled, validateConfig } from "./config.js";
import { migrate, waitForDb } from "./db.js";
import { backfillTenancy, backfillOrgBilling } from "./tenancy.js";
import { seedIfEmpty } from "./seed.js";
import { backfillSearchIndex } from "./search.js";
import authRoutes from "./routes/auth.js";
import courseRoutes from "./routes/courses.js";
import assignmentRoutes, { courseAssignments } from "./routes/assignments.js";
import submissionRoutes, { assignmentSubmissions } from "./routes/submissions.js";
import fileRoutes, { courseFiles } from "./routes/files.js";
import { courseAnnouncements } from "./routes/announcements.js";
import meetingRoutes, { courseMeetings } from "./routes/meetings.js";
import cloudRoutes from "./routes/cloud.js";
import notificationRoutes from "./routes/notifications.js";
import meRoutes from "./routes/me.js";
import billingRoutes, { stripeWebhook } from "./routes/billing.js";
import brandingRoutes from "./routes/branding.js";
import inviteRoutes from "./routes/invites.js";
import adminRoutes from "./routes/admin.js";
import { requireCapability } from "./capabilities.js";
import aiRoutes from "./ai/index.js";
import { requireAuth } from "./middleware/auth.js";
import { requireSubscription } from "./middleware/subscription.js";

const app = express();
app.set("trust proxy", 1); // behind nginx in docker

app.use(helmet());
app.use(cors({ origin: config.clientOrigin }));

// Stripe signs the raw body, so the webhook is mounted before express.json().
app.post("/api/billing/webhook", express.raw({ type: "application/json" }), stripeWebhook);

app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => res.json({ ok: true, ai: aiEnabled() }));

app.use("/api/auth", authRoutes);
app.use("/api/billing", billingRoutes);
app.use("/api/branding", brandingRoutes); // public read; admin-only writes
app.use("/api/invites", inviteRoutes); // public token check; admin-only management
app.use("/api/admin", adminRoutes); // admin-only: user management + audit trail

// Everything below the paywall: platform features need an active subscription.
const paywalled = [requireAuth, requireSubscription];
app.use("/api/courses", paywalled, courseRoutes);
app.use("/api/courses/:courseId/assignments", paywalled, courseAssignments);
app.use("/api/courses/:courseId/files", paywalled, courseFiles);
app.use("/api/courses/:courseId/announcements", paywalled, courseAnnouncements);
// Meetings carry the capability guard: today every institution type has them,
// but the mount shows the pattern every profile-gated module must follow.
app.use("/api/courses/:courseId/meetings", paywalled, requireCapability("meetings"), courseMeetings);
app.use("/api/assignments", paywalled, assignmentRoutes);
app.use("/api/meetings", paywalled, requireCapability("meetings"), meetingRoutes);
app.use("/api/assignments/:assignmentId/submissions", paywalled, assignmentSubmissions);
app.use("/api/submissions", paywalled, submissionRoutes);
app.use("/api/files", paywalled, fileRoutes);
app.use("/api/ai/chat", paywalled); // /api/ai/status stays open for the client
app.use("/api/ai", aiRoutes);
// Cloud connectors guard per-route (the OAuth callback must stay public).
app.use("/api/cloud", cloudRoutes);
app.use("/api/notifications", paywalled, notificationRoutes);
// /api/me guards per-route: the photo GET is public (served to <img>), the rest
// require auth + subscription.
app.use("/api/me", meRoutes);

app.use((_req, res) => res.status(404).json({ error: "Not found" }));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err?.name === "MulterError" || err?.status === 400) {
    return res.status(400).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

async function main() {
  validateConfig();
  await waitForDb();
  await migrate();
  await backfillTenancy();
  await backfillOrgBilling();
  if (config.seedDemoData) await seedIfEmpty();
  app.listen(config.port, () => {
    console.log(`Desk API listening on :${config.port}`);
    console.log(`AI features: ${aiEnabled() ? `enabled (${config.ai.model})` : "disabled (no ANTHROPIC_API_KEY)"}`);
    console.log(`Billing: ${stripeEnabled() ? "Stripe" : "demo mode (no real payments)"}`);
    console.log(`Google Drive: ${googleDriveEnabled() ? "enabled" : "disabled (no GOOGLE_CLIENT_ID/SECRET)"}`);
  });
  // Index anything not yet indexed (one-time, idempotent) without blocking boot.
  backfillSearchIndex();
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});

// Last-resort crash handling: log the real error, then exit non-zero so the
// container restart policy brings the server back in a known-good state
// (continuing after an uncaught throw risks corrupt in-process state).
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection:", reason);
  process.exit(1);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
  process.exit(1);
});
