// Outbound email. No SMTP transport is wired up yet, so messages are written to
// the server log — in demo/self-hosted setups you retrieve the link from there.
// To send real email, drop a transport (nodemailer, Resend, SES, …) into send()
// and everything below keeps working unchanged.
async function send({ to, subject, text }) {
  console.log(`[email] to=${to} subject=${JSON.stringify(subject)}\n${text}`);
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
