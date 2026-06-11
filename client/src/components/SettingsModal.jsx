import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useSettings } from "../settings.jsx";
import { LANGUAGES, fmtDate } from "../i18n.js";
import styles from "./SettingsModal.module.css";

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const DEFAULT_COLOR = "#3552d8";

function BrandingSection() {
  const { branding, refreshBranding, t } = useSettings();
  const [color, setColor] = useState(branding.theme_color || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const saveColor = async (value) => {
    if (value !== "" && !HEX_COLOR.test(value)) {
      setError(t("invalid_color"));
      return;
    }
    setError("");
    setBusy(true);
    try {
      await api.post("/branding", { theme_color: value });
      await refreshBranding();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const uploadIcon = async (file) => {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("icon", file);
      await api.upload("/branding", fd);
      await refreshBranding();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const removeIcon = async () => {
    setBusy(true);
    try {
      await api.delete("/branding/icon");
      await refreshBranding();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h3 className={styles.label}>{t("branding")}</h3>

      <p className={styles.fieldLabel}>{t("theme_color")}</p>
      <div className={styles.colorRow}>
        <span
          className={styles.colorPreview}
          style={{ background: HEX_COLOR.test(color) ? color : DEFAULT_COLOR }}
        />
        <input
          className={styles.colorInput}
          value={color}
          placeholder={DEFAULT_COLOR}
          onChange={(e) => setColor(e.target.value.trim())}
        />
        <button
          className={styles.smallBtn}
          onClick={() => saveColor(color)}
          disabled={busy}
        >
          {t("save")}
        </button>
        <button
          className={styles.smallBtn}
          onClick={() => {
            setColor("");
            saveColor("");
          }}
          disabled={busy}
        >
          {t("reset_color")}
        </button>
      </div>

      <p className={styles.fieldLabel}>{t("school_icon")}</p>
      <div className={styles.colorRow}>
        {branding.icon && <img src={branding.icon} alt="" className={styles.iconPreview} />}
        <input
          type="file"
          accept="image/*"
          onChange={(e) => uploadIcon(e.target.files[0])}
          disabled={busy}
        />
        {branding.icon && (
          <button className={styles.smallBtn} onClick={removeIcon} disabled={busy}>
            {t("remove_icon")}
          </button>
        )}
      </div>

      {error && <p className={styles.error}>{error}</p>}
    </>
  );
}

export default function SettingsModal({ onClose }) {
  const { settings, update, t, lang } = useSettings();
  const { user, refresh } = useAuth();
  const [sub, setSub] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/billing/status").then(setSub).catch(() => {});
  }, []);

  const cancelSub = async () => {
    setBusy(true);
    try {
      await api.post("/billing/cancel");
      const fresh = await api.get("/billing/status");
      setSub(fresh);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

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

        {user.role === "admin" && <BrandingSection />}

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
              {sub.active && sub.status !== "canceled" && (
                <button className={styles.cancelBtn} onClick={cancelSub} disabled={busy}>
                  {t("sub_cancel")}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
