import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useSettings } from "../settings.jsx";
import { LANGUAGES, fmtDate } from "../i18n.js";
import styles from "./SettingsModal.module.css";

// School branding lives on the admin home page (pages/Admin.jsx);
// this modal only holds per-user settings. Subscription status is shown here,
// but cancelling lives in the admin dashboard's Danger zone (admin only).
export default function SettingsModal({ onClose }) {
  const { settings, update, t, lang } = useSettings();
  const [sub, setSub] = useState(null);

  useEffect(() => {
    api.get("/billing/status").then(setSub).catch(() => {});
  }, []);

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.head}>
          <h2>{t("settings")}</h2>
          <button className={styles.close} onClick={onClose} aria-label={t("done")}>
            ×
          </button>
        </div>

        <h3 className={styles.label}>{t("language")}</h3>
        <select
          className={styles.select}
          value={settings.language}
          onChange={(e) => update({ language: e.target.value })}
        >
          {Object.entries(LANGUAGES).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>

        {sub && (
          <>
            <h3 className={styles.label}>{t("subscription")}</h3>
            <div className={styles.subRow}>
              <span>
                {sub.status === "canceled" && sub.ends_at
                  ? t("sub_canceled_note", { date: fmtDate(sub.ends_at, lang) })
                  : sub.ends_at
                    ? t("sub_until", { date: fmtDate(sub.ends_at, lang) })
                    : t("sub_active")}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
