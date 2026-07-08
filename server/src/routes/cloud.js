import { Router } from "express";
import jwt from "jsonwebtoken";
import config, { googleDriveEnabled } from "../config.js";
import { query } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireSubscription } from "../middleware/subscription.js";
import { encryptSecret, decryptSecret, isEncrypted } from "../secrets.js";

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO = "https://www.googleapis.com/oauth2/v2/userinfo";
// drive.file is a non-sensitive scope: the app only ever sees files the user
// explicitly picks in the Google Picker. Unlike drive.readonly it needs no Google
// verification, so any user (not just test users) can connect in production.
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/drive.file"].join(" ");

const router = Router();
const guard = [requireAuth, requireSubscription]; // browser-redirect callback stays public

function ensureEnabled(res) {
  if (!googleDriveEnabled()) {
    res.status(404).json({ error: "Google Drive integration is not configured" });
    return false;
  }
  return true;
}

// Loads the user's Google account, refreshing the access token if near expiry.
// Tokens live encrypted in the database (secrets.js); everything this returns
// carries the decrypted, usable values.
async function getGoogleAccount(userId) {
  const { rows } = await query(
    "SELECT * FROM cloud_accounts WHERE user_id = $1 AND provider = 'google'",
    [userId]
  );
  const account = rows[0];
  if (!account) return null;

  const wasPlaintext = !isEncrypted(account.access_token);
  account.access_token = decryptSecret(account.access_token);
  account.refresh_token = decryptSecret(account.refresh_token);
  // Undecryptable (encryption key rotated) → behave as not connected; the
  // user reconnects and fresh tokens are stored under the current key.
  if (account.access_token == null && account.refresh_token == null) return null;

  // One-time upgrade: re-store legacy plaintext rows encrypted.
  if (wasPlaintext && account.access_token) {
    await query("UPDATE cloud_accounts SET access_token = $1, refresh_token = $2 WHERE id = $3", [
      encryptSecret(account.access_token),
      account.refresh_token ? encryptSecret(account.refresh_token) : null,
      account.id,
    ]);
  }

  const fresh = account.expires_at && new Date(account.expires_at).getTime() > Date.now() + 60_000;
  if (fresh || !account.refresh_token) return account;

  const resp = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.cloud.google.clientId,
      client_secret: config.cloud.google.clientSecret,
      refresh_token: account.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  if (!resp.ok) throw new Error("Failed to refresh Google token");
  const tok = await resp.json();
  const expiresAt = new Date(Date.now() + (tok.expires_in || 3600) * 1000);
  await query(
    `UPDATE cloud_accounts SET access_token = $1, expires_at = $2, updated_at = now() WHERE id = $3`,
    [encryptSecret(tok.access_token), expiresAt, account.id]
  );
  account.access_token = tok.access_token;
  account.expires_at = expiresAt;
  return account;
}

// --- status: which providers are configured / connected for this user ---
router.get("/status", guard, async (req, res, next) => {
  try {
    if (!googleDriveEnabled()) return res.json({ google: { enabled: false, connected: false } });
    const { rows } = await query(
      "SELECT account_email FROM cloud_accounts WHERE user_id = $1 AND provider = 'google'",
      [req.user.id]
    );
    res.json({
      google: { enabled: true, connected: rows.length > 0, email: rows[0]?.account_email || null },
    });
  } catch (err) {
    next(err);
  }
});

// Only allow same-origin absolute paths as a post-connect return target — guards
// against open redirects (no "//host", no "http://…").
function safeReturnPath(value) {
  const p = typeof value === "string" ? value : "";
  return p.startsWith("/") && !p.startsWith("//") ? p : "/";
}

// --- start the OAuth flow: return the Google consent URL (client redirects) ---
router.get("/google/connect", guard, (req, res) => {
  if (!ensureEnabled(res)) return;
  const returnTo = safeReturnPath(req.query.return);
  const state = jwt.sign({ uid: req.user.id, provider: "google", returnTo }, config.jwtSecret, {
    expiresIn: "10m",
  });
  const params = new URLSearchParams({
    client_id: config.cloud.google.clientId,
    redirect_uri: config.cloud.google.redirectUri,
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  res.json({ url: `${GOOGLE_AUTH}?${params.toString()}` });
});

// --- OAuth callback (public: a browser redirect from Google; identity is in `state`) ---
router.get("/google/callback", async (req, res, next) => {
  try {
    if (!googleDriveEnabled()) return res.status(404).send("Google Drive integration is not configured");
    const { code, state, error } = req.query;
    if (error || !code || !state) return res.redirect("/?cloud=error");

    let payload;
    try {
      payload = jwt.verify(String(state), config.jwtSecret);
    } catch {
      return res.redirect("/?cloud=error");
    }

    const tokRes = await fetch(GOOGLE_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: String(code),
        client_id: config.cloud.google.clientId,
        client_secret: config.cloud.google.clientSecret,
        redirect_uri: config.cloud.google.redirectUri,
        grant_type: "authorization_code",
      }),
    });
    if (!tokRes.ok) return res.redirect("/?cloud=error");
    const tok = await tokRes.json();

    let email = null;
    try {
      const ui = await fetch(GOOGLE_USERINFO, {
        headers: { Authorization: `Bearer ${tok.access_token}` },
      });
      if (ui.ok) email = (await ui.json()).email || null;
    } catch {
      /* email is best-effort */
    }

    const expiresAt = new Date(Date.now() + (tok.expires_in || 3600) * 1000);
    // refresh_token only comes back on first consent — keep the existing one otherwise.
    await query(
      `INSERT INTO cloud_accounts (user_id, provider, account_email, access_token, refresh_token, expires_at)
       VALUES ($1, 'google', $2, $3, $4, $5)
       ON CONFLICT (user_id, provider)
       DO UPDATE SET account_email = EXCLUDED.account_email,
                     access_token  = EXCLUDED.access_token,
                     refresh_token = COALESCE(EXCLUDED.refresh_token, cloud_accounts.refresh_token),
                     expires_at    = EXCLUDED.expires_at,
                     updated_at    = now()`,
      [payload.uid, email, encryptSecret(tok.access_token), tok.refresh_token ? encryptSecret(tok.refresh_token) : null, expiresAt]
    );
    // Send the user back where they started the connect from (e.g. the course's
    // Files tab), re-validating the path since state, though signed, came from us.
    res.redirect(safeReturnPath(payload.returnTo));
  } catch (err) {
    next(err);
  }
});

router.post("/google/disconnect", guard, async (req, res, next) => {
  try {
    await query("DELETE FROM cloud_accounts WHERE user_id = $1 AND provider = 'google'", [req.user.id]);
    res.json({ disconnected: true });
  } catch (err) {
    next(err);
  }
});

// --- vend everything the in-browser Google Picker needs ---
// The Picker runs client-side, so it needs a live access token (we mint/refresh
// it from the stored refresh token), the Picker API key, and the app id (the
// Google Cloud project number, which is the client id prefix).
router.get("/google/picker-token", guard, async (req, res, next) => {
  try {
    if (!ensureEnabled(res)) return;
    const account = await getGoogleAccount(req.user.id);
    if (!account) return res.status(400).json({ error: "Google Drive not connected" });
    res.json({
      access_token: account.access_token,
      api_key: config.cloud.google.apiKey,
      app_id: (config.cloud.google.clientId || "").split("-")[0] || null,
    });
  } catch (err) {
    next(err);
  }
});

// Note: the actual file import happens client-side — the browser downloads the
// picked file with the Picker's token (which has drive.file access to it) and
// uploads it through the normal /courses/:id/files endpoint. The server only
// brokers OAuth and vends the Picker token above.

export default router;
