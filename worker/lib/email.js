/**
 * Email from the site, through Cloudflare Email Service (the `send_email`
 * binding EMAIL, wrangler.toml) from the address EMAIL_FROM. Without either,
 * the site sends no email and says so: callers offer the link to copy instead.
 * docs/accounts.md, Email.
 */

/** @param {{ EMAIL?: { send: Function }, EMAIL_FROM?: string }} env */
export function canEmail(env) {
  return Boolean(env.EMAIL && typeof env.EMAIL.send === 'function' && typeof env.EMAIL_FROM === 'string' && env.EMAIL_FROM.includes('@'));
}

/**
 * Sends one email. Throws an Error whose message says what went wrong, in
 * words an owner can act on.
 * @param {{ EMAIL?: { send: Function }, EMAIL_FROM?: string }} env
 * @param {{ to: string, subject: string, text: string, html?: string, replyTo?: string }} message
 */
export async function sendEmail(env, message) {
  if (!canEmail(env)) throw new Error('This site does not send email yet (docs/accounts.md, Email).');
  try {
    const result = await env.EMAIL.send({
      to: message.to,
      from: { email: env.EMAIL_FROM, name: 'Lai Siangtho' },
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
      ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    });
    return result?.messageId ?? null;
  } catch (err) {
    const code = /** @type {{ code?: string }} */ (err).code;
    const why = {
      E_SENDER_DOMAIN_NOT_AVAILABLE: 'the sending domain is not set up in Cloudflare Email Service',
      E_SENDER_DOMAIN_NOT_CONFIGURED: 'Email Sending is not set up for this account',
      E_SENDER_NOT_VERIFIED: `${env.EMAIL_FROM} is not an allowed sender`,
      E_EMAIL_SENDING_NOT_READY: 'the domain is still being set up; try again later',
      E_RATE_LIMIT_EXCEEDED: 'too many emails just now; try again later',
    }[code ?? ''];
    throw new Error(`The email was not sent: ${why ?? String(/** @type {Error} */ (err).message ?? err)}.`);
  }
}

/** Text made safe to put in HTML. @param {string} text */
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** "k••••@gmail.com": enough to know which address it went to. @param {string} email */
export function maskEmail(email) {
  const [name, domain] = email.split('@');
  return `${name.slice(0, 1)}${'•'.repeat(Math.max(2, Math.min(6, name.length - 1)))}@${domain}`;
}
