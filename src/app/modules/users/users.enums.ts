/** Domain enums for the users module (T017). Values match DB check constraints. */
export const ROLES = ['customer', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const TOKEN_PURPOSES = ['email_verification', 'password_reset'] as const;
export type TokenPurpose = (typeof TOKEN_PURPOSES)[number];

/** Session revocation reasons; null revoked_reason means the session is active. */
export const SESSION_REVOKED_REASONS = ['rotated', 'password_reset', 'reuse', 'logout'] as const;
export type SessionRevokedReason = (typeof SESSION_REVOKED_REASONS)[number];
