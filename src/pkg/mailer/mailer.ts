/**
 * External mail adapter (T023) — the platform's email integration lives in
 * `pkg/` per the constitution: modules never touch the transport directly.
 * Transports: `console` (dev: emails land in the structured log, zero external
 * deps), `smtp` (classic SMTP credentials), `resend` and `brevo` (HTTPS APIs —
 * managed hosts such as Railway block outbound SMTP ports, so production uses
 * one of those). Every sent message is also recorded in `mailOutbox` (test
 * seam, US1+).
 */
import nodemailer from 'nodemailer';
import type { AppConfig } from '../../lib/config/config.js';
import { logger } from '../../lib/logger/logger.js';

export type SentMail = { to: string; subject: string; code?: string; link?: string };

/** In-memory record of sent mail — used by integration tests only. */
export const mailOutbox: SentMail[] = [];

export type Mailer = {
  sendVerificationEmail(user: { email: string }, code: string): Promise<void>;
  sendPasswordResetEmail(user: { email: string }, code: string): Promise<void>;
};

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const MAIL_TIMEOUT_MS = 10_000;

/**
 * "Orders <no-reply@example.com>" → Brevo's `sender` object. A bare address is
 * accepted too, so MAIL_FROM works for both transports unchanged.
 */
function parseSender(from: string): { name?: string; email: string } {
  const match = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(from);
  if (match === null) return { email: from.trim() };
  const name = (match[1] ?? '').trim();
  const email = (match[2] ?? from).trim();
  return name.length > 0 ? { name, email } : { email };
}

/** Injected for tests; production uses the global fetch (Node >= 22). */
type MailerDeps = { fetchImpl?: typeof fetch };

export function createMailer(config: AppConfig, deps: MailerDeps = {}): Mailer {
  const doFetch = deps.fetchImpl ?? fetch;
  // "10m" → "10 minutes" so the email text tracks AUTH_CODE_TTL.
  const codeTtlMinutes = config.auth.codeTtl.endsWith('m')
    ? `${config.auth.codeTtl.slice(0, -1)} minutes`
    : config.auth.codeTtl;
  const smtp =
    config.mail.transport === 'smtp'
      ? nodemailer.createTransport({
          host: config.mail.host,
          port: config.mail.port,
          secure: config.mail.port === 465,
          auth:
            config.mail.user && config.mail.password
              ? { user: config.mail.user, pass: config.mail.password }
              : undefined,
        })
      : null;

  async function sendViaResend(to: string, subject: string, html: string): Promise<void> {
    const response = await doFetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.mail.resendApiKey ?? ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: config.mail.from, to: [to], subject, html }),
      signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      logger.error(
        { status: response.status, detail: detail.slice(0, 300) },
        'mail.resend_send_failed',
      );
      throw new Error(`Resend rejected the email (HTTP ${response.status})`);
    }
  }

  async function sendViaBrevo(to: string, subject: string, html: string): Promise<void> {
    const response = await doFetch(BREVO_ENDPOINT, {
      method: 'POST',
      headers: {
        'api-key': config.mail.brevoApiKey ?? '',
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: parseSender(config.mail.from),
        to: [{ email: to }],
        subject,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      logger.error(
        { status: response.status, detail: detail.slice(0, 300) },
        'mail.brevo_send_failed',
      );
      throw new Error(`Brevo rejected the email (HTTP ${response.status})`);
    }
  }

  async function send(to: string, subject: string, html: string, code?: string): Promise<void> {
    mailOutbox.push({ to, subject, code });
    if (config.mail.transport === 'resend') {
      await sendViaResend(to, subject, html);
      return;
    }
    if (config.mail.transport === 'brevo') {
      await sendViaBrevo(to, subject, html);
      return;
    }
    if (!smtp) {
      // Dev console transport: the code must be visible in the log.
      logger.info({ to, subject, code }, 'mail.sent_via_console_transport');
      // Plain-text line so managed-log viewers (Railway, Render) that collapse
      // JSON attributes still show the code verbatim for easy copy/paste.
      if (code) process.stdout.write(`AUTH_CODE ${code}\n`);
      return;
    }
    await smtp.sendMail({ from: config.mail.from, to, subject, html });
  }

  return {
    async sendVerificationEmail(user, code) {
      await send(
        user.email,
        'Your Orders verification code',
        `<p>Welcome! Your verification code is:</p>` +
          `<p style="font-size:28px;letter-spacing:6px;font-weight:bold">${code}</p>` +
          `<p>The code expires in ${codeTtlMinutes}. If you did not sign up, ignore this email.</p>`,
        code,
      );
    },
    async sendPasswordResetEmail(user, code) {
      await send(
        user.email,
        'Your Orders password reset code',
        `<p>Use this code to reset your password:</p>` +
          `<p style="font-size:28px;letter-spacing:6px;font-weight:bold">${code}</p>` +
          `<p>The code expires in ${codeTtlMinutes}. If you did not request a reset, ignore this email.</p>`,
        code,
      );
    },
  };
}
