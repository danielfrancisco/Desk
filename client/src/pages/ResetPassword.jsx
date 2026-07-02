import { useState } from "react";
import { Navigate, Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import { useT } from "../settings.jsx";
import Brand from "../components/Brand.jsx";
import styles from "./Login.module.css";

export default function ResetPassword() {
  const { user, resetPassword } = useAuth();
  const t = useT();
  const [params] = useSearchParams();
  const token = params.get("token");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await resetPassword(token, password);
      // resetPassword logs the user in; the <Navigate> above then redirects.
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className={styles.page}>
      <form className={styles.card} onSubmit={submit}>
        <h1 className={styles.brand}>
          <Brand />
        </h1>
        <p className={styles.tagline}>{t("reset_heading")}</p>

        {token ? (
          <>
            <label className={styles.label}>
              {t("new_password")}
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                required
              />
            </label>
            {error && <p className={styles.error}>{error}</p>}
            <button className={styles.submit} disabled={busy}>
              {busy ? "…" : t("reset_password_btn")}
            </button>
          </>
        ) : (
          <p className={styles.error}>{t("reset_invalid")}</p>
        )}

        <Link to="/login" className={styles.switch}>
          {t("back_to_login")}
        </Link>
      </form>
    </div>
  );
}
