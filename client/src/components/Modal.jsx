import { useSettings } from "../settings.jsx";
import styles from "./Modal.module.css";

// Generic in-app modal: a dimmed overlay with a titled, dismissable card.
// Click the backdrop or the × to close. Used to tuck away secondary forms
// (e.g. file upload / cloud import) behind a button.
export default function Modal({ title, onClose, children }) {
  const { t } = useSettings();
  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.head}>
          <h2>{title}</h2>
          <button className={styles.close} onClick={onClose} aria-label={t("cancel")}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}
