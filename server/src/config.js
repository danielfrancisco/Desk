import "dotenv/config";

// JWT secrets that ship in examples/compose defaults — never acceptable where
// real accounts exist, since anyone who reads the repo can forge tokens.
const KNOWN_DEV_SECRETS = ["dev-only-secret-change-me", "change-me-in-production"];

const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgres://desk:desk_dev_password@localhost:5432/desk",
  jwtSecret: process.env.JWT_SECRET || "dev-only-secret-change-me",
  clientOrigin: process.env.CLIENT_ORIGIN || "http://localhost:5173",
  uploadDir: process.env.UPLOAD_DIR || "./uploads",
  seedDemoData: process.env.SEED_DEMO_DATA === "true",
  ai: {
    apiKey: process.env.ANTHROPIC_API_KEY || null,
    model: process.env.ANTHROPIC_MODEL,
  },
  billing: {
    // "stripe" (real payments) or "demo" (activating grants a free 30-day
    // pass). Explicit so a production deploy that forgets its Stripe keys
    // fails loudly instead of silently handing out demo passes.
    mode: process.env.BILLING_MODE || (process.env.STRIPE_SECRET_KEY ? "stripe" : "demo"),
    stripeSecretKey: process.env.STRIPE_SECRET_KEY || null,
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || null,
    // Per student seat, charged to the ORGANIZATION (school/college) — students
    // never pay Desk directly. Change priceUsd (one value) and the landing
    // page, paywall and the real Stripe charge all follow.
    priceUsd: 8,
    currency: "usd",
    trialDays: 30,
  },
  smtp: {
    // When host is unset, outbound mail (password resets, invites) is written
    // to the server log instead — fine for local dev, not for real users.
    host: process.env.SMTP_HOST || null,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true", // true = implicit TLS (port 465)
    user: process.env.SMTP_USER || null,
    pass: process.env.SMTP_PASS || null,
    from: process.env.SMTP_FROM || process.env.SMTP_USER || null,
  },
  storage: {
    // Combined size of a tenant's course files. Uploads beyond this are refused
    // (413) so one org can't fill the disk for everyone else.
    orgQuotaMb: Number(process.env.STORAGE_QUOTA_MB || 10240),
  },
  cloud: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || null,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || null,
      redirectUri:
        process.env.GOOGLE_REDIRECT_URI ||
        "http://localhost:8080/api/cloud/google/callback",
      // Required by the in-browser Google Picker (a separate credential from the
      // OAuth client id/secret). Without it the Picker won't open.
      apiKey: process.env.GOOGLE_API_KEY || null,
    },
  },
};

export const aiEnabled = () => Boolean(config.ai.apiKey);
export const smtpEnabled = () => Boolean(config.smtp.host);
export const stripeEnabled = () =>
  config.billing.mode === "stripe" && Boolean(config.billing.stripeSecretKey);
export const googleDriveEnabled = () =>
  Boolean(config.cloud.google.clientId && config.cloud.google.clientSecret);

// Refuses to boot on configurations that are actively dangerous rather than
// merely incomplete. Called once at startup.
export function validateConfig() {
  const problems = [];
  if (!["stripe", "demo"].includes(config.billing.mode)) {
    problems.push(`BILLING_MODE must be "stripe" or "demo" (got "${config.billing.mode}")`);
  }
  if (config.billing.mode === "stripe" && !config.billing.stripeSecretKey) {
    problems.push("BILLING_MODE=stripe requires STRIPE_SECRET_KEY");
  }
  // An unverified webhook would let anyone forge a "payment succeeded" event
  // and grant themselves a subscription — hard requirement, not a warning.
  if (config.billing.stripeSecretKey && !config.billing.stripeWebhookSecret) {
    problems.push(
      "STRIPE_SECRET_KEY is set but STRIPE_WEBHOOK_SECRET is not — unsigned webhooks would allow forged subscription activations"
    );
  }
  const insecureJwt = !process.env.JWT_SECRET || KNOWN_DEV_SECRETS.includes(config.jwtSecret);
  if (insecureJwt) {
    const msg =
      "JWT_SECRET is unset or a known default — tokens are forgeable. Generate one: openssl rand -hex 32";
    // Real payments or a production build must never run with a forgeable
    // secret; plain local dev gets a loud warning instead.
    if (process.env.NODE_ENV === "production" || config.billing.mode === "stripe") {
      problems.push(msg);
    } else {
      console.warn(`WARNING: ${msg}`);
    }
  }
  // Not dangerous, just crippling: real deployments without SMTP leave users
  // who forget their password stranded (reset links only reach the server log).
  if (!config.smtp.host && (process.env.NODE_ENV === "production" || config.billing.mode === "stripe")) {
    console.warn(
      "WARNING: SMTP is not configured — password reset and invite emails will only appear in the server log. Set SMTP_HOST/SMTP_USER/SMTP_PASS."
    );
  }
  if (problems.length) {
    throw new Error(`Refusing to start with an unsafe configuration:\n - ${problems.join("\n - ")}`);
  }
}

export default config;
