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
    model: process.env.ANTHROPIC_MODEL || "claude-opus-4-8",
  },
};

export const aiEnabled = () => Boolean(config.ai.apiKey);

export default config;
