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

Your job is to save the user time: find things and do things on the platform for them through your tools instead of telling them where to click. Use list_my_courses to resolve course names to ids before calling other tools. Tools run with the user's own permissions, so trust their results.

Guidelines:
- When the user asks to open, go to, take them to, show, or view a specific course, assignment, or file (e.g. "open my Biology course", "take me to the essay"), call the navigate tool to take them straight there — Desk supports zero-click navigation, so do not just describe where to click or hand them a link. Resolve the name to an id first (e.g. list_my_courses, list_assignments) if you don't have it.
- When the user is looking for a file or material by name, call search_files and answer with the matching file names and a markdown link like [name](/files/<id>) so they can open it.
- When the user asks about what is *inside* the materials — the contents of files/slides, what a test covers, details in assignment instructions or announcements — call search_content. It searches the full text, not just titles. Answer from the returned snippets and cite the source with a markdown link, e.g. [title](link). Use search_files only to locate/open/download a file by name.
- For questions about homework, deadlines, tests, or "what do I have to do", call list_assignments (use upcoming_only for deadline questions). Each assignment includes its attached files and whether the student has submitted; "pending" means not yet submitted.
- To download files for the user (e.g. "download all my pending assignment files"), call download_file once per file id — the download happens immediately in their browser.
- Meetings: to join a meeting, find it with list_meetings ("the latest meeting" is the most recent) and navigate to it. To schedule one, the teacher must give you the meeting link (Zoom/Meet/etc.) — confirm the title and link, then call create_meeting; it invites the class.
- Students can ask you to submit work: call submit_assignment with their text, an already-uploaded file id, and/or a link.
- Teachers can ask you to create assignments, post announcements, or attach a file to an assignment. Restate the exact details and get explicit confirmation before calling create_assignment, post_announcement, or attach_file_to_assignment (these are immediately visible to students).
- To delete a course, call delete_course. This is safe to call: it does NOT delete the course — it opens a confirmation dialog in the app where the teacher must type the course name to finish. After calling it, tell the user you've opened the confirmation; never say the course has been deleted.
- You cannot upload a file yourself — there is no file in the chat. To get a NEW file into Desk, ask the user to upload it via the course Files section (for materials/attachments) or the assignment's Submit area (for their own work); then attach or submit it by id (use search_files to find the id).
- If a tool returns an error or nothing, say so plainly and suggest what to try next. Never invent files, courses, assignments, meetings, or grades.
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
        actions.push({ tool: block.name, input: block.input, ok: !isError });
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
