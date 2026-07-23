import { Link } from "react-router-dom";
import { useAuth } from "../auth.jsx";
import { useSettings } from "../settings.jsx";
import { LANGUAGES } from "../i18n.js";
import Brand from "../components/Brand.jsx";
import styles from "./Landing.module.css";

const CAPABILITIES = ["courses", "assignments", "tests", "grades", "files", "announcements"];

function CapabilityIcon({ name }) {
  const paths = {
    courses: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
        <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v15h4.5a2.5 2.5 0 0 1 2.5 2.5z" />
      </>
    ),
    assignments: (
      <>
        <path d="M9 5h10a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V8" />
        <path d="M4 3h7v7H4zM10 14h6M10 18h6" />
      </>
    ),
    tests: (
      <>
        <path d="M7 3h10v4H7zM5 5H4v16h16V5h-1" />
        <path d="m8 14 2.2 2.2L16 10.5" />
      </>
    ),
    grades: (
      <>
        <path d="M4 19V9M10 19V5M16 19v-7M22 19H2" />
        <path d="m16 5 1.1 2.2 2.4.4-1.7 1.7.4 2.4-2.2-1.1-2.2 1.1.4-2.4-1.7-1.7 2.4-.4z" />
      </>
    ),
    files: (
      <>
        <path d="M5 3h9l5 5v13H5z" />
        <path d="M14 3v5h5M8 13h8M8 17h6" />
      </>
    ),
    announcements: (
      <>
        <path d="M4 10v4h4l8 4V6L8 10zM8 14l1.5 6h3L11 15.5" />
        <path d="M19 9a4.5 4.5 0 0 1 0 6" />
      </>
    ),
  };

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export default function Landing() {
  const { user } = useAuth();
  const { settings, update, t, price } = useSettings();
  const ctaHref = user ? "/" : "/login?mode=register";
  const ctaLabel = user ? t("go_dashboard") : t("landing_cta");

  return (
    <div className={styles.page}>
      <header className={styles.nav}>
        <span className={styles.brand}>
          <Brand />
        </span>
        <nav className={styles.navLinks} aria-label={t("landing_nav_label")}>
          <a href="#demo">{t("landing_nav_demo")}</a>
          <a href="#features">{t("landing_nav_features")}</a>
          <a href="#pricing">{t("pricing_title")}</a>
        </nav>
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
        <div className={styles.heroActions}>
          <Link to={ctaHref} className={styles.cta}>
            {ctaLabel}
          </Link>
        </div>
      </section>

      <section className={styles.showcase} id="demo">
        <div className={styles.sectionIntro}>
          <span className={styles.sectionKicker}>{t("landing_demo_kicker")}</span>
          <h2>{t("landing_demo_title")}</h2>
          <p>{t("landing_demo_body")}</p>
        </div>

        <div className={styles.productFrame} role="img" aria-label={t("landing_demo_alt")}>
          <div className={styles.productBar}>
            <span className={styles.productAddress}>desk.app</span>
            <span className={styles.productAvatar}>MT</span>
          </div>
          <div className={styles.productBody}>
            <div className={styles.productMain}>
              <div className={`${styles.productScreen} ${styles.coursesScreen}`}>
                <div className={styles.productHeading}>
                  <div>
                    <span className={styles.mockEyebrow}>{t("landing_demo_workspace")}</span>
                    <h3>{t("landing_demo_courses")}</h3>
                  </div>
                  <span className={styles.mockButton}>{t("landing_demo_new_course")}</span>
                </div>
                <div className={styles.courseGrid}>
                  <article className={styles.courseCard}>
                    <span className={styles.courseAccent} />
                    <strong>{t("landing_demo_course1")}</strong>
                    <p>{t("landing_demo_course1_body")}</p>
                    <small>{t("landing_demo_course_meta")}</small>
                  </article>
                  <article className={styles.courseCard}>
                    <span className={`${styles.courseAccent} ${styles.courseAccentAlt}`} />
                    <strong>{t("landing_demo_course2")}</strong>
                    <p>{t("landing_demo_course2_body")}</p>
                    <small>{t("landing_demo_course_meta")}</small>
                  </article>
                </div>
              </div>
              <div className={`${styles.productScreen} ${styles.assignmentsScreen}`}>
                <div className={styles.mockBreadcrumb}>
                  {t("landing_demo_courses")} <span>/</span> {t("landing_demo_course1")}
                </div>
                <h3>{t("landing_demo_course1")}</h3>
                <div className={styles.mockTabs}>
                  <span>{t("landing_demo_overview")}</span>
                  <span className={styles.mockTabActive}>{t("landing_cap_assignments_title")}</span>
                  <span>{t("landing_cap_files_title")}</span>
                </div>
                <div className={styles.emptyAssignments}>
                  <span aria-hidden="true">✓</span>
                  <strong>{t("landing_demo_empty_title")}</strong>
                  <p>{t("landing_demo_empty_body")}</p>
                </div>
              </div>
            </div>
            <div className={styles.assistantMock}>
              <div className={styles.assistantHeader}>
                <span className={styles.assistantSpark}>✦</span>
                {t("assistant_title")}
                <span className={styles.assistantOnline} />
              </div>
              <div className={styles.assistantMessages}>
                <p className={styles.mockUserMessage}>{t("landing_demo_prompt")}</p>
                <div className={styles.mockAssistantMessage}>
                  <div className={styles.actionChips}>
                    <span>✓ {t("landing_demo_action1")}</span>
                    <span>✓ {t("landing_demo_action2")}</span>
                  </div>
                  <p>{t("landing_demo_reply")}</p>
                </div>
              </div>
              <div className={styles.assistantInput}>
                <span className={styles.inputTextArea}>
                  <span className={styles.inputDraft}>
                    {t("landing_demo_prompt_lead")}<span className={styles.inputDraftTail}>10.</span>
                    <i className={styles.typingCursor} aria-hidden="true" />
                  </span>
                  <span className={styles.inputPlaceholder}>{t("assistant_ph")}</span>
                </span>
                <span className={styles.mockSendButton} aria-hidden="true">↑</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.capabilities} id="features">
        <div className={styles.sectionIntro}>
          <span className={styles.sectionKicker}>{t("landing_cap_kicker")}</span>
          <h2>{t("landing_cap_title")}</h2>
          <p>{t("landing_cap_body")}</p>
        </div>
        <div className={styles.capabilityGrid}>
          {CAPABILITIES.map((name) => (
            <article key={name} className={styles.capability}>
              <span className={styles.capabilityIcon}><CapabilityIcon name={name} /></span>
              <div>
                <h3>{t(`landing_cap_${name}_title`)}</h3>
                <p>{t(`landing_cap_${name}_body`)}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className={styles.benefits}>
        <div className={styles.sectionIntro}>
          <span className={styles.sectionKicker}>{t("landing_benefits_kicker")}</span>
          <h2>{t("landing_benefits_title")}</h2>
        </div>
        <div className={styles.features}>
          {[1, 2, 3].map((n) => (
            <article key={n} className={styles.feature}>
              <span className={styles.featureNumber} aria-hidden="true">0{n}</span>
              <h3>{t(`feat${n}_title`)}</h3>
              <p>{t(`feat${n}_body`)}</p>
            </article>
          ))}
        </div>
      </section>

      <section className={styles.pricing} id="pricing">
        <span className={styles.sectionKicker}>{t("landing_pricing_kicker")}</span>
        <h2>{t("pricing_title")}</h2>
        <p className={styles.pricingSub}>{t("landing_pricing_body")}</p>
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
          <Link to={ctaHref} className={`${styles.cta} ${styles.ctaWide}`}>
            {ctaLabel}
          </Link>
        </div>
      </section>

      <section className={styles.finalCta}>
        <div className={styles.finalCtaInner}>
          <h2>{t("landing_final_title")}</h2>
          <p>{t("landing_final_body")}</p>
          <Link to={ctaHref} className={styles.ctaLight}>
            {ctaLabel}
          </Link>
        </div>
      </section>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerAbout}>
            <span className={styles.footerBrand}><Brand /></span>
            <p>{t("landing_footer_body")}</p>
          </div>
          <nav className={styles.footerLinks} aria-label={t("landing_footer_nav_label")}>
            <a href="#demo">{t("landing_nav_demo")}</a>
            <a href="#features">{t("landing_nav_features")}</a>
            <a href="#pricing">{t("pricing_title")}</a>
            <Link to="/login">{t("landing_login")}</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
