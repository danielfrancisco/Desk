import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import { useT } from "../settings.jsx";
import Brand from "../components/Brand.jsx";
import styles from "./Subscribe.module.css";

const PRICE = "$20";

export default function Subscribe() {
  const { user, loading, logout, refresh } = useAuth();
  const t = useT();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [stripeMode, setStripeMode] = useState(true);

  useEffect(() => {
    if (user) api.get("/billing/status").then((d) => setStripeMode(d.stripe)).catch(() => {});
  }, [user]);

  // Back from Stripe Checkout: the webhook activates the account, so poll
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
    setBusy(stripeMode ? "redirecting" : "activating");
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

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <h1 className={styles.brand}>{t("paywall_title")}</h1>
        <p className={styles.sub}>{t("paywall_sub", { price: PRICE })}</p>

        <p className={styles.price}>
          {PRICE}
          <span className={styles.perMonth}>{t("per_month")}</span>
        </p>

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
          {busy ? t(busy) : t("subscribe", { price: PRICE })}
        </button>

        {!stripeMode && <p className={styles.demoNote}>{t("paywall_demo_note")}</p>}

        <button className={styles.switchUser} onClick={logout}>
          {t("paywall_switch", { name: user.name })}
        </button>
      </div>
    </div>
  );
}
