import { useSettings } from "../settings.jsx";
import { useDialog } from "./useDialog.js";
import styles from "./Modal.module.css";

// Generic in-app modal: a dimmed overlay with a titled, dismissable card.
// Click the backdrop, press Escape, or hit the × to close; focus is trapped
// inside while open. Used to tuck away secondary forms (e.g. file upload /
// cloud import) behind a button.
export default function Modal({ title, onClose, children }) {
  const { t } = useSettings();
  const ref = useDialog(onClose);
  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.head}>
          <h2>{title}</h2>
          <button className={styles.close} onClick={onClose} aria-label={t("cancel")}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}
