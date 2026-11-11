# Feature Specification: User Authentication & Access

**Feature Branch**: `002-user-authentication`

**Created**: 2026-11-11

**Status**: Draft

**Input**: User description: "Authentication part of the platform: login, register,
permissions, and users, using JWT. This is the foundation feature that runs before
the catalog feature's customer flows rely on signed-in users (browsing itself stays
public). All entity ids across the project are UUIDs."

## Clarifications

### Session 2026-11-11

- Q: Are refresh tokens, email verification, password reset, and rate limiting
  deferred beyond v1? → A: None are deferred — all four are in scope from the
  start. Access tokens are therefore short-lived with a refresh-token flow.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Register a new customer account (Priority: P1)

A new customer signs up with a name, a unique email, and a password. The system
validates everything server-side, creates the account, and sends a verification
email. The account stays "pending verification" until the customer confirms the
email; after confirming, they can sign in.

**Why this priority**: No other signed-in capability (ordering, order history,
admin) can exist without a way to create users.

**Independent Test**: Can be fully tested by registering, confirming the email,
and signing in; delivers the platform's first real identity.

**Acceptance Scenarios**:

1. **Given** a valid unused email and a strong-enough password, **When** the
   customer registers, **Then** the account is created with a UUID identifier and
   a verification email is sent to that address.
2. **Given** an unverified account, **When** the customer tries to log in,
   **Then** login is blocked with a "verify your email first" message and a
   resend option is available.
3. **Given** an email that is already registered, **When** the customer tries to
   register with it, **Then** registration is rejected with a clear "email already
   in use" message (server-side check, case-insensitive).
4. **Given** invalid input (bad email format, weak/short password, missing name),
   **When** the customer submits the form, **Then** the server rejects it with
   field-specific validation errors — regardless of what the client validated.

---

### User Story 2 - Verify email address (Priority: P1)

The customer opens the verification link from their email (a single-use,
time-limited token). Their account becomes verified and they can log in. If the
link expired, they can request a fresh one.

**Why this priority**: Email ownership is the anchor of account recovery (password
reset) and abuse resistance; it must exist before the platform accumulates users.

**Independent Test**: Can be tested by registering, using the verification link,
and confirming login unlocks; delivers account trustworthiness on its own.

**Acceptance Scenarios**:

1. **Given** a pending-verification account, **When** the customer opens a valid
   verification link, **Then** the account becomes verified and the link is
   consumed (cannot be reused).
2. **Given** an expired verification token, **When** the customer opens the link,
   **Then** they get a clear "link expired" message and can request a new email.
3. **Given** a verified account, **When** the customer requests another
   verification email, **Then** the system says the account is already verified
   (no unnecessary emails).

---

### User Story 3 - Login with existing credentials (Priority: P1)

A returning user signs in with email and password and receives two tokens: a
short-lived access token (JWT) carrying their identity and role, and a longer-lived
refresh token used to obtain new access tokens.

**Why this priority**: Returning users are the norm; login is the everyday door
into the platform for customers and admins alike.

**Independent Test**: Can be tested by logging in with correct and incorrect
credentials and verifying both outcomes; delivers daily-access value on its own.

**Acceptance Scenarios**:

1. **Given** a verified user with correct email and password, **When** they log
   in, **Then** they receive a valid signed access token (identity + role) and a
   refresh token.
2. **Given** a verified user with a wrong password (or an unknown email), **When**
   they log in, **Then** they get one generic "invalid credentials" message — the
   system never reveals which field was wrong.
3. **Given** a deactivated user, **When** they try to log in, **Then** login is
   blocked with an "account is disabled" message.

---

### User Story 4 - Keep a session alive via refresh (Priority: P2)

While the customer is using the platform, their short-lived access token expires;
the client presents the refresh token and receives a new access token (and a
rotated refresh token) without re-entering credentials.

**Why this priority**: With short access tokens, session continuity depends on
refresh; without it, users are logged out constantly and the platform feels broken.

**Independent Test**: Can be tested by letting an access token expire, refreshing,
and continuing; delivers uninterrupted sessions on its own.

**Acceptance Scenarios**:

1. **Given** a valid refresh token, **When** the client requests a new access
   token, **Then** a new access token and a rotated refresh token are issued and
   the old refresh token stops working.
2. **Given** a refresh token that was already rotated (replay attempt), **When**
   it is presented, **Then** it is rejected and, as reuse detection, the whole
   session family is revoked for safety.
3. **Given** an expired or unknown refresh token, **When** the client requests a
   new access token, **Then** a structured "session expired — please log in"
   error is returned.

---

### User Story 5 - Reset a forgotten password (Priority: P2)

A user who forgot their password requests a reset from the login screen. They
receive a single-use, time-limited reset link; opening it lets them set a new
password, after which all existing sessions of that account are invalidated.

**Why this priority**: Every real platform needs recovery; without it, a forgotten
password permanently locks users out.

**Independent Test**: Can be tested by requesting a reset, following the link,
setting a new password, and verifying old sessions die; delivers account recovery.

**Acceptance Scenarios**:

1. **Given** a registered email, **When** the user requests a password reset,
   **Then** a single-use, time-limited reset link is emailed (the response never
   reveals whether the email exists).
2. **Given** a valid reset token, **When** the user sets a new password meeting
   the policy, **Then** the password is replaced, all existing sessions are
   revoked, and the token is consumed.
3. **Given** a reused or expired reset token, **When** the user tries again,
   **Then** they get a clear "link invalid or expired" message and can request a
   new one.

---

### User Story 6 - Signed-in access control (Priority: P2)

When a user performs any action that requires an identity, the system verifies
their access token. Valid tokens grant access; missing, malformed, or expired
tokens are rejected with a structured error before any business logic runs.

**Why this priority**: Every later feature (orders, payments, admin) depends on
trustworthy "who is asking" answers; this is the enforcement backbone.

**Independent Test**: Can be tested by calling a protected action with a valid,
invalid, and expired token; delivers the platform-wide security guarantee.

**Acceptance Scenarios**:

1. **Given** a valid, unexpired access token, **When** the user performs an
   identity-requiring action, **Then** it succeeds and the system knows exactly
   which user is acting.
2. **Given** a missing or malformed token, **When** a protected action is
   attempted, **Then** it is rejected with a structured "authentication required"
   error.
3. **Given** an expired access token, **When** a protected action is attempted,
   **Then** it is rejected with a "session expired" error and the client is
   expected to use the refresh flow.

---

### User Story 7 - Roles & permissions (Priority: P2)

Users have roles (at minimum: customer and admin). Access to admin-only surfaces
and actions is decided by the user's role, enforced server-side at the boundary —
never by the client hiding or showing options.

**Why this priority**: The upcoming admin feature (order review, refunds) stands
on this; locking the doors now prevents retrofitting security later.

**Independent Test**: Can be tested by having a customer attempt an admin-only
action and an admin perform it; delivers the authorization guarantee.

**Acceptance Scenarios**:

1. **Given** a customer-role token, **When** the user attempts an admin-only
   action, **Then** it is rejected with a structured "permission denied" error.
2. **Given** an admin-role token, **When** the admin performs the same action,
   **Then** it succeeds.
3. **Given** any request, **When** the system evaluates permissions, **Then** the
   decision is made from the server-verified token's role, never from client input.

---

### Edge Cases

- What happens when two registrations race with the same email? → Exactly one
  account wins; the loser gets "email already in use" (no duplicate accounts).
- What happens when a token is signed but the user was deleted/disabled after it
  was issued? → The server re-checks the account state on each protected action
  and rejects disabled users.
- What happens when a password does not meet the strength policy? → Rejected with
  specific guidance; the policy lives server-side.
- What happens when the same user logs in from two devices? → Each device holds
  its own refresh-token session; they are independent (and each revocable on its
  own rotation misuse).
- What happens when someone repeatedly fails to log in against one account? → The
  endpoint is rate-limited: after a threshold of failed attempts within a window,
  attempts from that source are throttled with a "too many attempts" error.
- What happens when someone spams register / forgot-password / verify endpoints?
  → The same rate limiting applies to all three, protecting both the system and
  the email-sending budget.
- What happens when an email-verification or password-reset link is opened a
  second time? → Clear "already used" message; single-use tokens never work twice.
- What happens when the email service is temporarily unavailable at registration?
  → Registration succeeds but the account remains pending verification, and the
  system allows resending the verification email once sending recovers.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST allow new customers to register with name, unique email,
  and password, and MUST validate all of it server-side.
- **FR-002**: System MUST enforce a server-side password policy (minimum length
  and basic strength rules) and reject weak passwords with specific guidance.
- **FR-003**: System MUST enforce unique emails case-insensitively across users.
- **FR-004**: System MUST store passwords only in irreversible hashed form —
  readable passwords must never exist anywhere in the system (including logs).
- **FR-005**: System MUST send an email-verification message at registration and
  MUST keep the account in a "pending verification" state until the email is
  confirmed via a single-use, time-limited verification token.
- **FR-006**: System MUST allow resending the verification email, and MUST not
  send duplicate verification emails to already-verified accounts.
- **FR-007**: System MUST allow users to log in with email + password and MUST
  return a short-lived signed access token (JWT) carrying the user's id and role,
  plus a refresh token.
- **FR-008**: System MUST reject invalid login attempts with a single generic
  "invalid credentials" message, for both unknown email and wrong password.
- **FR-009**: System MUST verify the access token on every identity-requiring
  action and MUST reject missing, malformed, or expired tokens with structured
  errors before business logic runs.
- **FR-010**: System MUST support the refresh flow: presenting a valid refresh
  token issues a new access token and a rotated refresh token, and the old refresh
  token MUST stop working immediately.
- **FR-011**: System MUST detect refresh-token replay (a rotated token presented
  again) and MUST revoke the entire session family in response.
- **FR-012**: System MUST allow a user to request a password reset via a
  single-use, time-limited emailed link, and the response MUST NOT reveal whether
  the email is registered.
- **FR-013**: System MUST replace the password only through a valid reset token,
  MUST consume the token on use, and MUST revoke all existing sessions of the
  account afterwards.
- **FR-014**: System MUST rate-limit login, registration, email-verification
  resend, and password-reset attempts, returning a structured "too many attempts"
  error when a threshold is exceeded within a time window.
- **FR-015**: System MUST enforce role-based permissions server-side: admin-only
  actions MUST be inaccessible to customer-role tokens.
- **FR-016**: System MUST support at least the roles "customer" and "admin", with
  the role assigned at registration (customer) and administratively (admin).
- **FR-017**: System MUST block login for unverified, deactivated accounts and
  reject protected actions for accounts disabled after a token was issued.
- **FR-018**: Every user, session, and token identity MUST use a UUID identifier
  (per the project constitution).
- **FR-019**: All authentication failures and security events (failed logins,
  replay detection, lockouts, password changes) MUST be logged server-side with
  enough context for troubleshooting, without ever logging passwords or token
  secrets.

### Key Entities *(include if feature involves data)*

- **User**: A person with a platform identity. Attributes: UUID id, name, unique
  email (case-insensitive), password (stored as hash), role (customer/admin),
  verification status, active status.
- **Verification token**: A single-use, time-limited credential tying an email
  verification attempt to a user account.
- **Password-reset token**: A single-use, time-limited credential authorizing one
  password replacement for one account.
- **Session**: One device's login of a user. Attributes: UUID id, owner user,
  refresh-token state supporting rotation and family-wide revocation.
- **Access token (JWT)**: A short-lived signed credential carrying the user's id
  and role, issued at login/refresh and verified on protected actions.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new visitor can register, verify their email, and end up signed in
  in under 5 minutes.
- **SC-002**: A returning user can sign in in under 30 seconds.
- **SC-003**: An active user never has to re-enter credentials during a normal
  usage day (refresh flow keeps sessions alive); 0 forced re-logins outside
  security events.
- **SC-004**: 100% of protected actions with missing/malformed/expired tokens are
  rejected with structured errors; 0 reach business logic.
- **SC-005**: 100% of admin-only actions attempted with customer tokens are denied.
- **SC-006**: 0 readable passwords, verification/reset tokens, or token secrets
  appear in logs or error messages (verified by inspection in testing).
- **SC-007**: A replayed refresh token always results in the session family being
  revoked (100% of replay attempts, verified by testing).
- **SC-008**: Sustained abusive traffic to login/register/reset endpoints receives
  "too many attempts" responses after the configured threshold (verified by
  load-style testing).

## Assumptions

- Two roles only in v1: customer and admin; finer-grained permissions come later.
- The exact email-sending provider (free/dev-friendly for now, real SMTP domain
  later) is a plan-phase decision; the spec requires only that emails are sent
  and links are verifiable.
- Refresh-token lifetime is long-lived relative to the short-lived access token;
  exact durations are plan-phase tuning.
- Rate-limit thresholds and time windows are plan-phase tuning, sized to protect
  the system and the email budget without hurting real users.
- The first admin account is bootstrapped administratively (seeded), not through
  public registration.
- Browsing the catalog stays public (decided separately); auth applies to
  identity-requiring actions only.
