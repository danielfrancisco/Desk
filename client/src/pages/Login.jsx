import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import { useT } from "../settings.jsx";
import Brand from "../components/Brand.jsx";
import styles from "./Login.module.css";

export default function Login() {
  const { user, login, register } = useAuth();
  const t = useT();
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "student" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (mode === "login") await login(form.email, form.password);
      else await register(form);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.page}>
      <form className={styles.card} onSubmit={submit}>
        <h1 className={styles.brand}>
          <Brand />
        </h1>
        <p className={styles.tagline}>{t("tagline")}</p>

        {mode === "register" && (
          <>
            <label className={styles.label}>
              {t("name")}
              <input value={form.name} onChange={set("name")} required />
            </label>
            <label className={styles.label}>
              {t("i_am_a")}
              <select value={form.role} onChange={set("role")}>
                <option value="student">{t("student")}</option>
                <option value="teacher">{t("teacher")}</option>
                <option value="admin">{t("admin")}</option>
              </select>
            </label>
          </>
        )}

        <label className={styles.label}>
          {t("email")}
          <input type="email" value={form.email} onChange={set("email")} required />
        </label>
        <label className={styles.label}>
          {t("password")}
          <input
            type="password"
            value={form.password}
            onChange={set("password")}
            minLength={8}
            required
          />
        </label>

        {error && <p className={styles.error}>{error}</p>}

        <button className={styles.submit} disabled={busy}>
          {busy ? "…" : mode === "login" ? t("log_in") : t("create_account")}
        </button>

        <button
          type="button"
          className={styles.switch}
          onClick={() => setMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login" ? t("switch_to_register") : t("switch_to_login")}
        </button>
      </form>
    </div>
  );
}
