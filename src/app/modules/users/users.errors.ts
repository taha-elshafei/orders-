/**
 * Users module error codes (T018) — typed AppError factories matching
 * contracts/auth-api.md exactly. These are the module's public error vocabulary.
 */
import { AppError } from '../../../lib/error/app-error.js';

export function invalidCredentials(): AppError {
  // One generic message for unknown email AND wrong password (FR-008).
  return new AppError('AUTH_INVALID_CREDENTIALS', 401, 'Invalid email or password.');
}

export function emailAlreadyUsed(): AppError {
  return new AppError('AUTH_EMAIL_ALREADY_USED', 409, 'This email is already in use.');
}

export function emailNotVerified(): AppError {
  return new AppError(
    'AUTH_EMAIL_NOT_VERIFIED',
    403,
    'Please verify your email before signing in.',
  );
}

export function accountDisabled(): AppError {
  return new AppError('AUTH_ACCOUNT_DISABLED', 403, 'This account is disabled.');
}

export function tokenRequired(): AppError {
  return new AppError('AUTH_TOKEN_REQUIRED', 401, 'Authentication required.');
}

export function permissionDenied(): AppError {
  return new AppError('AUTH_PERMISSION_DENIED', 403, 'You do not have permission to do this.');
}

export function tokenAlreadyUsed(): AppError {
  return new AppError('TOKEN_ALREADY_USED', 400, 'This link was already used.');
}

export function tokenInvalidOrExpired(): AppError {
  return new AppError('TOKEN_INVALID_OR_EXPIRED', 400, 'This link is invalid or has expired.');
}

export function sessionExpired(): AppError {
  return new AppError('SESSION_EXPIRED', 401, 'Session expired. Please log in again.');
}

export function sessionReuseDetected(): AppError {
  return new AppError(
    'SESSION_REUSE_DETECTED',
    401,
    'Session reuse detected. Please log in again.',
  );
}
