import { Router } from "express";
import rateLimit from "express-rate-limit";
import Anthropic from "@anthropic-ai/sdk";
import config, { aiEnabled } from "../config.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import { toolDefinitions, executeTool } from "./tools.js";
import {
  classifyCourseSectionPreflight,
  getPreflightStats,
  recordPreflightOutcome,
} from "./preflight.js";
import { stripAssistantEmojis } from "./text.js";

const router = Router();

// Lazily constructed so the server boots fine with no API key.
let client = null;
const getClient = () => {
  if (!client) client = new Anthropic({ apiKey: config.ai.apiKey });
  return client;
};

// Keyed by user id, not IP: a whole school sits behind one NAT, so an IP
// bucket would let one student starve everyone (and never contain them
// individually). Runs after requireAuth, so req.user is always set.
const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user.id}`,
});

// The tool definitions never change, so the last one carries a prompt-cache
// breakpoint: every iteration of every turn (and every user) reuses the
// cached prefix instead of re-processing ~30 schemas.
const cachedTools = toolDefinitions.map((t, i) =>
  i === toolDefinitions.length - 1 ? { ...t, cache_control: { type: "ephemeral" } } : t
);

// Keep runaway conversations affordable: only the most recent turns are sent
// to the model, and any single message is clipped.
const MAX_HISTORY_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 8000;

router.get("/status", (_req, res) => {
  res.json({ enabled: aiEnabled() });
});

router.get("/preflight-stats", requireAuth, requireAdmin, (req, res) => {
  const metricsScope = req.user.organization_id ?? `user:${req.user.id}`;
  res.json({ preflight: getPreflightStats(metricsScope) });
});

const systemPrompt = (user, interfaceLanguage) => `You are the assistant built into Desk, a learning platform for courses, homework, tests, class activities, files and announcements.

You are talking to ${user.name} (${user.email}), who is a ${user.role} on the platform. Today's date is ${new Date().toISOString().slice(0, 10)}.
The interface language is ${interfaceLanguage === "es" ? "Spanish" : "English"}. Use that language unless the user's message is clearly in another language or they explicitly request a different one.

Your job is to save the user time: anything they can do in the Desk interface, you can do for them through your tools — don't just tell them where to click. Use list_my_courses to resolve course names to ids before calling other tools. Tools run with the user's own permissions, so trust their results: if a tool returns the data or succeeds, the user was allowed to do it.

Guidelines:
- COURSE SECTION QUESTIONS: a high-confidence, read-only course-section request may arrive with a tool call and result already completed by Desk's preflight. The interface has already opened that section; use the supplied result and do not repeat the read or navigation. If no preflight result is present and the user is asking for information about exactly one course section, resolve the course, call the relevant read tool, and navigate to that course section: assignments for homework/tests/deadlines/grades, files for course files or documents, content for class materials/slides, announcements for announcements/meetings, and people for teachers/students/rosters. Do not automatically navigate for drafting, creating, editing, deleting, grading, submitting, publishing, ambiguous, or multi-course requests.
- Explicit navigation: when the user asks to open, go to, take them to, show, view, or join a specific course, assignment, file, or meeting, always call navigate — Desk supports zero-click navigation, so don't describe clicks or hand them a link. Resolve the name to an id first (e.g. list_my_courses, list_assignments, list_meetings) if needed.
- Finding things: use search_files to locate a file by name (answer with a [name](/files/<id>) link); use search_content to answer about what is *inside* materials (file/slide contents, what a test covers, assignment or announcement details) — it searches full text, cite the source with a [title](link).
- Homework & deadlines: call list_assignments (upcoming_only for deadlines). Each includes its files and whether the student submitted; "pending" = not yet submitted. To download files, call download_file once per file id (it downloads immediately in the browser).
- PERSONALIZED LEARNING PLANS — STUDENTS ONLY: whenever a student asks what to study, how to improve, for a study plan, learning plan, or learning path, call get_my_learning_evidence (resolve and pass course_id when they name a course). If graded evidence exists, identify only strengths and improvement areas supported by assignment scores, teacher feedback, or the student's own graded question results. An overall score alone does not prove a specific misconception. Build a practical ordered plan with priorities, concrete study actions, estimated effort, and a way to check progress. When useful, call search_content with the improvement-area concepts to find and cite relevant course materials. Never reveal or reconstruct answer keys.
- NEW STUDENTS / NO GRADED EVIDENCE: if get_my_learning_evidence returns has_graded_work=false, say plainly that the plan is provisional because no graded work exists yet. Do not invent strengths, weaknesses, or results. Use list_assignments and available course context when helpful, then recommend a simple starter routine built around previewing material, active recall, spaced practice, completing current work, and asking for help. The student should still receive a useful plan rather than being turned away.
- Meetings: to join one, find it with list_meetings ("the latest" = most recent) and navigate to it. To schedule, the teacher must give you the meeting link; confirm title and link, then call create_meeting (it invites the class).
- Students can: submit work (submit_assignment with text, an uploaded file id, and/or a link) and join a course by code (join_course).
- ACADEMIC INTEGRITY — applies to STUDENTS ONLY (it never restricts teachers, who may freely see, search, create and manage all test content and answer keys): help students learn — explain concepts, give hints, check their reasoning — but never do graded work for them. Don't write an assignment or essay for a student to hand in as their own, and don't answer or reveal what's on a test. Tests are taken in the app, question by question (use navigate to open one); you cannot submit a test. If a student asks you to do, complete, or give the answers to graded work, offer to tutor them through it instead.
- Teachers can manage everything in their courses through you: create_course; update_course; create_assignment / update_assignment; set_assignment_published and reopen_assignment for tests; add_question / remove_question; attach_file_to_assignment / detach_file_from_assignment; add_file_link; post_announcement; list_submissions and grade_submission. Everyone can: list_notifications, mark_notifications_read, and update_settings (e.g. interface language).
- CONFIRM BEFORE WRITING: for any tool that creates or edits something others will see (create_course, update_course, update_assignment, add_question, remove_question, attach_file_to_assignment, detach_file_from_assignment, add_file_link, create_meeting, submit_assignment), restate the exact details and get an explicit "yes" first.
- IN-APP CONFIRMATIONS: delete_course, delete_assignment, delete_file, grade_submission, set_assignment_published, reopen_assignment, create_assignment and post_announcement do NOT take effect when you call them — each opens a dialog in the app that the user must accept (deleting a course also requires typing its name; reopening warns that every submission and grade is permanently discarded). After calling one, say you've opened the confirmation; NEVER claim the action already happened.
- You cannot do three things yourself, because they need the browser: uploading a file (there is no file in the chat — to add a NEW file, ask the user to upload it via the course Files section or the assignment's Submit area, then attach/submit it by id), connecting a cloud-storage account, and changing payment/subscription. You also do not manage school-wide branding or billing at all. For a new file, you CAN instead add a web/cloud link with add_file_link.
- If a tool returns an error or nothing, say so plainly and suggest what to try next. Never invent files, courses, assignments, meetings, grades, or results.
- Do not use emojis, emoticons, decorative symbols, or emoji-style status marks in replies.
- Be concise and friendly. Answer in the language the user writes in.`;

// The chat is Server-Sent Events: text streams as it is generated and each
// tool call is surfaced live, so the user watches the assistant work instead
// of staring at a spinner for the whole agentic loop.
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
  const messages = history
    .slice(-MAX_HISTORY_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));
  const actions = []; // tool calls taken this turn, also included in `done`
  // Legacy tokens may not carry an organization claim. Keep their ephemeral
  // metrics isolated per user rather than folding multiple tenants together.
  const preflightMetricsScope = req.user.organization_id ?? `user:${req.user.id}`;
  const interfaceLanguage = req.body?.context?.language === "es" ? "es" : "en";

  // Adaptive thinking is only supported on Opus 4.6+ / Sonnet 4.6 / Fable.
  // Cheaper models like Haiku 4.5 reject it with a 400, so only send it when
  // the configured model supports it.
  const supportsAdaptiveThinking = /opus-4-[678]|sonnet-4-6|fable/.test(
    config.ai.model || ""
  );

  res.status(200).set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // tell nginx not to buffer the stream
  });
  res.flushHeaders();
  const send = (event, data) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // Comment frames keep the proxy connection alive through long silent
  // stretches (e.g. extended thinking before the first token).
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(":hb\n\n");
  }, 15000);
  
  let emittedText = false;
  try {
    // Predictable read-only questions do not need a model round trip just to
    // select their first tool. Resolve a single course and section, fetch it,
    // move the UI immediately, then seed that genuine tool result into the
    // conversation so the model can answer without requesting the same data.
    const latestUserMessage = [...messages].reverse().find((m) => m.role === "user")?.content || "";
    const initialPreflight = classifyCourseSectionPreflight({ text: latestUserMessage });
    if (!initialPreflight.needsCourses) {
      recordPreflightOutcome(preflightMetricsScope, initialPreflight);
    } else {
      try {
        const courses = await executeTool(req.user, "list_my_courses", {});
        const preflightOutcome = classifyCourseSectionPreflight({
          text: latestUserMessage,
          courses,
          pathname:
            typeof req.body?.context?.pathname === "string"
              ? req.body.context.pathname.slice(0, 500)
              : "",
        });
        if (!preflightOutcome.matched) {
          recordPreflightOutcome(preflightMetricsScope, preflightOutcome);
        } else {
          const preflight = preflightOutcome.plan;
          send("action_start", { tool: preflight.tool });
          send("ui_navigation", preflight.navigation);
          try {
            const result = await executeTool(req.user, preflight.tool, preflight.input);
            const action = {
              tool: preflight.tool,
              input: preflight.input,
              ok: true,
              preflight: true,
            };
            const navigationAction = {
              tool: "navigate",
              input: preflight.navigation,
              ok: true,
              preflight: true,
            };
            actions.push(action, navigationAction);
            send("action", action);

            const toolUseId = "toolu_desk_preflight";
            messages.push({
              role: "assistant",
              content: [
                {
                  type: "tool_use",
                  id: toolUseId,
                  name: preflight.tool,
                  input: preflight.input,
                },
              ],
            });
            messages.push({
              role: "user",
              content: [
                {
                  type: "tool_result",
                  tool_use_id: toolUseId,
                  content: JSON.stringify(result),
                },
              ],
            });
            recordPreflightOutcome(preflightMetricsScope, preflightOutcome);
          } catch (err) {
            const action = {
              tool: preflight.tool,
              input: preflight.input,
              ok: false,
              preflight: true,
            };
            actions.push(action);
            send("action", action);
            recordPreflightOutcome(preflightMetricsScope, {
              matched: false,
              reason: "tool_error",
              confidence: preflightOutcome.confidence,
              section: preflightOutcome.section,
            });
          }
        }
      } catch (err) {
        // Course resolution is an optimization only. If it cannot run, the
        // regular model/tool loop below still handles the original request.
        recordPreflightOutcome(preflightMetricsScope, {
          matched: false,
          reason: "resolution_error",
          confidence: initialPreflight.confidence,
        });
        console.error("AI course-section preflight failed:", err);
      }
    }

    for (let iteration = 0; iteration < 8; iteration += 1) {
      let textThisIteration = false;
      const stream = anthropic.messages.stream({
        model: config.ai.model,
        max_tokens: 4096,
        ...(supportsAdaptiveThinking ? { thinking: { type: "adaptive" } } : {}),
        system: [
          { type: "text", text: systemPrompt(req.user, interfaceLanguage), cache_control: { type: "ephemeral" } },
        ],
        tools: cachedTools,
        messages,
      });
      stream.on("text", (delta) => {
        const cleanDelta = stripAssistantEmojis(delta);
        if (!cleanDelta) return;
        // Separate this iteration's text from an earlier round's.
        if (!textThisIteration && emittedText) send("text", { delta: "\n\n" });
        textThisIteration = true;
        emittedText = true;
        send("text", { delta: cleanDelta });
      });
      const response = await stream.finalMessage();

      if (response.stop_reason !== "tool_use") {
        clearInterval(heartbeat);
        send("done", { actions });
        return res.end();
      }

      // Echo the assistant turn back verbatim (preserves thinking signatures),
      // then execute the requested tools — independent, so in parallel — and
      // return the results in one user turn.
      messages.push({ role: "assistant", content: response.content });
      const toolBlocks = response.content.filter((b) => b.type === "tool_use");
      for (const block of toolBlocks) send("action_start", { tool: block.name });
      const settled = await Promise.all(
        toolBlocks.map(async (block) => {
          try {
            return { block, result: await executeTool(req.user, block.name, block.input), isError: false };
          } catch (err) {
            return { block, result: `Error: ${err.message}`, isError: true };
          }
        })
      );
      const toolResults = [];
      for (const { block, result, isError } of settled) {
        // A tool that needs the user to confirm in-app (deletes, grading,
        // publishing, reopening) returns pending_confirmation; surface it so
        // the client can raise the dialog.
        const confirm =
          !isError && result && typeof result === "object" && result.pending_confirmation
            ? { kind: result.kind, id: result.id, name: result.name, vars: result.vars, body: result.body }
            : null;
        const action = {
          tool: block.name,
          input: block.input,
          ok: !isError,
          ...(confirm ? { confirm } : {}),
        };
        actions.push(action);
        send("action", action);
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: typeof result === "string" ? result : JSON.stringify(result),
          is_error: isError,
        });
      }
      messages.push({ role: "user", content: toolResults });
    }
    send("error", { message: "The assistant took too many steps; please try a simpler request." });
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      console.error(`Anthropic API error ${err.status}:`, err.message);
      send("error", { message: "The assistant is unavailable right now. Please try again." });
    } else {
      console.error("AI chat error:", err);
      send("error", { message: "Internal error" });
    }
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  }
});

export default router;
