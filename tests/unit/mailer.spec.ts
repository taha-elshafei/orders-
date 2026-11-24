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
    APP_BASE_URL: 'https://orders-web-ashy.vercel.app',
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
  it('POSTs the verification email to the Resend API with the web link', async () => {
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
    expect(body.subject).toContain('Verify your email');
    expect(body.html).toContain(
      'https://orders-web-ashy.vercel.app/verify?token=tok%20en%2F%2B',
    );
  });

  it('sends password-reset emails to the /reset web route', async () => {
    const fetchImpl = fakeFetch({ ok: true });
    const mailer = createMailer(resendConfig(), { fetchImpl });

    await mailer.sendPasswordResetEmail({ email: 'user@test.local' }, 'reset-token');

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { html: string };
    expect(body.html).toContain(
      'https://orders-web-ashy.vercel.app/reset?token=reset-token',
    );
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
    expect(mailOutbox[0]?.link).toBe(
      'https://orders-web-ashy.vercel.app/verify?token=abc',
    );
  });
});

describe('createMailer — console transport', () => {
  it('never touches the network and keeps the link for local/dev', async () => {
    const fetchImpl = fakeFetch({ ok: true });
    const mailer = createMailer(
      buildTestConfig({ APP_BASE_URL: 'http://localhost:5173' }),
      { fetchImpl },
    );

    await mailer.sendVerificationEmail({ email: 'dev@test.local' }, 'dev-token');

    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
