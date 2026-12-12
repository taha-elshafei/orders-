/**
 * Unit tests: mailer adapter (console / SMTP / Resend).
 * The Resend path is exercised with an injected fetch — no network, no key.
 */
import { describe, expect, it, vi } from 'vitest';
import { createMailer, mailOutbox } from '../../src/pkg/mailer/mailer.js';
import { buildTestConfig } from '../helpers/test-env.js';

function resendConfig() {
  return buildTestConfig({
    MAIL_TRANSPORT: 'resend',
    RESEND_API_KEY: 're_test_123',
    MAIL_FROM: 'Orders <no-reply@example.com>',
    WEB_BASE_URL: 'https://orders-web-ashy.vercel.app',
  });
}

function fakeFetch(response: { ok: boolean; status?: number; body?: string }) {
  const status = response.status ?? (response.ok ? 200 : 500);
  const text = response.body ?? '';
  const impl = (): Promise<{ ok: boolean; status: number; text: () => Promise<string> }> =>
    Promise.resolve({ ok: response.ok, status, text: () => Promise.resolve(text) });
  return vi.fn(impl) as unknown as typeof fetch & { mock: { calls: unknown[][] } };
}

describe('createMailer — resend transport', () => {
  it('POSTs the verification email to the Resend API with the 6-digit code', async () => {
    const fetchImpl = fakeFetch({ ok: true });
    const mailer = createMailer(resendConfig(), { fetchImpl });

    await mailer.sendVerificationEmail({ email: 'user@test.local' }, 'tok en/+');

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_123');

    const body = JSON.parse(init.body as string) as {
      from: string;
      to: string[];
      subject: string;
      html: string;
    };
    expect(body.from).toBe('Orders <no-reply@example.com>');
    expect(body.to).toEqual(['user@test.local']);
    expect(body.subject).toContain('verification code');
    expect(body.html).toContain('tok en/+');
  });

  it('sends password-reset emails carrying the code', async () => {
    const fetchImpl = fakeFetch({ ok: true });
    const mailer = createMailer(resendConfig(), { fetchImpl });

    await mailer.sendPasswordResetEmail({ email: 'user@test.local' }, 'reset-token');

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { html: string };
    expect(body.html).toContain('reset-token');
    expect(body.html).toContain('reset your password');
  });

  it('throws when Resend rejects the message', async () => {
    const fetchImpl = fakeFetch({ ok: false, status: 422, body: '{"message":"bad"}' });
    const mailer = createMailer(resendConfig(), { fetchImpl });

    await expect(
      mailer.sendVerificationEmail({ email: 'user@test.local' }, 't'),
    ).rejects.toThrow(/HTTP 422/);
  });

  it('records every message in the test outbox', async () => {
    mailOutbox.length = 0;
    const mailer = createMailer(resendConfig(), { fetchImpl: fakeFetch({ ok: true }) });

    await mailer.sendVerificationEmail({ email: 'outbox@test.local' }, 'abc');

    expect(mailOutbox).toHaveLength(1);
    expect(mailOutbox[0]?.to).toBe('outbox@test.local');
    expect(mailOutbox[0]?.code).toBe('abc');
  });
});

describe('createMailer — brevo transport', () => {
  function brevoConfig() {
    return buildTestConfig({
      MAIL_TRANSPORT: 'brevo',
      BREVO_API_KEY: 'xkeysib-test',
      MAIL_FROM: 'Orders <no-reply@example.com>',
      WEB_BASE_URL: 'https://orders-web-ashy.vercel.app',
    });
  }

  it('POSTs the transactional email with Brevo sender/to/htmlContent shape', async () => {
    const fetchImpl = fakeFetch({ ok: true });
    const mailer = createMailer(brevoConfig(), { fetchImpl });

    await mailer.sendVerificationEmail({ email: 'someone@example.com' }, 'tok en/+');

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['api-key']).toBe('xkeysib-test');

    const body = JSON.parse(init.body as string) as {
      sender: { name?: string; email: string };
      to: { email: string }[];
      subject: string;
      htmlContent: string;
    };
    expect(body.sender).toEqual({ name: 'Orders', email: 'no-reply@example.com' });
    expect(body.to).toEqual([{ email: 'someone@example.com' }]); // any recipient, no domain needed
    expect(body.subject).toContain('verification code');
    expect(body.htmlContent).toContain('tok en/+');
  });

  it('accepts a bare MAIL_FROM address (no display name)', async () => {
    const fetchImpl = fakeFetch({ ok: true });
    const mailer = createMailer(
      buildTestConfig({
        MAIL_TRANSPORT: 'brevo',
        BREVO_API_KEY: 'xkeysib-test',
        MAIL_FROM: 'no-reply@example.com',
      }),
      { fetchImpl },
    );

    await mailer.sendPasswordResetEmail({ email: 'someone@example.com' }, 'r');

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { sender: unknown; htmlContent: string };
    expect(body.sender).toEqual({ email: 'no-reply@example.com' });
    expect(body.htmlContent).toContain('>r<');
  });

  it('throws when Brevo rejects the message', async () => {
    const fetchImpl = fakeFetch({ ok: false, status: 401, body: '{"message":"bad key"}' });
    const mailer = createMailer(brevoConfig(), { fetchImpl });

    await expect(
      mailer.sendVerificationEmail({ email: 'someone@example.com' }, 't'),
    ).rejects.toThrow(/HTTP 401/);
  });
});

describe('createMailer — console transport', () => {
  it('never touches the network and keeps the code for local/dev', async () => {
    const fetchImpl = fakeFetch({ ok: true });
    const mailer = createMailer(
      buildTestConfig({ WEB_BASE_URL: 'http://localhost:5173' }),
      { fetchImpl },
    );

    await mailer.sendVerificationEmail({ email: 'dev@test.local' }, 'dev-token');

    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
