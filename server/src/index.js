import express from "express";
import helmet from "helmet";
import cors from "cors";
import config, { aiEnabled } from "./config.js";
import { migrate, waitForDb } from "./db.js";
import { seedIfEmpty } from "./seed.js";
import authRoutes from "./routes/auth.js";
import courseRoutes from "./routes/courses.js";
import assignmentRoutes, { courseAssignments } from "./routes/assignments.js";
import submissionRoutes, { assignmentSubmissions } from "./routes/submissions.js";
import fileRoutes, { courseFiles } from "./routes/files.js";
import { courseAnnouncements } from "./routes/announcements.js";
import aiRoutes from "./ai/index.js";

const app = express();
app.set("trust proxy", 1); // behind nginx in docker

app.use(helmet());
app.use(cors({ origin: config.clientOrigin }));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => res.json({ ok: true, ai: aiEnabled() }));

app.use("/api/auth", authRoutes);
app.use("/api/courses", courseRoutes);
app.use("/api/courses/:courseId/assignments", courseAssignments);
app.use("/api/courses/:courseId/files", courseFiles);
app.use("/api/courses/:courseId/announcements", courseAnnouncements);
app.use("/api/assignments", assignmentRoutes);
app.use("/api/assignments/:assignmentId/submissions", assignmentSubmissions);
app.use("/api/submissions", submissionRoutes);
app.use("/api/files", fileRoutes);
app.use("/api/ai", aiRoutes);

app.use((_req, res) => res.status(404).json({ error: "Not found" }));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err?.name === "MulterError") {
    return res.status(400).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

async function main() {
  await waitForDb();
  await migrate();
  if (config.seedDemoData) await seedIfEmpty();
  app.listen(config.port, () => {
    console.log(`Desk API listening on :${config.port}`);
    console.log(`AI features: ${aiEnabled() ? `enabled (${config.ai.model})` : "disabled (no ANTHROPIC_API_KEY)"}`);
  });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
