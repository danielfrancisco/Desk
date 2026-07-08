import nodemailer from "nodemailer";
import config, { smtpEnabled } from "./config.js";

// Outbound email. With SMTP_HOST configured, messages go out through nodemailer;
// otherwise they're written to the server log so local/dev setups keep working
// (retrieve the link from `docker compose logs server`).
let transport = null;
function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
  }
  return transport;
}

async function send({ to, subject, text }) {
  if (!smtpEnabled()) {
    console.log(`[email] to=${to} subject=${JSON.stringify(subject)}\n${text}`);
    return;
  }
  // A mail failure is logged, not thrown: the caller's action (reset requested,
  // invite created) already succeeded, and error details could leak into
  // responses meant to stay generic (e.g. /auth/forgot's anti-probing 200).
  try {
    await getTransport().sendMail({ from: config.smtp.from, to, subject, text });
  } catch (err) {
    console.error(`[email] failed to send to ${to}:`, err.message);
  }
}

export async function deliverPasswordReset(email, link) {
  await send({
    to: email,
    subject: "Reset your Desk password",
    text:
      `Someone requested a password reset for your Desk account.\n\n` +
      `Open this link to choose a new password (valid for 1 hour):\n${link}\n\n` +
      `If you didn't request this, you can safely ignore this email.`,
  });
}

export async function deliverInvite(email, { link, role, orgName }) {
  await send({
    to: email,
    subject: `You're invited to join ${orgName} on Desk`,
    text:
      `You've been invited to join ${orgName} on Desk as a ${role}.\n\n` +
      `Open this link to create your account:\n${link}\n\n` +
      `This invite is single-use and expires — if it has lapsed, ask your administrator for a new one.`,
  });
}
