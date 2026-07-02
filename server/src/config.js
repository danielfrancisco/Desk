import "dotenv/config";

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
    stripeSecretKey: process.env.STRIPE_SECRET_KEY || null,
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || null,
    // The amount charged is built inline from priceUsd at checkout — no
    // pre-created Stripe Price is needed. Change priceUsd (one value) and both
    // the displayed price and the real Stripe charge follow.
    priceUsd: 8,
    currency: "usd",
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
export const stripeEnabled = () => Boolean(config.billing.stripeSecretKey);
export const googleDriveEnabled = () =>
  Boolean(config.cloud.google.clientId && config.cloud.google.clientSecret);

export default config;
