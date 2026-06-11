import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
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

export default function Assistant() {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    api
      .get("/ai/status")
      .then((d) => setEnabled(Boolean(d.enabled)))
      .catch(() => setEnabled(false));
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, open]);

  if (!enabled) return null;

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
        <div className={styles.panel}>
          <div className={styles.panelHeader}>
            <span>Desk Assistant</span>
            <button className={styles.close} onClick={() => setOpen(false)} aria-label="Close assistant">
              ×
            </button>
          </div>
          <div className={styles.messages} ref={scrollRef}>
            {messages.length === 0 && (
              <p className={styles.hint}>
                Ask me anything — “find the syllabus file”, “what’s due this
                week?”, or (teachers) “create a homework for Friday”.
              </p>
            )}
            {messages.map((m, i) => (
              <Message key={i} msg={m} />
            ))}
            {busy && <p className={styles.hint}>Thinking…</p>}
          </div>
          <form className={styles.inputRow} onSubmit={send}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask the assistant…"
              disabled={busy}
            />
            <button type="submit" className={styles.send} disabled={busy || !input.trim()}>
              Send
            </button>
          </form>
        </div>
      )}
      <button
        className={styles.fab}
        onClick={() => setOpen((o) => !o)}
        aria-label="Toggle assistant"
      >
        {open ? "×" : "✦"}
      </button>
    </>
  );
}
