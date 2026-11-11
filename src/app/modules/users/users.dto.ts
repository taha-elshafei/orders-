/**
 * Users module DTO schemas (T022) — the server-side validation contract for
 * every endpoint (Principle V). Constraints quoted from data-model.md:
 * name ≤120 trimmed non-empty; email RFC-style ≤255 lower-cased; password
 * min PASSWORD_MIN_LENGTH with ≥1 letter and ≥1 digit.
 */
import { z } from 'zod';
import type { AppConfig } from '../../../lib/config/config.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function makeRegisterSchema(config: AppConfig) {
  return z
    .object({
      name: z
        .string()
        .trim()
        .min(1, 'Name is required.')
        .max(120, 'Name must be at most 120 characters.'),
      email: z
        .string()
        .trim()
        .toLowerCase()
        .max(255, 'Email must be at most 255 characters.')
        .regex(EMAIL_PATTERN, 'Enter a valid email address.'),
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
