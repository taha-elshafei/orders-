/**
 * Typed, validated application configuration (T005).
 * Every key from .env.example is parsed and validated here via zod.
 * Boot fails fast with a clear message on missing/invalid values.
 */
import 'dotenv/config';
import { z } from 'zod';

const TTL_PATTERN = /^([1-9][0-9]*)(s|m|h|d)$/;

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  DB_CLIENT: z.literal('pg').default('pg'),
  DB_HOST: z.string().min(1).default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
  DB_USER: z.string().min(1).default('postgres'),
  DB_PASSWORD: z.string().default(''),
  DB_NAME: z.string().min(1).default('orders'),
  // Managed Postgres providers (e.g. Aiven) require TLS connections.
  DB_SSL: z.enum(['true', 'false']).default('false'),

  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET must be at least 16 characters (use a long random string)'),
  ACCESS_TOKEN_TTL: z.string().regex(TTL_PATTERN, 'TTL format: <n>s|m|h|d').default('15m'),
  REFRESH_TOKEN_TTL: z.string().regex(TTL_PATTERN, 'TTL format: <n>s|m|h|d').default('7d'),
  // Emailed one-time codes (registration verification + password reset).
  AUTH_CODE_TTL: z.string().regex(TTL_PATTERN, 'TTL format: <n>s|m|h|d').default('10m'),
  AUTH_CODE_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  PASSWORD_MIN_LENGTH: z.coerce.number().int().min(6).max(128).default(8),

  MAIL_TRANSPORT: z.enum(['console', 'smtp', 'resend', 'brevo']).default('console'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  // Resend HTTPS API (managed hosts block outbound SMTP ports).
  RESEND_API_KEY: z.string().optional(),
  // Brevo HTTPS API. Brevo accepts a SINGLE verified sender address, so it
  // can deliver to any recipient without owning a domain (Resend's shared
  // onboarding domain cannot).
  BREVO_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().default('Orders API <no-reply@orders.local>'),

  RATE_LOGIN_MAX: z.coerce.number().int().min(1).default(5),
  RATE_LOGIN_WINDOW_MS: z.coerce.number().int().min(1000).default(900_000),
  RATE_GENERIC_MAX: z.coerce.number().int().min(1).default(3),
  RATE_GENERIC_WINDOW_MS: z.coerce.number().int().min(1000).default(3_600_000),

  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  // Where the WEB app lives — the SPA origin. ONE variable drives every
  // URL the API hands out: emailed verification/reset links and Stripe's
  // success/cancel URLs (003-cart-ordering, research D1).
  WEB_BASE_URL: z.string().url().default('http://localhost:5173'),

  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().optional(),

  // Payments (Stripe adapter, 003-cart-ordering): test-mode key only.
  // Optional — card checkout degrades to PAYMENT_PROVIDER_ERROR when absent.
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
});

/** Transport-specific requirements: fail fast at boot instead of at first email. */
const envSchemaChecked = envSchema.superRefine((env, ctx) => {
  if (env.MAIL_TRANSPORT === 'resend' && (env.RESEND_API_KEY ?? '').length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['RESEND_API_KEY'],
      message: 'RESEND_API_KEY is required when MAIL_TRANSPORT=resend',
    });
  }
  if (env.MAIL_TRANSPORT === 'brevo' && (env.BREVO_API_KEY ?? '').length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['BREVO_API_KEY'],
      message: 'BREVO_API_KEY is required when MAIL_TRANSPORT=brevo',
    });
  }
  if (env.MAIL_TRANSPORT === 'smtp' && (env.SMTP_HOST ?? '').length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['SMTP_HOST'],
      message: 'SMTP_HOST is required when MAIL_TRANSPORT=smtp',
    });
  }
});

export type AppConfig = {
  env: 'development' | 'test' | 'production';
  port: number;
  db: {
    client: 'pg';
    host: string;
    port: number;
    user: string;
    password: string;
    name: string;
    ssl: boolean;
  };
  auth: {
    jwtSecret: string;
    accessTokenTtl: string;
    refreshTokenTtl: string;
    codeTtl: string;
    codeMaxAttempts: number;
    passwordMinLength: number;
  };
  mail: {
    transport: 'console' | 'smtp' | 'resend' | 'brevo';
    host?: string;
    port: number;
    user?: string;
    password?: string;
    /** Resend HTTPS API key (MAIL_TRANSPORT=resend). */
    resendApiKey?: string;
    /** Brevo HTTPS API key (MAIL_TRANSPORT=brevo). */
    brevoApiKey?: string;
    from: string;
  };
  rate: {
    login: { max: number; windowMs: number };
    generic: { max: number; windowMs: number };
  };
  /** Browser origins allowed to call the API with credentials (CSV env). */
  cors: {
    origins: string[];
  };
  /** The web app's origin — Stripe redirects back to these pages (D1). */
  webBaseUrl: string;
  admin: {
    email?: string;
    password?: string;
  };
  /** Stripe test-mode credentials; absence disables card checkout (D10). */
  payment: {
    stripeSecretKey?: string;
  };
};

/** Parses a raw environment object into a typed AppConfig (throws on invalid). */
export function createConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchemaChecked.parse(env);
  return {
    env: parsed.NODE_ENV,
    port: parsed.PORT,
    db: {
      client: parsed.DB_CLIENT,
      host: parsed.DB_HOST,
      port: parsed.DB_PORT,
      user: parsed.DB_USER,
      password: parsed.DB_PASSWORD,
      name: parsed.DB_NAME,
      ssl: parsed.DB_SSL === 'true',
    },
    auth: {
      jwtSecret: parsed.JWT_SECRET,
      accessTokenTtl: parsed.ACCESS_TOKEN_TTL,
      refreshTokenTtl: parsed.REFRESH_TOKEN_TTL,
      codeTtl: parsed.AUTH_CODE_TTL,
      codeMaxAttempts: parsed.AUTH_CODE_MAX_ATTEMPTS,
      passwordMinLength: parsed.PASSWORD_MIN_LENGTH,
    },
    mail: {
      transport: parsed.MAIL_TRANSPORT,
      host: parsed.SMTP_HOST,
      port: parsed.SMTP_PORT,
      user: parsed.SMTP_USER,
      password: parsed.SMTP_PASSWORD,
      resendApiKey: parsed.RESEND_API_KEY,
      brevoApiKey: parsed.BREVO_API_KEY,
      from: parsed.MAIL_FROM,
    },
    rate: {
      login: { max: parsed.RATE_LOGIN_MAX, windowMs: parsed.RATE_LOGIN_WINDOW_MS },
      generic: { max: parsed.RATE_GENERIC_MAX, windowMs: parsed.RATE_GENERIC_WINDOW_MS },
    },
    cors: {
      origins: parsed.CORS_ORIGINS.split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    },
    webBaseUrl: parsed.WEB_BASE_URL,
    admin: {
      email: parsed.ADMIN_EMAIL,
      password: parsed.ADMIN_PASSWORD,
    },
    payment: {
      stripeSecretKey: parsed.STRIPE_SECRET_KEY,
    },
  };
}

/** Converts a TTL string ("15m", "7d", "1h", "30s") to milliseconds. */
export function ttlToMs(ttl: string): number {
  const match = TTL_PATTERN.exec(ttl);
  const value = match?.[1];
  const unit = match?.[2];
  if (value === undefined || unit === undefined) throw new Error(`Invalid TTL string: ${ttl}`);
  const unitMs: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return Number(value) * (unitMs[unit] ?? 1_000);
}

/** Default process-wide config (created once from the real environment). */
export const config: AppConfig = createConfig(process.env);
