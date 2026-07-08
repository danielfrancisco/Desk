import crypto from "node:crypto";
import config from "./config.js";

// At-rest encryption for third-party OAuth tokens (cloud_accounts). A database
// dump alone must not hand an attacker working Google credentials.
//
// AES-256-GCM with a random IV per value. The key comes from
// TOKEN_ENCRYPTION_KEY when set, otherwise it's derived from JWT_SECRET — note
// that rotating whichever secret is in use makes existing ciphertexts
// undecryptable; callers treat that as "not connected" and the user reconnects.
const key = crypto.scryptSync(
  process.env.TOKEN_ENCRYPTION_KEY || config.jwtSecret,
  "desk-cloud-token-v1",
  32
);

const PREFIX = "enc:v1:";

export function encryptSecret(plain) {
  if (plain == null) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

// Returns the plaintext, passing through legacy unencrypted values untouched,
// or null when the ciphertext can't be authenticated (wrong/rotated key).
export function decryptSecret(stored) {
  if (stored == null || !String(stored).startsWith(PREFIX)) return stored;
  try {
    const raw = Buffer.from(String(stored).slice(PREFIX.length), "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export const isEncrypted = (v) => typeof v === "string" && v.startsWith(PREFIX);
