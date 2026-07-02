import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, downloadFile } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useT } from "../settings.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import styles from "./Assistant.module.css";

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
      const [label, url] = [m[1], m[2]];
      parts.push(
        url.startsWith("/") ? (
          <Link key={`${keyBase}-${i}`} to={url}>{label}</Link>
        ) : (
          <a key={`${keyBase}-${i}`} href={url} target="_blank" rel="noreferrer">{label}</a>
        )
      );
    } else {
      parts.push(<strong key={`${keyBase}-${i}`}>{m[3]}</strong>);
    }
    last = m.index + m[0].length;
    i += 1;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function Message({ msg }) {
  return (
    <div className={msg.role === "user" ? styles.userMsg : styles.botMsg}>
      {msg.content.split("\n").map((line, i) => (
        <p key={i} className={styles.line}>
          {renderInline(line, i)}
        </p>
      ))}
    </div>
  );
}

// The assistant can drive the UI: when its turn includes a successful `navigate`
// tool call, route the user straight to that page (zero-click navigation).
const NAV_ROUTES = {
  course: (id) => `/courses/${id}`,
  assignment: (id) => `/assignments/${id}`,
  file: (id) => `/files/${id}`,
  meeting: (id) => `/meetings/${id}`,
  home: () => "/",
};

function navPathFromActions(actions) {
  if (!Array.isArray(actions)) return null;
  // Last successful navigate wins (a turn could resolve, then open).
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const a = actions[i];
    if (a.tool === "navigate" && a.ok) {
      const build = NAV_ROUTES[a.input?.target];
      if (build) return build(a.input?.id);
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

// Delete tools don't delete on call — they ask the user to confirm in-app. Each
// kind maps to its dialog strings and the DELETE endpoint the confirm fires.
const DELETE_KINDS = {
  course: { titleKey: "delete_course", msgKey: "confirm_delete_course", doneKey: "course_deleted", path: "courses", typeName: true, goHome: true },
  assignment: { titleKey: "delete_assignment", msgKey: "confirm_delete_assignment", doneKey: "assignment_deleted", path: "assignments" },
  file: { titleKey: "delete_file", msgKey: "confirm_delete_file", doneKey: "file_deleted", path: "files" },
};

export default function Assistant() {
  const t = useT();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState(null); // { kind, id, name } pending deletion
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

  const send = async (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    const next = [...messages, { role: "user", content: text }];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      const d = await api.post("/ai/chat", { messages: next });
      setMessages([...next, { role: "assistant", content: d.reply }]);
      for (const fileId of downloadsFromActions(d.actions)) {
        downloadFile(fileId).catch(() => {});
      }
      // A delete tool call doesn't delete — it asks us to confirm in-app. The
      // server surfaces the target as `confirm` ({ kind, id, name }).
      const confirm = (d.actions || []).find((a) => a.confirm)?.confirm;
      if (confirm && DELETE_KINDS[confirm.kind]) setPendingConfirm(confirm);
      const dest = navPathFromActions(d.actions);
      if (dest) navigate(dest);
    } catch (err) {
      setMessages([
        ...next,
        { role: "assistant", content: `Sorry — ${err.message}` },
      ]);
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
            <button className={styles.close} onClick={() => setOpen(false)} aria-label="Close assistant">
              ×
            </button>
          </div>
          <div className={styles.messages} ref={scrollRef}>
            {messages.length === 0 && (
              <p className={styles.hint}>{t("assistant_hint")}</p>
            )}
            {messages.map((m, i) => (
              <Message key={i} msg={m} />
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
            <button type="submit" className={styles.send} disabled={busy || !input.trim()}>
              {t("send")}
            </button>
          </form>
        </div>
      )}
      <button
        ref={fabRef}
        className={styles.fab}
        onClick={() => setOpen((o) => !o)}
        aria-label="Toggle assistant"
      >
        {open ? "×" : "✦"}
      </button>

      {pendingConfirm && DELETE_KINDS[pendingConfirm.kind] && (() => {
        const cfg = DELETE_KINDS[pendingConfirm.kind];
        return (
          <ConfirmDialog
            title={t(cfg.titleKey)}
            message={t(cfg.msgKey, { name: pendingConfirm.name })}
            confirmLabel={t(cfg.titleKey)}
            danger
            confirmPhrase={cfg.typeName ? pendingConfirm.name : undefined}
            phrasePrompt={cfg.typeName ? t("confirm_delete_course_name", { name: pendingConfirm.name }) : undefined}
            onConfirm={async () => {
              await api.delete(`/${cfg.path}/${pendingConfirm.id}`);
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
