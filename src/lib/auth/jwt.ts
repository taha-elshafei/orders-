/**
 * Access-token (JWT) signing and verification (T015). HS256 with the server
 * secret (research R4); claims carry the user's id, role, and session id.
 * Expiry/invalidity surface as typed auth errors — never raw jose errors.
 */
import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import { AppError } from '../error/app-error.js';

export type AccessTokenClaims = {
  /** user UUID */
  sub: string;
  role: 'customer' | 'admin';
  /** session UUID — lets guards re-check session state */
  sid: string;
};

function secretKey(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

function tokenInvalid(): AppError {
  return new AppError('AUTH_TOKEN_INVALID', 401, 'Invalid access token.');
}

function tokenExpired(): AppError {
  return new AppError('AUTH_TOKEN_EXPIRED', 401, 'Session expired. Please log in again.');
}

/** Signs a short-lived access token (TTL from config, e.g. 15m). */
export async function signAccessToken(
  claims: AccessTokenClaims,
  secret: string,
  expiresIn: string,
): Promise<string> {
  return new SignJWT({ role: claims.role, sid: claims.sid })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(secretKey(secret));
}

/**
 * Verifies an access token and returns its claims, or throws a typed AppError:
 * expired → AUTH_TOKEN_EXPIRED, anything else → AUTH_TOKEN_INVALID.
 */
export async function verifyAccessToken(
  token: string,
  secret: string,
): Promise<AccessTokenClaims> {
  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(token, secretKey(secret));
    payload = verified.payload;
  } catch (error) {
    if (error instanceof joseErrors.JWTExpired) throw tokenExpired();
    throw tokenInvalid();
  }

  const { sub, role, sid } = payload;
  if (
    typeof sub !== 'string' ||
    typeof sid !== 'string' ||
    (role !== 'customer' && role !== 'admin')
  ) {
    throw tokenInvalid();
  }
  return { sub, role, sid };
}
