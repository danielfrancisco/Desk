import { useState } from "react";
import { useSettings } from "../settings.jsx";
import { useDialog } from "./useDialog.js";
import styles from "./Modal.module.css";

// Reusable in-app confirmation dialog. Supports a strong "double confirmation":
// pass `confirmPhrase` to require the user to type an exact string (e.g. the
// course name), or `acknowledgeLabel` to require ticking a checkbox. The confirm
// button stays disabled until those conditions are met.
export default function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  confirmPhrase,
  phrasePrompt,
  acknowledgeLabel,
  onConfirm,
  onClose,
}) {
  const { t } = useSettings();
  const dialogRef = useDialog(onClose);
  const [typed, setTyped] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ready =
    (!confirmPhrase || typed.trim() === confirmPhrase) && (!acknowledgeLabel || ack);

  const confirm = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        className={styles.modal}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.head}>
          <h2>{title}</h2>
          <button className={styles.close} onClick={onClose} aria-label={t("cancel")}>
            ×
          </button>
        </div>

        <p className={styles.message}>{message}</p>

        {confirmPhrase && (
          <>
            {phrasePrompt && <label className={styles.promptLabel}>{phrasePrompt}</label>}
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
          </>
        )}

        {acknowledgeLabel && (
          <label className={styles.ackRow}>
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>{acknowledgeLabel}</span>
          </label>
        )}

        {error && <p className={styles.message} style={{ color: "var(--danger)" }}>{error}</p>}

        <div className={styles.actions}>
          <button className={styles.secondary} onClick={onClose} type="button">
            {t("cancel")}
          </button>
          <button
            className={danger ? styles.danger : styles.primary}
            onClick={confirm}
            disabled={!ready || busy}
            type="button"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
