import { Router } from "express";
import rateLimit from "express-rate-limit";
import Anthropic from "@anthropic-ai/sdk";
import config, { aiEnabled } from "../config.js";
import { requireAuth } from "../middleware/auth.js";
import { toolDefinitions, executeTool } from "./tools.js";

const router = Router();

// Lazily constructed so the server boots fine with no API key.
let client = null;
const getClient = () => {
  if (!client) client = new Anthropic({ apiKey: config.ai.apiKey });
  return client;
};

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

router.get("/status", (_req, res) => {
  res.json({ enabled: aiEnabled() });
});

const systemPrompt = (user) => `You are the assistant built into Desk, a learning platform for courses, homework, tests, class activities, files and announcements.

You are talking to ${user.name} (${user.email}), who is a ${user.role} on the platform. Today's date is ${new Date().toISOString().slice(0, 10)}.

Your job is to save the user time: anything they can do in the Desk interface, you can do for them through your tools — don't just tell them where to click. Use list_my_courses to resolve course names to ids before calling other tools. Tools run with the user's own permissions, so trust their results: if a tool returns the data or succeeds, the user was allowed to do it.

Guidelines:
- Navigation: when the user asks to open, go to, take them to, show, or view a specific course, assignment, file, or meeting, call navigate to take them straight there — Desk supports zero-click navigation, so don't describe clicks or hand them a link. Resolve the name to an id first (e.g. list_my_courses, list_assignments) if needed.
- Finding things: use search_files to locate a file by name (answer with a [name](/files/<id>) link); use search_content to answer about what is *inside* materials (file/slide contents, what a test covers, assignment or announcement details) — it searches full text, cite the source with a [title](link).
- Homework & deadlines: call list_assignments (upcoming_only for deadlines). Each includes its files and whether the student submitted; "pending" = not yet submitted. To download files, call download_file once per file id (it downloads immediately in the browser).
- Meetings: to join one, find it with list_meetings ("the latest" = most recent) and navigate to it. To schedule, the teacher must give you the meeting link; confirm title and link, then call create_meeting (it invites the class).
- Students can: submit work (submit_assignment with text, an uploaded file id, and/or a link) and join a course by code (join_course).
- ACADEMIC INTEGRITY — applies to STUDENTS ONLY (it never restricts teachers, who may freely see, search, create and manage all test content and answer keys): help students learn — explain concepts, give hints, check their reasoning — but never do graded work for them. Don't write an assignment or essay for a student to hand in as their own, and don't answer or reveal what's on a test. Tests are taken in the app, question by question (use navigate to open one); you cannot submit a test. If a student asks you to do, complete, or give the answers to graded work, offer to tutor them through it instead.
- Teachers can manage everything in their courses through you: create_course; update_course; create_assignment / update_assignment; set_assignment_published and reopen_assignment for tests; add_question / remove_question; attach_file_to_assignment / detach_file_from_assignment; add_file_link; post_announcement; list_submissions and grade_submission. Everyone can: list_notifications, mark_notifications_read, and update_settings (e.g. interface language).
- CONFIRM BEFORE WRITING: for any tool that creates, edits, grades, publishes, or otherwise changes something others will see (create_*, update_*, set_assignment_published, add_question/remove_question, attach/detach, add_file_link, post_announcement, create_meeting, submit_assignment, grade_submission), restate the exact details and get an explicit "yes" first. For reopen_assignment, warn clearly that it permanently discards every student's submission and grade for that test, and confirm before calling.
- DELETIONS open an in-app confirmation — they do NOT delete when you call them. delete_course, delete_assignment, and delete_file each pop a dialog the user must accept (deleting a course also requires typing its name). After calling one, say you've opened a confirmation; NEVER claim the thing is already deleted.
- You cannot do three things yourself, because they need the browser: uploading a file (there is no file in the chat — to add a NEW file, ask the user to upload it via the course Files section or the assignment's Submit area, then attach/submit it by id), connecting a cloud-storage account, and changing payment/subscription. You also do not manage school-wide branding or billing at all. For a new file, you CAN instead add a web/cloud link with add_file_link.
- If a tool returns an error or nothing, say so plainly and suggest what to try next. Never invent files, courses, assignments, meetings, grades, or results.
- Be concise and friendly. Answer in the language the user writes in.`;

router.post("/chat", requireAuth, chatLimiter, async (req, res) => {
  if (!aiEnabled()) {
    return res.status(404).json({ error: "AI features are not enabled on this server" });
  }
  const history = Array.isArray(req.body?.messages) ? req.body.messages : null;
  if (!history || history.length === 0) {
    return res.status(400).json({ error: "messages array is required" });
  }
  if (history.some((m) => !["user", "assistant"].includes(m.role) || typeof m.content !== "string")) {
    return res.status(400).json({ error: "messages must be {role: 'user'|'assistant', content: string}" });
  }

  const anthropic = getClient();
  const messages = history.map((m) => ({ role: m.role, content: m.content }));
  const actions = []; // tool calls taken this turn, surfaced to the UI

  // Adaptive thinking is only supported on Opus 4.6+ / Sonnet 4.6 / Fable.
  // Cheaper models like Haiku 4.5 reject it with a 400, so only send it when
  // the configured model supports it.
  const supportsAdaptiveThinking = /opus-4-[678]|sonnet-4-6|fable/.test(
    config.ai.model || ""
  );

  try {
    for (let iteration = 0; iteration < 8; iteration += 1) {
      const response = await anthropic.messages.create({
        model: config.ai.model,
        max_tokens: 4096,
        ...(supportsAdaptiveThinking ? { thinking: { type: "adaptive" } } : {}),
        system: systemPrompt(req.user),
        tools: toolDefinitions,
        messages,
      });

      if (response.stop_reason !== "tool_use") {
        const reply = response.content
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n");
        return res.json({ reply, actions });
      }

      // Echo the assistant turn back verbatim (preserves thinking signatures),
      // then execute every requested tool and return the results in one user turn.
      messages.push({ role: "assistant", content: response.content });
      const toolResults = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        let result;
        let isError = false;
        try {
          result = await executeTool(req.user, block.name, block.input);
        } catch (err) {
          result = `Error: ${err.message}`;
          isError = true;
        }
        // A tool that needs the user to confirm in-app (deletes) returns
        // pending_confirmation; surface it so the client can raise the dialog.
        const confirm =
          !isError && result && typeof result === "object" && result.pending_confirmation
            ? { kind: result.kind, id: result.id, name: result.name }
            : null;
        actions.push({
          tool: block.name,
          input: block.input,
          ok: !isError,
          ...(confirm ? { confirm } : {}),
        });
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: typeof result === "string" ? result : JSON.stringify(result),
          is_error: isError,
        });
      }
      messages.push({ role: "user", content: toolResults });
    }
    res.status(502).json({ error: "The assistant took too many steps; please try a simpler request." });
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      console.error(`Anthropic API error ${err.status}:`, err.message);
      return res.status(502).json({ error: "The assistant is unavailable right now. Please try again." });
    }
    console.error("AI chat error:", err);
    res.status(500).json({ error: "Internal error" });
  }
});

export default router;
