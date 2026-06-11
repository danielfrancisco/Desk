import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import styles from "./Login.module.css";

export default function Login() {
  const { user, login, register } = useAuth();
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
        <h1 className={styles.brand}>Desk</h1>
        <p className={styles.tagline}>The AI first learning platform</p>

        {mode === "register" && (
          <>
            <label className={styles.label}>
              Name
              <input value={form.name} onChange={set("name")} required />
            </label>
            <label className={styles.label}>
              I am a…
              <select value={form.role} onChange={set("role")}>
                <option value="student">Student</option>
                <option value="teacher">Teacher</option>
              </select>
            </label>
          </>
        )}

        <label className={styles.label}>
          Email
          <input type="email" value={form.email} onChange={set("email")} required />
        </label>
        <label className={styles.label}>
          Password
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
          {busy ? "…" : mode === "login" ? "Log in" : "Create account"}
        </button>

        <button
          type="button"
          className={styles.switch}
          onClick={() => setMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login"
            ? "New here? Create an account"
            : "Already have an account? Log in"}
        </button>
      </form>
    </div>
  );
}
