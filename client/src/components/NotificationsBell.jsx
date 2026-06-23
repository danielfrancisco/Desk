import { useEffect, useRef, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api.js";
import { useSettings } from "../settings.jsx";
import { fmtDate } from "../i18n.js";
import styles from "./NotificationsBell.module.css";

// Bell in the header: shows an unread count, lists recent notifications, and marks
// them read when opened. Polls every 60s.
export default function NotificationsBell() {
  const { t, lang } = useSettings();
  const navigate = useNavigate();
  const [data, setData] = useState({ notifications: [], unread: 0 });
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  const load = useCallback(() => api.get("/notifications").then(setData).catch(() => {}), []);

  useEffect(() => {
    load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, [load]);

  useEffect(() => {
    if (!open) return undefined;
    const onClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [open]);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && data.unread > 0) {
      api.post("/notifications/read").catch(() => {});
      setData((d) => ({ ...d, unread: 0 }));
    }
  };

  const openItem = (n) => {
    setOpen(false);
    if (n.link) navigate(n.link);
  };

  return (
    <div className={styles.wrap} ref={ref}>
      <button className={styles.bell} onClick={toggle} aria-label={t("notifications")} title={t("notifications")}>
        <svg
          className={styles.bellIcon}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {data.unread > 0 && <span className={styles.badge}>{data.unread > 9 ? "9+" : data.unread}</span>}
      </button>
      {open && (
        <div className={styles.panel}>
          <div className={styles.panelHead}>{t("notifications")}</div>
          {data.notifications.length === 0 ? (
            <p className={styles.empty}>{t("no_notifications")}</p>
          ) : (
            <ul className={styles.list}>
              {data.notifications.map((n) => (
                <li key={n.id}>
                  <button
                    className={`${styles.item} ${n.read_at ? "" : styles.unreadItem}`}
                    onClick={() => openItem(n)}
                  >
                    <span className={styles.itemTitle}>{n.title}</span>
                    <span className={styles.itemTime}>{fmtDate(n.created_at, lang)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
