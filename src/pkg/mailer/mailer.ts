/**
 * External mail adapter (T023) — the platform's email integration lives in
 * `pkg/` per the constitution: modules never touch the transport directly.
 * Transports: `console` (dev: emails land in the structured log, zero external
 * deps) and `smtp` (production path, real SMTP credentials from config).
 * Every sent message is also recorded in `mailOutbox` (test seam, US1+).
 */
import nodemailer from 'nodemailer';
import type { AppConfig } from '../../lib/config/config.js';
import { logger } from '../../lib/logger/logger.js';

export type SentMail = { to: string; subject: string; link?: string };

/** In-memory record of sent mail — used by integration tests only. */
export const mailOutbox: SentMail[] = [];

export type Mailer = {
  sendVerificationEmail(user: { email: string }, token: string): Promise<void>;
  sendPasswordResetEmail(user: { email: string }, token: string): Promise<void>;
};

export function createMailer(config: AppConfig): Mailer {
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

  async function send(to: string, subject: string, html: string, link?: string): Promise<void> {
    mailOutbox.push({ to, subject, link });
    if (!smtp) {
      // Dev console transport: the link must be visible in the log (quickstart S1/S5).
      logger.info({ to, subject, link }, 'mail.sent_via_console_transport');
      // Plain-text line so managed-log viewers (Railway, Render) that collapse
      // JSON attributes still show the URL verbatim for easy copy/paste.
      if (link) process.stdout.write(`VERIFY_LINK ${link}\n`);
      return;
    }
    await smtp.sendMail({ from: config.mail.from, to, subject, html });
  }

  return {
    async sendVerificationEmail(user, token) {
      // /verify is the WEB app's route (the link opens the frontend screen).
      const link = `${config.baseUrl}/verify?token=${encodeURIComponent(token)}`;
      await send(
        user.email,
        'Verify your email — Orders API',
        `<p>Welcome! Confirm your email:</p><a href="${link}">${link}</a>`,
        link,
      );
    },
    async sendPasswordResetEmail(user, token) {
      // /reset is the WEB app's route (the link opens the frontend screen).
      const link = `${config.baseUrl}/reset?token=${encodeURIComponent(token)}`;
      await send(
        user.email,
        'Reset your password — Orders API',
        `<p>Reset your password:</p><a href="${link}">${link}</a>`,
        link,
      );
    },
  };
}
