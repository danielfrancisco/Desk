import { useState } from "react";
import { Outlet, Link } from "react-router-dom";
import Assistant from "./Assistant.jsx";
import SettingsModal from "./SettingsModal.jsx";
import NotificationsBell from "./NotificationsBell.jsx";
import ProfileMenu from "./ProfileMenu.jsx";
import Brand from "./Brand.jsx";
import styles from "./Layout.module.css";

export default function Layout() {
  const [showSettings, setShowSettings] = useState(false);

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <Link to="/" className={styles.brand}>
          <Brand />
        </Link>
        <div className={styles.userBox}>
          <NotificationsBell />
          <ProfileMenu onOpenSettings={() => setShowSettings(true)} />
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
