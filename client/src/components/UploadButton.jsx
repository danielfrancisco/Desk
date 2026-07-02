import { useSettings } from "../settings.jsx";
import styles from "./UploadButton.module.css";

// Upload glyph: an arrow rising into an open tray. Inherits the button's colour
// via currentColor, so no extra theming is needed.
export function UploadIcon({ size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M17 8l-5-5-5 5" />
      <path d="M12 3v12" />
    </svg>
  );
}

// The button that opens a file-upload popup. Brand-coloured pill with the upload
// glyph; used wherever teachers/students add files. Always type="button" so it
// never accidentally submits an enclosing form.
export default function UploadButton({ label, onClick }) {
  const { t } = useSettings();
  return (
    <button type="button" className={styles.uploadBtn} onClick={onClick}>
      <UploadIcon />
      <span>{label || t("upload")}</span>
    </button>
  );
}
