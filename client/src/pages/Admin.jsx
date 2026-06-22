import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useSettings, FONT_STACKS, FONT_SIZES } from "../settings.jsx";
import { fmtDate } from "../i18n.js";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import styles from "./Admin.module.css";

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const DEFAULT_COLOR = "#3552d8";

// The admin home page: school-wide appearance only (no courses or enrollment).
export default function Admin() {
  const { branding, refreshBranding, t, lang } = useSettings();
  const { refresh } = useAuth();
  const [color, setColor] = useState(branding.theme_color || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sub, setSub] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  useEffect(() => {
    api.get("/billing/status").then(setSub).catch(() => {});
  }, []);

  const cancelSub = async () => {
    await api.post("/billing/cancel");
    setSub(await api.get("/billing/status"));
    await refresh();
    setConfirmCancel(false);
  };

  const save = async (patch) => {
    setError("");
    setBusy(true);
    try {
      await api.post("/branding", patch);
      await refreshBranding();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const saveColor = (value) => {
    if (value !== "" && !HEX_COLOR.test(value)) {
      setError(t("invalid_color"));
      return;
    }
    return save({ theme_color: value });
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
    <div className={styles.page}>
      <h1>{t("admin_heading")}</h1>
      <p className={styles.sub}>{t("admin_sub")}</p>
      {error && <p className={styles.error}>{error}</p>}

      <section className={styles.card}>
        <h2>{t("section_logo")}</h2>
        <p className={styles.hint}>{t("logo_hint")}</p>
        <div className={styles.row}>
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
      </section>

      <section className={styles.card}>
        <h2>{t("section_colors")}</h2>
        <p className={styles.hint}>{t("color_hint")}</p>
        <p className={styles.fieldLabel}>{t("theme_color")}</p>
        <div className={styles.row}>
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
          <button className={styles.smallBtn} onClick={() => saveColor(color)} disabled={busy}>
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
      </section>

      <section className={styles.card}>
        <h2>{t("section_typography")}</h2>
        <div className={styles.row}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t("font_family")}</span>
            <select
              value={branding.font_family || ""}
              onChange={(e) => save({ font_family: e.target.value })}
              disabled={busy}
            >
              <option value="">{t("font_default")}</option>
              {Object.keys(FONT_STACKS).map((key) => (
                <option key={key} value={key} style={{ fontFamily: FONT_STACKS[key] }}>
                  {t(`font_${key}`)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t("font_size")}</span>
            <select
              value={branding.font_size || ""}
              onChange={(e) => save({ font_size: e.target.value })}
              disabled={busy}
            >
              <option value="">{t("size_default")}</option>
              {Object.keys(FONT_SIZES).map((key) => (
                <option key={key} value={key}>
                  {t(`size_${key}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {sub && (
        <section className={`${styles.card} ${styles.dangerCard}`}>
          <h2 className={styles.dangerTitle}>{t("danger_zone")}</h2>
          <p className={styles.hint}>{t("danger_zone_sub")}</p>
          <div className={styles.row}>
            <span>
              {sub.status === "canceled" && sub.ends_at
                ? t("sub_canceled_note", { date: fmtDate(sub.ends_at, lang) })
                : sub.ends_at
                  ? t("sub_until", { date: fmtDate(sub.ends_at, lang) })
                  : t("sub_active")}
            </span>
            {sub.active && sub.status !== "canceled" && (
              <button className={styles.dangerBtn} onClick={() => setConfirmCancel(true)}>
                {t("sub_cancel")}
              </button>
            )}
          </div>
        </section>
      )}

      {confirmCancel && (
        <ConfirmDialog
          title={t("sub_cancel")}
          message={t("confirm_cancel_sub")}
          confirmLabel={t("sub_cancel")}
          danger
          confirmPhrase={t("cancel_confirm_word")}
          phrasePrompt={t("confirm_cancel_phrase")}
          onConfirm={cancelSub}
          onClose={() => setConfirmCancel(false)}
        />
      )}
    </div>
  );
}
