/**
 * Unit tests: config validation for the mail transports.
 * Boot must fail fast when a transport is selected without its credentials.
 */
import { describe, expect, it } from 'vitest';
import { createConfig } from '../../src/lib/config/config.js';

const base = { JWT_SECRET: 'test-secret-at-least-16-chars-long' };

describe('createConfig — mail transport guards', () => {
  it('defaults to the console transport', () => {
    const config = createConfig(base);
    expect(config.mail.transport).toBe('console');
  });

  it('accepts resend when RESEND_API_KEY is present', () => {
    const config = createConfig({
      ...base,
      MAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: 're_test_123',
    });
    expect(config.mail.transport).toBe('resend');
    expect(config.mail.resendApiKey).toBe('re_test_123');
  });

  it('rejects resend without RESEND_API_KEY', () => {
    expect(() => createConfig({ ...base, MAIL_TRANSPORT: 'resend' })).toThrow(
      /RESEND_API_KEY/,
    );
  });

  it('rejects smtp without SMTP_HOST', () => {
    expect(() => createConfig({ ...base, MAIL_TRANSPORT: 'smtp' })).toThrow(/SMTP_HOST/);
  });
});
