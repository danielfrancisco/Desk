import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useSettings, FONT_STACKS, FONT_SIZES } from "../settings.jsx";
import { fmtDate } from "../i18n.js";
import { formatGrade } from "../grading.js";
import ConfirmDialog from "../components/ConfirmDialog.jsx";
import styles from "./Admin.module.css";

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const DEFAULT_COLOR = "#3552d8";

const fmtBytes = (n) =>
  n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`;

// Everyone in the institution: change roles, suspend/restore, hand out
// password-reset links, and (for accounts without coursework) delete.
function UsersSection({ me }) {
  const { t } = useSettings();
  const [users, setUsers] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [resetInfo, setResetInfo] = useState(null); // { name, link, emailed }
  const [copied, setCopied] = useState(false);

  const load = () => api.get("/admin/users").then((d) => setUsers(d.users)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const act = async (fn) => {
    setError("");
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async (u) => {
    setError("");
    setBusy(true);
    try {
      const d = await api.post(`/admin/users/${u.id}/reset-password`);
      setResetInfo({ name: u.name, ...d });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const copyReset = () => {
    navigator.clipboard?.writeText(resetInfo.link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <section className={styles.card}>
      <h2>{t("section_users")}</h2>
      <p className={styles.hint}>{t("users_hint")}</p>
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={u.suspended_at ? styles.suspendedRow : undefined}>
                <td>
                  <strong>{u.name}</strong>
                  {u.id === me.id && <span className={styles.youTag}> {t("you_marker")}</span>}
                  <div className={styles.cellSub}>{u.email}</div>
                </td>
                <td>
                  {u.id === me.id ? (
                    <span>{t(u.role)}</span>
                  ) : (
                    <select
                      value={u.role}
                      aria-label={t("invite_role")}
                      disabled={busy}
                      onChange={(e) => act(() => api.patch(`/admin/users/${u.id}/role`, { role: e.target.value }))}
                    >
                      <option value="student">{t("student")}</option>
                      <option value="teacher">{t("teacher")}</option>
                      <option value="admin">{t("admin")}</option>
                    </select>
                  )}
                </td>
                <td>
                  {u.suspended_at ? (
                    <span className={styles.suspendedTag}>{t("status_suspended")}</span>
                  ) : (
                    <span className={styles.cellSub}>{t("status_active")}</span>
                  )}
                </td>
                <td className={styles.actionsCell}>
                  {u.id !== me.id && (
                    <>
                      <button
                        className={styles.smallBtn}
                        disabled={busy}
                        onClick={() =>
                          act(() => api.patch(`/admin/users/${u.id}/suspended`, { suspended: !u.suspended_at }))
                        }
                      >
                        {u.suspended_at ? t("restore") : t("suspend")}
                      </button>
                      <button className={styles.smallBtn} disabled={busy} onClick={() => resetPassword(u)}>
                        {t("reset_password_btn")}
                      </button>
                      <button className={styles.dangerBtn} disabled={busy} onClick={() => setConfirmDelete(u)}>
                        {t("delete_user_btn")}
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {resetInfo && (
        <div className={styles.resetBox}>
          <span className={styles.fieldLabel}>{t("reset_link_for", { name: resetInfo.name })}</span>
          <div className={styles.row}>
            <code className={styles.resetLink}>{resetInfo.link}</code>
            <button className={styles.smallBtn} onClick={copyReset}>
              {copied ? t("link_copied") : t("copy_link")}
            </button>
          </div>
          {resetInfo.emailed && <p className={styles.hint}>{t("reset_link_emailed")}</p>}
        </div>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title={t("confirm_delete_user_title")}
          message={t("confirm_delete_user_msg", { name: confirmDelete.name })}
          confirmLabel={t("delete_user_btn")}
          danger
          onConfirm={async () => {
            await api.delete(`/admin/users/${confirmDelete.id}`);
            setConfirmDelete(null);
            await load();
          }}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </section>
  );
}

// What kind of institution this org is. Drives the vocabulary everyone sees
// (teacher vs professor) and the capability map that gates modules — the
// change applies to the whole organization immediately.
function InstitutionSection() {
  const { t, branding, refreshBranding } = useSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const set = async (value) => {
    setError("");
    setBusy(true);
    try {
      await api.post("/branding", { institution_type: value });
      await refreshBranding();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.card}>
      <h2>{t("section_institution")}</h2>
      <p className={styles.hint}>{t("inst_hint")}</p>
      {error && <p className={styles.error}>{error}</p>}
      <label className={styles.field}>
        <span className={styles.fieldLabel}>{t("inst_type")}</span>
        <select
          value={branding.institution_type || "school"}
          onChange={(e) => set(e.target.value)}
          disabled={busy}
        >
          {["school", "college", "university"].map((k) => (
            <option key={k} value={k}>
              {t(`inst_${k}`)}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

// How grades are displayed platform-wide. Presets save on selection (like the
// typography selects); "Custom…" opens the escape-hatch editor. Raw points
// stay the stored truth, so switching schemes is always safe.
function GradingSection() {
  const { t, gradingScheme, refreshBranding } = useSettings();
  const preset = gradingScheme?.preset || "points";
  const [choice, setChoice] = useState(preset);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [custom, setCustom] = useState(() => ({
    kind: gradingScheme?.type === "letter" ? "letter" : "scale",
    min: gradingScheme?.min ?? 0,
    max: gradingScheme?.max ?? 10,
    pass: gradingScheme?.pass_mark ?? "",
    decimals: gradingScheme?.decimals ?? 1,
    bands: (gradingScheme?.bands || [])
      .map((b) => `${b.min} = ${b.label}`)
      .join("\n") || "90 = A\n80 = B\n70 = C\n60 = D\n0 = F",
  }));

  useEffect(() => setChoice(preset), [preset]);

  const submit = async (value) => {
    setError("");
    setBusy(true);
    try {
      await api.post("/branding", { grading_scheme: value });
      await refreshBranding();
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const pick = (value) => {
    setChoice(value);
    // "custom" waits for an explicit save; presets apply immediately
    // ("points" resets to the default, stored as no scheme at all).
    if (value !== "custom") submit(value === "points" ? "" : value);
  };

  const saveCustom = () =>
    submit(
      custom.kind === "letter"
        ? {
            type: "letter",
            bands: custom.bands
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => {
                const [min, ...rest] = line.split("=");
                return { min: Number(min.trim()), label: rest.join("=").trim() };
              }),
          }
        : {
            type: "scale",
            min: Number(custom.min),
            max: Number(custom.max),
            decimals: Number(custom.decimals),
            ...(custom.pass !== "" ? { pass_mark: Number(custom.pass) } : {}),
          }
    );

  return (
    <section className={styles.card}>
      <h2>{t("section_grading")}</h2>
      <p className={styles.hint}>{t("grading_hint")}</p>
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.row}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>{t("grading_scheme_label")}</span>
          <select value={choice} onChange={(e) => pick(e.target.value)} disabled={busy}>
            {["points", "percentage", "us_letter", "es_0_10", "latam_1_10", "custom"].map((k) => (
              <option key={k} value={k}>
                {t(`scheme_${k}`)}
              </option>
            ))}
          </select>
        </label>
        {saved && <span className={styles.hint}>{t("grading_saved")}</span>}
      </div>
      {choice === "custom" && (
        <>
          <div className={styles.row}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>{t("custom_kind")}</span>
              <select
                value={custom.kind}
                onChange={(e) => setCustom({ ...custom, kind: e.target.value })}
                disabled={busy}
              >
                <option value="scale">{t("custom_scale")}</option>
                <option value="letter">{t("custom_letter")}</option>
              </select>
            </label>
            {custom.kind === "scale" && (
              <>
                {[
                  ["min", "custom_min"],
                  ["max", "custom_max"],
                  ["pass", "custom_pass"],
                  ["decimals", "custom_decimals"],
                ].map(([field, label]) => (
                  <label key={field} className={styles.field}>
                    <span className={styles.fieldLabel}>{t(label)}</span>
                    <input
                      type="number"
                      value={custom[field]}
                      onChange={(e) => setCustom({ ...custom, [field]: e.target.value })}
                      disabled={busy}
                    />
                  </label>
                ))}
              </>
            )}
          </div>
          {custom.kind === "letter" && (
            <label className={styles.field}>
              <span className={styles.fieldLabel}>{t("custom_bands")}</span>
              <textarea
                rows={5}
                value={custom.bands}
                onChange={(e) => setCustom({ ...custom, bands: e.target.value })}
                disabled={busy}
              />
            </label>
          )}
          <div className={styles.row}>
            <button className={styles.smallBtn} onClick={saveCustom} disabled={busy}>
              {t("save")}
            </button>
          </div>
        </>
      )}
      <p className={styles.hint}>
        {t("grading_example", { raw: "85/100", display: formatGrade(85, 100, gradingScheme) })}
      </p>
    </section>
  );
}

// The organization's audit trail lives on its own page (/activity) — the log
// grows without bound, so the console just links to it.
function AuditSection() {
  const { t } = useSettings();
  return (
    <section className={styles.card}>
      <h2>{t("section_audit")}</h2>
      <p className={styles.hint}>{t("audit_hint")}</p>
      <Link to="/activity">{t("audit_view")} →</Link>
    </section>
  );
}

// The admin home page: the organization's console — appearance, invites and
// billing (the org pays Desk per student seat; members never pay directly).
export default function Admin() {
  const { branding, refreshBranding, t, lang, price } = useSettings();
  const { user, refresh } = useAuth();
  const [color, setColor] = useState(branding.theme_color || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sub, setSub] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [invites, setInvites] = useState([]);
  const [inviteRole, setInviteRole] = useState("student");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteEmailed, setInviteEmailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [seatsSynced, setSeatsSynced] = useState(false);
  const [storage, setStorage] = useState(null);

  const loadInvites = () => api.get("/invites").then((d) => setInvites(d.invites)).catch(() => {});
  const loadBilling = () => api.get("/billing/status").then(setSub).catch(() => {});

  useEffect(() => {
    loadBilling();
    loadInvites();
    api.get("/admin/storage").then(setStorage).catch(() => {});
  }, []);

  const cancelSub = async () => {
    await api.post("/billing/cancel");
    await loadBilling();
    await refresh();
    setConfirmCancel(false);
  };

  const checkout = async () => {
    setError("");
    setBusy(true);
    try {
      const d = await api.post("/billing/checkout");
      if (d.url) {
        window.location.href = d.url;
        return;
      }
      if (d.activated) {
        await loadBilling();
        await refresh();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const syncSeats = async () => {
    setError("");
    setBusy(true);
    try {
      await api.post("/billing/sync-seats");
      await loadBilling();
      setSeatsSynced(true);
      setTimeout(() => setSeatsSynced(false), 2500);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const billingStatusLine = (s) => {
    if (!s) return "";
    if (s.status === "canceled" && s.ends_at) return t("sub_canceled_note", { date: fmtDate(s.ends_at, lang) });
    if (!s.active) return t("sub_expired");
    if (s.status === "trialing") return t("sub_trial_until", { date: fmtDate(s.ends_at, lang) });
    if (s.ends_at) return t("sub_until", { date: fmtDate(s.ends_at, lang) });
    return t("sub_active");
  };

  const genInvite = async () => {
    setError("");
    setBusy(true);
    setInviteEmailed(false);
    try {
      const d = await api.post("/invites", {
        role: inviteRole,
        email: inviteEmail.trim() || undefined,
      });
      if (d.emailed) {
        setInviteEmailed(true);
        setTimeout(() => setInviteEmailed(false), 3000);
      }
      setInviteEmail("");
      await loadInvites();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const revokeInvite = async (id) => {
    setBusy(true);
    try {
      await api.delete(`/invites/${id}`);
      await loadInvites();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const copyLink = (link) => {
    navigator.clipboard?.writeText(link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const save = async (patch) => {
    setError("");
    setBusy(true);
    try {
      await api.post("/branding", patch);
      await refreshBranding();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const saveColor = (value) => {
    if (value !== "" && !HEX_COLOR.test(value)) {
      setError(t("invalid_color"));
      return;
    }
    return save({ theme_color: value });
  };

  const uploadIcon = async (file) => {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("icon", file);
      await api.upload("/branding", fd);
      await refreshBranding();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const removeIcon = async () => {
    setBusy(true);
    try {
      await api.delete("/branding/icon");
      await refreshBranding();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // One active invite per role, so the generate button is off once that role
  // already has a live link (revoke it to make another).
  const roleTaken = invites.some((inv) => inv.role === inviteRole);

  return (
    <div className={styles.page}>
      <h1>{t("admin_heading")}</h1>
      <p className={styles.sub}>{t("admin_sub")}</p>
      {error && <p className={styles.error}>{error}</p>}

      <section className={styles.card}>
        <h2>{t("section_invites")}</h2>
        <p className={styles.hint}>{t("invites_hint")}</p>
        <div className={styles.row}>
          <select
            className={styles.roleSelect}
            aria-label={t("invite_role")}
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value)}
            disabled={busy}
          >
            <option value="student">{t("student")}</option>
            <option value="teacher">{t("teacher")}</option>
          </select>
          <input
            type="email"
            value={inviteEmail}
            placeholder={t("invite_email_optional")}
            onChange={(e) => setInviteEmail(e.target.value)}
            disabled={busy || roleTaken}
          />
          <button className={styles.smallBtn} onClick={genInvite} disabled={busy || roleTaken}>
            {t("generate_invite")}
          </button>
          {roleTaken && <span className={styles.hint}>{t("invite_active")}</span>}
          {copied && <span className={styles.hint}>{t("link_copied")}</span>}
          {inviteEmailed && <span className={styles.hint}>{t("invite_emailed")}</span>}
        </div>
        <div className={styles.inviteList}>
          {invites.map((inv) => {
            const link = `${window.location.origin}/login?invite=${inv.token}`;
            return (
              <div key={inv.id} className={styles.row}>
                <span className={styles.fieldLabel}>
                  {t(inv.role)} — {t("invite_expires", { date: fmtDate(inv.expires_at, lang) })}
                </span>
                <button className={styles.smallBtn} onClick={() => copyLink(link)} disabled={busy}>
                  {t("copy_link")}
                </button>
                <button className={styles.smallBtn} onClick={() => revokeInvite(inv.id)} disabled={busy}>
                  {t("revoke")}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <UsersSection me={user} />

      <InstitutionSection />

      <GradingSection />

      <section className={styles.card}>
        <h2>{t("section_logo")}</h2>
        <p className={styles.hint}>{t("logo_hint")}</p>
        <div className={styles.row}>
          {branding.icon && <img src={branding.icon} alt="" className={styles.iconPreview} />}
          <input
            type="file"
            accept="image/*"
            onChange={(e) => uploadIcon(e.target.files[0])}
            disabled={busy}
          />
          {branding.icon && (
            <button className={styles.smallBtn} onClick={removeIcon} disabled={busy}>
              {t("remove_icon")}
            </button>
          )}
        </div>
      </section>

      <section className={styles.card}>
        <h2>{t("section_colors")}</h2>
        <p className={styles.hint}>{t("color_hint")}</p>
        <p className={styles.fieldLabel}>{t("theme_color")}</p>
        <div className={styles.row}>
          <span
            className={styles.colorPreview}
            style={{ background: HEX_COLOR.test(color) ? color : DEFAULT_COLOR }}
          />
          <input
            className={styles.colorInput}
            value={color}
            placeholder={DEFAULT_COLOR}
            onChange={(e) => setColor(e.target.value.trim())}
          />
          <button className={styles.smallBtn} onClick={() => saveColor(color)} disabled={busy}>
            {t("save")}
          </button>
          <button
            className={styles.smallBtn}
            onClick={() => {
              setColor("");
              saveColor("");
            }}
            disabled={busy}
          >
            {t("reset_color")}
          </button>
        </div>
      </section>

      <section className={styles.card}>
        <h2>{t("section_typography")}</h2>
        <div className={styles.row}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t("font_family")}</span>
            <select
              value={branding.font_family || ""}
              onChange={(e) => save({ font_family: e.target.value })}
              disabled={busy}
            >
              <option value="">{t("font_default")}</option>
              {Object.keys(FONT_STACKS).map((key) => (
                <option key={key} value={key} style={{ fontFamily: FONT_STACKS[key] }}>
                  {t(`font_${key}`)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t("font_size")}</span>
            <select
              value={branding.font_size || ""}
              onChange={(e) => save({ font_size: e.target.value })}
              disabled={busy}
            >
              <option value="">{t("size_default")}</option>
              {Object.keys(FONT_SIZES).map((key) => (
                <option key={key} value={key}>
                  {t(`size_${key}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {sub && (
        <section className={styles.card}>
          <h2>{t("section_billing")}</h2>
          <p className={styles.hint}>{t("billing_hint", { price })}</p>
          <div className={styles.row}>
            <span>{billingStatusLine(sub)}</span>
            {sub.seats != null && (
              <span className={styles.fieldLabel}>{t("billing_seats", { n: sub.seats })}</span>
            )}
          </div>
          <div className={styles.row}>
            {(!sub.active || sub.status === "canceled") && (
              <button className={styles.smallBtn} onClick={checkout} disabled={busy}>
                {t("sub_renew")}
              </button>
            )}
            {sub.active && sub.stripe && sub.status === "active" && (
              <button className={styles.smallBtn} onClick={syncSeats} disabled={busy}>
                {t("sync_seats")}
              </button>
            )}
            {seatsSynced && <span className={styles.hint}>{t("seats_synced")}</span>}
          </div>
          {storage && (
            <p className={styles.hint}>
              {t("storage_usage", {
                used: fmtBytes(storage.used_bytes),
                quota: fmtBytes(storage.quota_mb * 1024 * 1024),
              })}
            </p>
          )}
          {!sub.stripe && <p className={styles.hint}>{t("paywall_demo_note")}</p>}
        </section>
      )}

      <AuditSection />

      {sub?.active && sub.status !== "canceled" && (
        <section className={`${styles.card} ${styles.dangerCard}`}>
          <h2 className={styles.dangerTitle}>{t("danger_zone")}</h2>
          <p className={styles.hint}>{t("danger_zone_sub")}</p>
          <div className={styles.row}>
            <span>{t("cancel_org_note")}</span>
            <button className={styles.dangerBtn} onClick={() => setConfirmCancel(true)}>
              {t("sub_cancel")}
            </button>
          </div>
        </section>
      )}

      {confirmCancel && (
        <ConfirmDialog
          title={t("sub_cancel")}
          message={t("confirm_cancel_sub")}
          confirmLabel={t("sub_cancel")}
          danger
          confirmPhrase={t("cancel_confirm_word")}
          phrasePrompt={t("confirm_cancel_phrase")}
          onConfirm={cancelSub}
          onClose={() => setConfirmCancel(false)}
        />
      )}
    </div>
  );
}
