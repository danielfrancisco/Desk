import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, getToken, downloadFile } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useSettings } from "../settings.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import styles from "./Assistant.module.css";

// Only app-relative or http(s) links are rendered as links — anything else a
// (possibly prompt-injected) model produces, e.g. javascript: URLs, is shown
// as plain text.
function safeHref(url) {
  if (url.startsWith("/")) return { internal: true, url };
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:") return { internal: false, url: u.toString() };
  } catch {
    /* not a URL */
  }
  return null;
}

// Minimal renderer for the assistant's replies: paragraphs, **bold**,
// and [label](url) links. Internal links (/files/123 …) use the router.
function renderInline(text, keyBase) {
  const parts = [];
  const re = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m;
  let i = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const label = m[1];
      const safe = safeHref(m[2]);
      if (!safe) {
        parts.push(label);
      } else if (safe.internal) {
        parts.push(
          <Link key={`${keyBase}-${i}`} to={safe.url}>{label}</Link>
        );
      } else {
        parts.push(
          <a key={`${keyBase}-${i}`} href={safe.url} target="_blank" rel="noreferrer">{label}</a>
        );
      }
    } else {
      parts.push(<strong key={`${keyBase}-${i}`}>{m[3]}</strong>);
    }
    last = m.index + m[0].length;
    i += 1;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

const toolLabel = (name, t) => {
  const key = `assistant_tool_${name}`;
  const translated = t(key);
  return translated === key ? t("assistant_tool_working") : translated;
};

function CloseIcon() {
  return (
    <svg className={styles.buttonIcon} viewBox="0 0 24 24" aria-hidden="true">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg className={styles.buttonIcon} viewBox="0 0 24 24" aria-hidden="true">
      <path d="m5 12 7-7 7 7M12 5v14" />
    </svg>
  );
}

function Message({ msg, t }) {
  if (msg.role === "user") {
    return (
      <div className={styles.userMsg}>
        {msg.content.split("\n").map((line, i) => (
          <p key={i} className={styles.line}>{renderInline(line, i)}</p>
        ))}
      </div>
    );
  }
  if (!msg.content && !msg.chips?.length) return null;
  return (
    <div className={styles.botMsg}>
      {msg.chips?.length > 0 && (
        <div className={styles.chips}>
          {msg.chips.map((c, i) => {
            const label = toolLabel(c.tool, t);
            const status =
              c.ok === undefined
                ? t("assistant_tool_status_running")
                : c.ok
                  ? t("assistant_tool_status_completed")
                  : t("assistant_tool_status_failed");
            return (
              <span
                key={i}
                className={c.ok === false ? styles.chipError : styles.chip}
                aria-label={`${label}: ${status}`}
              >
                {c.ok === undefined && <span className={styles.chipSpinner} aria-hidden="true" />}
                {label}
              </span>
            );
          })}
        </div>
      )}
      {msg.content.split("\n").map((line, i) => (
        <p key={i} className={styles.line}>{renderInline(line, i)}</p>
      ))}
    </div>
  );
}

// The assistant can drive the UI: when its turn includes a successful `navigate`
// tool call, route the user straight to that page (zero-click navigation).
const NAV_ROUTES = {
  course: (id, input) => {
    const section = ["assignments", "files", "content", "announcements", "people"].includes(input?.section)
      ? input.section
      : null;
    return `/courses/${id}${section ? `?tab=${encodeURIComponent(section)}` : ""}`;
  },
  assignment: (id) => `/assignments/${id}`,
  file: (id) => `/files/${id}`,
  meeting: (id) => `/meetings/${id}`,
  home: () => "/",
};

function navPathFromInput(input) {
  const build = NAV_ROUTES[input?.target];
  return build ? build(input?.id, input) : null;
}

function navPathFromActions(actions) {
  if (!Array.isArray(actions)) return null;
  // Last successful navigate wins (a turn could resolve, then open).
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const a = actions[i];
    if (a.tool === "navigate" && a.ok) {
      return navPathFromInput(a.input);
    }
  }
  return null;
}

// File ids the assistant asked to download this turn (e.g. "download all my
// pending assignment files"). Each runs through the authenticated downloader.
function downloadsFromActions(actions) {
  if (!Array.isArray(actions)) return [];
  return actions
    .filter((a) => a.tool === "download_file" && a.ok && a.input?.file_id != null)
    .map((a) => a.input.file_id);
}

// Sensitive tools don't act when called — they open one of these dialogs, and
// the confirmed action goes through the same REST endpoint the buttons use.
const CONFIRM_KINDS = {
  course: { titleKey: "delete_course", msgKey: "confirm_delete_course", doneKey: "course_deleted", method: "delete", path: (id) => `/courses/${id}`, danger: true, typeName: true, goHome: true },
  assignment: { titleKey: "delete_assignment", msgKey: "confirm_delete_assignment", doneKey: "assignment_deleted", method: "delete", path: (id) => `/assignments/${id}`, danger: true },
  file: { titleKey: "delete_file", msgKey: "confirm_delete_file", doneKey: "file_deleted", method: "delete", path: (id) => `/files/${id}`, danger: true },
  grade: { titleKey: "confirm_grade_title", msgKey: "confirm_grade_msg", doneKey: "grade_saved", method: "patch", path: (id) => `/submissions/${id}/grade` },
  publish: { titleKey: "publish_title", msgKey: "confirm_publish_msg", doneKey: "test_published", method: "patch", path: (id) => `/assignments/${id}/publish` },
  unpublish: { titleKey: "unpublish_title", msgKey: "confirm_unpublish_msg", doneKey: "test_unpublished", method: "patch", path: (id) => `/assignments/${id}/publish` },
  reopen: { titleKey: "reopen_title", msgKey: "confirm_reopen_msg", doneKey: "test_reopened", method: "post", path: (id) => `/assignments/${id}/reopen`, danger: true },
  // For these two, `id` is the course id — the write is a create under it.
  announce: { titleKey: "confirm_announce_title", msgKey: "confirm_announce_msg", doneKey: "announcement_posted", method: "post", path: (id) => `/courses/${id}/announcements` },
  create_assignment: { titleKey: "confirm_create_assignment_title", msgKey: "confirm_create_assignment_msg", doneKey: "assignment_created", method: "post", path: (id) => `/courses/${id}/assignments` },
};

// Reads the /api/ai/chat SSE stream, invoking on(event, data) per frame.
async function readSse(res, on) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      let event = "message";
      let data = "";
      for (const line of frame.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (data) {
        try {
          on(event, JSON.parse(data));
        } catch {
          /* malformed frame — skip */
        }
      }
    }
  }
}

export default function Assistant() {
  const { t, lang } = useSettings();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState(null); // { kind, id, name, vars, body }
  const scrollRef = useRef(null);
  const panelRef = useRef(null);
  const fabRef = useRef(null);

  useEffect(() => {
    api
      .get("/ai/status")
      .then((d) => setEnabled(Boolean(d.enabled)))
      .catch(() => setEnabled(false));
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, open]);

  // Close on a click outside the panel — like the profile and notifications
  // popups. Clicks on the launcher (it toggles itself) and on a confirm dialog
  // the assistant raised are ignored. The conversation is kept, so reopening
  // resumes it.
  useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (e) => {
      if (pendingConfirm) return;
      if (panelRef.current?.contains(e.target)) return;
      if (fabRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open, pendingConfirm]);

  // Admins only ever see the branding/billing page — high-risk actions the
  // assistant deliberately can't touch — so it isn't offered to them at all.
  if (!enabled || user?.role === "admin") return null;

  // Updates the assistant message currently being streamed (always the last).
  const patchLast = (fn) =>
    setMessages((all) => {
      const next = all.slice();
      next[next.length - 1] = fn(next[next.length - 1]);
      return next;
    });

  const send = async (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    // Only user/assistant text goes to the server; chips are client-side UI.
    const history = [...messages.map(({ role, content }) => ({ role, content })), { role: "user", content: text }];
    setMessages([...messages, { role: "user", content: text }, { role: "assistant", content: "", chips: [] }]);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { Authorization: `Bearer ${getToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history,
          context: { pathname: location.pathname, language: lang },
        }),
      });
      if (!res.ok || !res.headers.get("content-type")?.includes("text/event-stream")) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || `Request failed (${res.status})`);
      }
      let finalActions = [];
      let failed = null;
      let navigatedDuringTurn = null;
      await readSse(res, (event, data) => {
        if (event === "text") {
          patchLast((m) => ({ ...m, content: m.content + data.delta }));
        } else if (event === "action_start") {
          patchLast((m) => ({ ...m, chips: [...m.chips, { tool: data.tool }] }));
        } else if (event === "action") {
          patchLast((m) => {
            const chips = m.chips.slice();
            const idx = chips.findIndex((c) => c.tool === data.tool && c.ok === undefined);
            if (idx !== -1) chips[idx] = { ...chips[idx], ok: data.ok };
            return { ...m, chips };
          });
        } else if (event === "ui_navigation") {
          const dest = navPathFromInput(data);
          if (dest) {
            navigatedDuringTurn = dest;
            navigate(dest);
          }
        } else if (event === "done") {
          finalActions = data.actions || [];
        } else if (event === "error") {
          failed = data.message;
        }
      });
      if (failed) throw new Error(failed);
      for (const fileId of downloadsFromActions(finalActions)) {
        downloadFile(fileId).catch(() => {});
      }
      // A sensitive tool call doesn't act — it asks us to confirm in-app. The
      // server surfaces the target as `confirm` ({ kind, id, name, vars, body }).
      const confirm = finalActions.find((a) => a.confirm)?.confirm;
      if (confirm && CONFIRM_KINDS[confirm.kind]) setPendingConfirm(confirm);
      const dest = navPathFromActions(finalActions);
      if (dest && dest !== navigatedDuringTurn) navigate(dest);
    } catch (err) {
      patchLast((m) => ({
        ...m,
        content: m.content ? `${m.content}\n\n${t("assistant_error")}` : t("assistant_error"),
      }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {open && (
        <div className={styles.panel} ref={panelRef}>
          <div className={styles.panelHeader}>
            <span>{t("assistant_title")}</span>
            <button className={styles.close} onClick={() => setOpen(false)} aria-label={t("assistant_close")}>
              <CloseIcon />
            </button>
          </div>
          <div className={styles.messages} ref={scrollRef}>
            {messages.length === 0 && (
              <p className={styles.hint}>{t("assistant_hint")}</p>
            )}
            {messages.map((m, i) => (
              <Message key={i} msg={m} t={t} />
            ))}
            {busy && <p className={styles.hint}>{t("thinking")}</p>}
          </div>
          <form className={styles.inputRow} onSubmit={send}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t("assistant_ph")}
              disabled={busy}
            />
            <button
              type="submit"
              className={styles.send}
              disabled={busy || !input.trim()}
              aria-label={t("send")}
              title={t("send")}
            >
              <SendIcon />
            </button>
          </form>
        </div>
      )}
      <button
        ref={fabRef}
        className={styles.fab}
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? t("assistant_close") : t("assistant_open")}
      >
        {open ? <CloseIcon /> : <span className={styles.launchSpark} aria-hidden="true">✦</span>}
      </button>

      {pendingConfirm && CONFIRM_KINDS[pendingConfirm.kind] && (() => {
        const cfg = CONFIRM_KINDS[pendingConfirm.kind];
        return (
          <ConfirmDialog
            title={t(cfg.titleKey)}
            message={t(cfg.msgKey, { name: pendingConfirm.name, ...(pendingConfirm.vars || {}) })}
            confirmLabel={t(cfg.titleKey)}
            danger={Boolean(cfg.danger)}
            confirmPhrase={cfg.typeName ? pendingConfirm.name : undefined}
            phrasePrompt={cfg.typeName ? t("confirm_delete_course_name", { name: pendingConfirm.name }) : undefined}
            onConfirm={async () => {
              await api[cfg.method](cfg.path(pendingConfirm.id), pendingConfirm.body);
              setPendingConfirm(null);
              setMessages((m) => [...m, { role: "assistant", content: t(cfg.doneKey) }]);
              if (cfg.goHome) navigate("/");
            }}
            onClose={() => setPendingConfirm(null)}
          />
        );
      })()}
    </>
  );
}
