import { Link } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import { useSettings } from "../settings.jsx";
import { LANGUAGES } from "../i18n.js";
import Brand from "../components/Brand.jsx";
import styles from "./Landing.module.css";

export default function Landing() {
  const { user } = useAuth();
  const { settings, update, t, price } = useSettings();

  return (
    <div className={styles.page}>
      <header className={styles.nav}>
        <span className={styles.brand}>
          <Brand />
        </span>
        <div className={styles.navRight}>
          <div className={styles.langSwitch}>
            {Object.keys(LANGUAGES).map((code) => ( 
              <button
                key={code}
                className={settings.language === code ? styles.langActive : styles.lang}
                aria-pressed={settings.language === code}
                onClick={() => update({ language: code })}
              >
                {code.toUpperCase()}
              </button>
            ))}
          </div>
          <Link to="/login" className={styles.loginLink}>
            {t("landing_login")}
          </Link>
        </div>
      </header>

      <section className={styles.hero}>
        <span className={styles.eyebrow}>
          <span className={styles.sparks} aria-hidden="true">
            <span className={styles.sparkSm}>✦</span>
            <span className={styles.sparkLg}>✦</span>
            <span className={styles.sparkSm}>✦</span>
          </span>
          {t("tagline")}
        </span>
        <h1>{t("landing_hero")}</h1>
        <p className={styles.sub}>{t("landing_sub")}</p>
        {user ? (
          <Link to="/" className={styles.cta}>
            {t("go_dashboard")}
          </Link>
        ) : (
          <Link to="/login?mode=register" className={styles.cta}>
            {t("landing_cta")}
          </Link>
        )}
      </section>

      <section className={styles.features}>
        {[
          [1, ],
          [2, ],
          [3, ],
        ].map(([n, icon]) => (
          <div key={n} className={styles.feature}>
            <span className={styles.featureIcon} aria-hidden="true">
              {icon}
            </span>
            <h3>{t(`feat${n}_title`)}</h3>
            <p>{t(`feat${n}_body`)}</p>
          </div>
        ))}
      </section>

      <section className={styles.pricing}>
        <h2>{t("pricing_title")}</h2>
        <div className={styles.priceCard}>
          <p className={styles.price}>
            {price}
            <span className={styles.perMonth}>{t("per_month")}</span>
          </p>
          <p className={styles.billedNote}>{t("billed_to_org")}</p>
          <ul className={styles.planList}>
            <li>{t("plan_feat1")}</li>
            <li>{t("plan_feat2")}</li>
            <li>{t("plan_feat3")}</li>
            <li>{t("plan_feat4")}</li>
          </ul>
          <Link to="/login?mode=register" className={`${styles.cta} ${styles.ctaWide}`}>
            {t("landing_cta")}
          </Link>
        </div>
      </section>

      <footer className={styles.footer}>
        <span className={styles.footerBrand}>Desk </span> 
      </footer>
    </div>
  );
}
