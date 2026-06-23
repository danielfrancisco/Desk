import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth.jsx";
import { useSettings } from "../settings.jsx";
import styles from "./ProfileMenu.module.css";

// Avatar in the header that opens a dropdown with the user's name + role,
// Settings, and Log out — keeping the top bar uncluttered.
export default function ProfileMenu({ onOpenSettings }) {
  const { user, logout } = useAuth();
  const { t } = useSettings();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  const initials =
    (user.name || "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "?";

  useEffect(() => {
    if (!open) return undefined;
    const onClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [open]);

  return (
    <div className={styles.wrap} ref={ref}>
      <button
        className={styles.avatar}
        onClick={() => setOpen((v) => !v)}
        aria-label={user.name}
        title={user.name}
      >
        {initials}
      </button>
      {open && (
        <div className={styles.panel}>
          <div className={styles.identity}>
            <span className={styles.name}>{user.name}</span>
            <span className={styles.role}>{t(user.role)}</span>
          </div>
          <button
            className={styles.item}
            onClick={() => {
              setOpen(false);
              onOpenSettings();
            }}
          >
            {t("settings")}
          </button>
          <button className={`${styles.item} ${styles.logout}`} onClick={logout}>
            {t("log_out")}
          </button>
        </div>
      )}
    </div>
  );
}
