import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useT } from "../settings.jsx";
import Brand from "../components/Brand.jsx";
import styles from "./Login.module.css";

export default function Login() {
  const { user, login, register } = useAuth();
  const t = useT();
  const [params] = useSearchParams();
  const inviteToken = params.get("invite");
  const orgParam = params.get("org"); // an org's shareable student sign-up link
  // An invite link, an org sign-up link, or ?mode=register opens sign-up directly.
  const [mode, setMode] = useState(
    inviteToken || orgParam || params.get("mode") === "register" ? "register" : "login"
  );
  // Open sign-up is either joining an existing org (student, by code) or creating
  // a new one (you become its admin). Irrelevant when arriving via an invite.
  const [regKind, setRegKind] = useState("join");
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    orgCode: orgParam ? orgParam.toUpperCase() : "",
    orgName: "",
  });
  const [invite, setInvite] = useState(null); // { role, organization } once checked
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false); // a reset link was requested

  // Verify the invite link up front so we can show the role/organization and
  // reject a dead link before the user fills anything in.
  useEffect(() => {
    if (!inviteToken) return;
    api
      .get(`/invites/${inviteToken}`)
      .then((d) => setInvite({ role: d.role, organization: d.organization }))
      .catch(() => setError(t("invite_invalid")));
  }, [inviteToken]); // eslint-disable-line react-hooks/exhaustive-deps

  if (user) return <Navigate to="/" replace />;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const creatingOrg = mode === "register" && !inviteToken && regKind === "create";

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const { name, email, password, orgCode, orgName } = form;
      if (mode === "forgot") {
        await api.post("/auth/forgot", { email });
        setSent(true);
      } else if (mode === "login") await login(email, password);
      else if (inviteToken) await register({ name, email, password, invite: inviteToken });
      else if (regKind === "create") await register({ name, email, password, orgName });
      else await register({ name, email, password, orgCode });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const goMode = (next) => {
    setMode(next);
    setError("");
    setSent(false);
  };

  return (
    <div className={styles.page}>
      <form className={styles.card} onSubmit={submit}>
        <h1 className={styles.brand}>
          <Brand />
        </h1>
        <p className={styles.tagline}>{mode === "forgot" ? t("forgot_sub") : t("tagline")}</p>

        {mode === "register" && (
          <>
            {inviteToken ? (
              invite && (
                <p className={styles.tagline}>
                  {t("invited_to_org", { role: t(invite.role), org: invite.organization })}
                </p>
              )
            ) : creatingOrg ? (
              <>
                <label className={styles.label}>
                  {t("org_name")}
                  <input value={form.orgName} onChange={set("orgName")} required />
                </label>
                <button type="button" className={styles.switch} onClick={() => setRegKind("join")}>
                  {t("switch_to_join_org")}
                </button>
              </>
            ) : (
              <>
                <label className={styles.label}>
                  {t("org_code")}
                  <input
                    value={form.orgCode}
                    onChange={set("orgCode")}
                    placeholder={t("org_code_ph")}
                    required
                  />
                </label>
                <button type="button" className={styles.switch} onClick={() => setRegKind("create")}>
                  {t("switch_to_create_org")}
                </button>
              </>
            )}
            <label className={styles.label}>
              {t("name")}
              <input value={form.name} onChange={set("name")} required />
            </label>
          </>
        )}

        <label className={styles.label}>
          {t("email")}
          <input type="email" value={form.email} onChange={set("email")} required />
        </label>
        {mode !== "forgot" && (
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
        )}

        {mode === "forgot" && sent && <p className={styles.tagline}>{t("forgot_sent")}</p>}
        {error && <p className={styles.error}>{error}</p>}

        {!(mode === "forgot" && sent) && (
          <button className={styles.submit} disabled={busy}>
            {busy
              ? "…"
              : mode === "login"
                ? t("log_in")
                : mode === "forgot"
                  ? t("send_reset_link")
                  : creatingOrg
                    ? t("create_org_btn")
                    : t("create_account")}
          </button>
        )}

        {mode === "login" && (
          <button type="button" className={styles.switch} onClick={() => goMode("forgot")}>
            {t("forgot_password")}
          </button>
        )}

        <button
          type="button"
          className={styles.switch}
          onClick={() => goMode(mode === "login" ? "register" : "login")}
        >
          {mode === "forgot"
            ? t("back_to_login")
            : mode === "login"
              ? t("switch_to_register")
              : t("switch_to_login")}
        </button>
      </form>
    </div>
  );
}
