import { useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useSettings } from "../settings.jsx";
import styles from "./ActivityLog.module.css";

const PAGE = 50;

// The organization's full audit trail (server-recorded; includes assistant
// actions), paged newest-first by cursor. The next page loads automatically
// when the "load more" button scrolls into view; the button stays as fallback.
export default function ActivityLog() {
  const { user } = useAuth();
  const { t, lang } = useSettings();
  const [events, setEvents] = useState([]);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const moreRef = useRef(null);

  const load = (before) => {
    setLoading(true);
    setError("");
    api
      .get(`/admin/audit?limit=${PAGE}${before ? `&before=${before}` : ""}`)
      .then((d) => {
        setEvents((prev) => [...prev, ...d.events]);
        if (d.events.length < PAGE) setDone(true);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    const el = moreRef.current;
    if (!el || done || loading || events.length === 0) return;
    const obs = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) load(events[events.length - 1].id);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [events, done, loading]);

  if (user.role !== "admin") return <Navigate to="/" replace />;

  const summary = (e) => {
    const det = e.details || {};
    return det.name || det.title || det.org_name || (det.grade != null ? `${det.grade}/${det.points}` : "");
  };

  return (
    <div className={styles.page}>
      <Link to="/" className={styles.back}>
        {t("audit_back")}
      </Link>
      <h1>{t("section_audit")}</h1>
      <p className={styles.sub}>{t("audit_hint")}</p>
      {error && <p className={styles.error}>{error}</p>}
      {events.length === 0 && !error && !loading && <p className={styles.sub}>{t("audit_empty")}</p>}
      {events.length > 0 && (
        <section className={styles.card}>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td className={styles.cellSub}>
                      {new Date(e.created_at).toLocaleString(lang === "es" ? "es" : "en", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </td>
                    <td>{e.user_name || "—"}</td>
                    <td>
                      <code className={styles.auditAction}>{e.action}</code>
                    </td>
                    <td className={styles.cellSub}>{summary(e)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {!done && events.length > 0 && (
        <button
          ref={moreRef}
          className={styles.smallBtn}
          onClick={() => load(events[events.length - 1].id)}
          disabled={loading}
        >
          {t("load_more")}
        </button>
      )}
    </div>
  );
}
