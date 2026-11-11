/**
 * Users module DTO schemas (T022) — the server-side validation contract for
 * every endpoint (Principle V). Constraints quoted from data-model.md:
 * name ≤120 trimmed non-empty; email RFC-style ≤255 lower-cased; password
 * min PASSWORD_MIN_LENGTH with ≥1 letter and ≥1 digit.
 */
import { z } from 'zod';
import type { AppConfig } from '../../../lib/config/config.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Shared email field rule (trimmed, lower-cased, RFC-style ≤255). */
const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .max(255, 'Email must be at most 255 characters.')
  .regex(EMAIL_PATTERN, 'Enter a valid email address.');

export function makeRegisterSchema(config: AppConfig) {
  return z
    .object({
      name: z
        .string()
        .trim()
        .min(1, 'Name is required.')
        .max(120, 'Name must be at most 120 characters.'),
      email: emailField,
      password: z
        .string()
        .min(
          config.auth.passwordMinLength,
          `Password must be at least ${config.auth.passwordMinLength} characters long.`,
        )
        .regex(/[a-zA-Z]/, 'Password must contain at least one letter.')
        .regex(/[0-9]/, 'Password must contain at least one digit.'),
    })
    .strict();
}

export type RegisterInput = z.infer<ReturnType<typeof makeRegisterSchema>>;

/** POST /api/auth/verify-email — the opaque token from the email link. */
export const verifyEmailSchema = z
  .object({
    token: z.string().min(1, 'Token is required.'),
  })
  .strict();

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/** POST /api/auth/resend-verification — email is validated, existence is not leaked. */
export const resendVerificationSchema = z
  .object({
    email: emailField,
  })
  .strict();

export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;

/** POST /api/auth/login — format-only validation (policy checks are not for login). */
export const loginSchema = z
  .object({
    email: emailField,
    password: z.string().min(1, 'Password is required.'),
  })
  .strict();

export type LoginBody = z.infer<typeof loginSchema>;

/**
 * POST /api/auth/refresh — the current opaque refresh token. OPTIONAL in the
 * body: browsers send it via the httpOnly cookie instead; the cookie and the
 * body are interchangeable transports (cookie wins only when the body omits it).
 */
export const refreshSchema = z
  .object({
    refreshToken: z.string().min(1, 'Refresh token is required.').optional(),
  })
  .strict();

export type RefreshBody = z.infer<typeof refreshSchema>;

/** POST /api/auth/forgot-password — email validated, existence never leaked. */
export const forgotPasswordSchema = z
  .object({
    email: emailField,
  })
  .strict();

export type ForgotPasswordBody = z.infer<typeof forgotPasswordSchema>;

/** POST /api/auth/reset-password — policy detail checks live in the service. */
export const resetPasswordSchema = z
  .object({
    token: z.string().min(1, 'Token is required.'),
    password: z.string().min(1, 'Password is required.'),
  })
  .strict();

export type ResetPasswordBody = z.infer<typeof resetPasswordSchema>;
