import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useSettings } from "../settings.jsx";
import styles from "./Subscribe.module.css";

// The billing page. Desk is billed to the ORGANIZATION (per student seat) —
// students and teachers never pay Desk directly, so for them this page only
// explains that the school's subscription isn't active; the admin gets the
// actual checkout.
export default function Subscribe() {
  const { user, loading, logout, refresh } = useAuth();
  const { t, price } = useSettings();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [billing, setBilling] = useState(null);

  const isAdmin = user?.role === "admin";

  useEffect(() => {
    if (user) api.get("/billing/status").then(setBilling).catch(() => {});
  }, [user]);

  // Back from Stripe Checkout: the webhook activates the organization, so poll
  // until the subscription shows up, then refresh the session.
  const paymentSuccess = params.get("success") === "1";
  useEffect(() => {
    if (!paymentSuccess || !user || user.subscription_active) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      const d = await api.get("/billing/status").catch(() => null);
      if (d?.active || tries >= 10) {
        clearInterval(timer);
        if (d?.active) refresh();
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [paymentSuccess, user]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <p style={{ padding: "2rem" }}>{t("loading")}</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.subscription_active) return <Navigate to="/" replace />;

  const subscribe = async () => {
    setError("");
    setBusy(billing?.stripe ? "redirecting" : "activating");
    try {
      const d = await api.post("/billing/checkout");
      if (d.url) {
        window.location.href = d.url;
        return;
      }
      if (d.activated) await refresh();
    } catch (err) {
      setError(err.message);
      setBusy("");
    }
  };

  // Students and teachers: the school provides Desk; nothing to buy here.
  if (!isAdmin) {
    return (
      <div className={styles.page}>
        <div className={styles.card}>
          <h1 className={styles.brand}>{t("paywall_member_title")}</h1>
          <p className={styles.sub}>
            {t("paywall_member_sub", { org: user.organization?.name || "" })}
          </p>
          <p className={styles.demoNote}>{t("paywall_member_note")}</p>
          <button className={styles.switchUser} onClick={logout}>
            {t("paywall_switch", { name: user.name })}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <h1 className={styles.brand}>{t("paywall_title")}</h1>
        <p className={styles.sub}>{t("paywall_admin_sub", { org: user.organization?.name || "" })}</p>

        <p className={styles.price}>
          {price}
          <span className={styles.perMonth}>{t("per_month")}</span>
        </p>
        {billing?.seats != null && (
          <p className={styles.sub}>{t("billing_seats", { n: billing.seats })}</p>
        )}

        <ul className={styles.planList}>
          <li>{t("plan_feat1")}</li>
          <li>{t("plan_feat2")}</li>
          <li>{t("plan_feat3")}</li>
          <li>{t("plan_feat4")}</li>
        </ul>

        {paymentSuccess && !error && (
          <p className={styles.successNote}>{t("paywall_success")}</p>
        )}
        {error && <p className={styles.error}>{error}</p>}

        <button className={styles.subscribeBtn} onClick={subscribe} disabled={Boolean(busy)}>
          {busy ? t(busy) : t("subscribe", { price })}
        </button>

        <p className={styles.demoNote}>{t("billed_to_org")}</p>
        {billing && !billing.stripe && <p className={styles.demoNote}>{t("paywall_demo_note")}</p>}

        <button className={styles.switchUser} onClick={logout}>
          {t("paywall_switch", { name: user.name })}
        </button>
      </div>
    </div>
  );
}
