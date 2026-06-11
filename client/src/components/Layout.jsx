import { Outlet, Link } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import Assistant from "./Assistant.jsx";
import styles from "./Layout.module.css";

export default function Layout() {
  const { user, logout } = useAuth();

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <Link to="/" className={styles.brand}>
          Desk
        </Link>
        <div className={styles.userBox}>
          <span className={styles.userName}>
            {user.name} <span className={styles.role}>({user.role})</span>
          </span>
          <button className={styles.logout} onClick={logout}>
            Log out
          </button>
        </div>
      </header>
      <main className={styles.main}>
        <Outlet />
      </main>
      <Assistant />
    </div>
  );
}
