import { useState } from "react";
import { Outlet, Link } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import { useSettings } from "../settings.jsx";
import Assistant from "./Assistant.jsx";
import SettingsModal from "./SettingsModal.jsx";
import NotificationsBell from "./NotificationsBell.jsx";
import Brand from "./Brand.jsx";
import styles from "./Layout.module.css";

export default function Layout() {
  const { user, logout } = useAuth();
  const { t } = useSettings();
  const [showSettings, setShowSettings] = useState(false);

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <Link to="/" className={styles.brand}>
          <Brand />
        </Link>
        <div className={styles.userBox}>
          <span className={styles.userName}>
            {user.name} <span className={styles.role}>({t(user.role)})</span>
          </span>
          <NotificationsBell />
          <button
            className={styles.iconBtn}
            onClick={() => setShowSettings(true)}
            aria-label={t("settings")}
            title={t("settings")}
          >
            ⚙
          </button>
          <button className={styles.logout} onClick={logout}>
            {t("log_out")}
          </button>
        </div>
      </header>
      <main className={styles.main}>
        <Outlet />
      </main>
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      <Assistant />
    </div>
  );
}
