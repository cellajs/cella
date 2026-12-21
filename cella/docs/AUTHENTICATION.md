<!-- review:unreviewed -->
# Authentication

This page explains passwordless sign-in, account sign-up, single-use tokens, [WebAuthn passkeys](https://www.w3.org/TR/webauthn/), MFA, step-up verification, and rate limits.

### TL;DR

Authentication is passwordless, using magic links, passkeys, or institutional SSO, and issues a signed session cookie backed by a hashed secret. Single-use actions (emailed links, challenges, and verification codes) share one token lifecycle. Sensitive account and system operations require step-up verification.

## Sign-in methods

| Method | Proof mechanism |
| --- | --- |
| Magic link | Inbox access: a link emailed to the address and opened in the requesting browser |
| Passkey | A WebAuthn passkey on the user's device |
| Institutional sign-in | An institution account asserted via an OIDC identity federation ([Institutional sign-in](./authentication/SSO.md)) |
| TOTP | A time-based code from an authenticator app (second factor only) |

Enable methods in `appConfig.enabledAuthMethods`. Disabling a method blocks its routes while existing sessions remain valid until expiry; configured passkeys and TOTP authenticators can still be deleted.

Sign-in requests an email address first. Browsers that previously signed in to that account proceed directly to sign-in. Other browsers receive the same generic page regardless of whether the account exists, with any magic link delivered by email.

Every sign-in ends in a [session](./authentication/SESSIONS.md) after an MFA challenge if enabled. Institutional sign-in creates an independent app session; signing out at the institution does not end it.

System admins can sign in and use system routes only from IPs in `SYSTEM_ADMIN_IP_ALLOWLIST` ([System admins](./PERMISSIONS.md#system-admins)). Until their session verifies a passkey or TOTP factor (at sign-in or via step-up), they act as regular users and system routes return `step_up_required` (offering `enroll` when no factor is configured).

Both the IP allowlist and rate limiters read the client IP appended by the outermost trusted proxy, configured via `trustedProxyHops` (1 in staging and production behind a load balancer). Setting this too high allows clients to spoof IPs. Setting it too low collapses all clients to the proxy IP and breaks allowlists and rate limits.

## Sign-up

Accounts require a verified email inbox (except anonymous accounts) and are identified by stored auth proofs rather than raw email addresses. Sign-up requires either open registration or a pending invitation, checked at both initiation and completion.

New accounts are created when proof completes (opening a magic link for an unknown address), attaching pending invitations automatically. Addresses asserted by an identity federation are marked verified only under the SSO connection's domain rule ([Institutional sign-in](./authentication/SSO.md)).

Holding an invitation link proves nothing because links can be forwarded:

- **Inbox verification:** Accepting requires the signed-in account to hold the invited address, or to open a verification link emailed to that inbox for the current account.
- **No address attachment:** Accepting creates the channel membership without adding the invited address to the account.
- **Account conflict notice:** Accepting informs a signed-in link holder if another account already holds that address.
- **Redirect target:** Accepting opens the joined channel directly from both sign-in and the Accept button.

[Anonymous accounts](./ANONYMOUS_SESSIONS.md) (used for [demo tenants](./MULTI_TENANCY.md#tenant-kinds) and LTI launches) are the exception to inbox verification. They sign in only through their minted session, never via emailed links.

## Tokens

`auth/core/tokens/` issues, redeems, and consumes all single-use tokens under per-kind policies. Only a hash is stored in the database; the raw secret exists only in the link, cookie, or emailed code.

| Kind | Transport | Purpose | Lifetime |
| --- | --- | --- | --- |
| `magic` | Link | Sign-in or sign-up via email inbox | Minutes |
| `invitation` | Link | Joining an invited channel | 1 week |
| `mfa-challenge` | Cookie | Second-factor verification between first proof and session start | Minutes |
| `sso-add-identity` | Cookie | Linking an institutional identity to a signed-in account | Minutes |
| `step-up` | Code | Re-verifying presence with an emailed code | Minutes |

Token redemption follows four rules:

- **Two-step redemption:** Opening a link stores it in the browser and requires a `POST` click to redeem, preventing email scanners and link previews from consuming it. Magic links are the sole exception and auto-redeem only in the requesting browser.
- **Planted-link protection:** A magic link opened in any other browser pauses on a confirmation page displaying the target address instead of signing in.
- **Single-use & race safety:** The first redemption wins and binds the token briefly to that browser. Completing a magic-link sign-in consumes it; a failed second factor keeps the `mfa-challenge` open until expiry.
- **Account & session binding:** Links belonging to another signed-in account are rejected. Tokens and codes issued for a session work only for that session and expire with it. Expired links direct users to a reissue page.

## Second factors and MFA

Enabling MFA requires configuring both a passkey and a TOTP authenticator app so losing one still allows sign-in. Once MFA is active, inbox access alone cannot sign in.

Passkey sign-ins satisfy MFA directly because every passkey registration and sign-in requires user verification. All other sign-in methods issue an `mfa-challenge` token requiring a passkey or TOTP code. Adding a factor or linking an institutional identity sends a security email to the account.

In NIST SP 800-63B terms, a magic link is a recovery link rather than an authenticator. Accounts requiring AAL2 must enable MFA.

Five safeguards protect second factors:

- **One-time passkey challenges:** Each passkey challenge is bound to one purpose and consumed on first use.
- **Random user handles:** Every passkey registration generates a fresh handle; sign-in looks up accounts by WebAuthn credential ID.
- **Unknown passkeys:** Returning `404 passkey_not_found` reveals no account because passkeys carry no email address.
- **Anti-framing:** The frontend blocks framing by other origins.
- **Encrypted TOTP secrets:** Stored encrypted at rest under `DATA_ENCRYPTION_KEY`.

## Step-up

Requests that modify account security or grant persistent access require a session verified within the 10-minute step-up window. Verification sets a dedicated `session-step-up` cookie; a session cookie copied earlier cannot pass step-up checks.

| Action | Holds passkey or TOTP | No factor, recent sign-in | No factor, older sign-in |
| --- | --- | --- | --- |
| Read a system route | Factor (anytime in session) | Set up a factor | Set up a factor |
| Mint an API key, create/re-enable a service account, grant OAuth consent, write on a system route | Factor | Set up a factor | Set up a factor |
| Link an SSO identity, invite or promote to a role that administers | Factor | Emailed code | Emailed code |
| Add a passkey or TOTP, end another session, delete the account | Factor | Passes | Emailed code |
| Delete a passkey or TOTP, toggle MFA | Factor | | |

- **Factor:** A passkey or TOTP verified on this session within the step-up window.
- **SSO factor:** Counts when the institution asserted MFA within the step-up window.
- **Set up a factor:** The verification dialog registers a passkey or TOTP app, then retries the request.
- **Passes:** The recent sign-in satisfies the check.
- **Emailed code:** Issued for this session and entered in the dialog (readable on any device with mailbox access).

An emailed code is only as strong as the mailbox and is not a second factor. With MFA off, it can register a replacement factor after a loss; with MFA on, the remaining factor must be used.

System admins can step up only with their own passkey or TOTP (SSO MFA never counts). Their first factor requires an emailed code rather than a recent sign-in. Once a factor exists, adding or removing factors and disabling MFA require it. System admins who lose every factor cannot be recovered through the app, and system admin recovery rejects system admin targets.

On the frontend, wrap protected calls in `withStepUp(request)` to catch `step_up_required`, open the verification dialog, and retry. Actions that only revoke access require no step-up: signing out, revoking an API key or authorized app, disabling a service account, and leaving an organization.

System admins (with their own step-up) can recover regular user accounts from the users table by signing the user out everywhere or removing lost passkeys or TOTP. Removing a required method disables MFA, and the user is emailed on each action.

## Module boundary

The `auth` module separates shared primitives from sign-in methods across three directories: `core/` (sessions, tokens, step-up), `flows/` (sign-in methods), and `account/` (account settings).

To add or swap an authenticator, implement it in `flows/` and finish sign-in through `finishSignIn`, which enforces MFA unless the flow reports a verified second factor (redirect flows like magic link and SSO all use it). Email-backed accounts are created via `createAccount`; email-less LTI and demo accounts use `insertAnonymousUser`.

Boundary tests (`backend/tests/auth-boundary.test.ts`) enforce three rules: external code imports only `core/index.ts`; `core/` imports no flow except reading a user's configured factors; every link token kind registers an opener via `registerLinkOpener`.

## Rate limits

Every read route runs through a default read limiter keyed per user or service account (or per client IP for visitors). Declare route limiters via `xRateLimiter` (required on writes; overrides the default on reads). Requests served from the [range response cache](./SYNC_ENGINE.md#range-response-cache) do not count against read limits. For machine hourly budgets, see [Interoperability](./INTEROPERABILITY.md#access-scopes).

OpenAPI docs list each limiter's budget. Exceeded limits return `429` with `Retry-After`; the default read limiter also sends `RateLimit` headers.

- **HMAC-hashed keys:** Client IPs and email addresses enter limiter keys as HMAC pseudonyms, never plaintext.
- **Shared with fallback:** Counts are shared across processes in Postgres and fall back to per-process memory if the database is unreachable (standalone services configure their own fallback timeout).
- **Volatile on crash:** Database crashes or failovers clear active counters.

Email and failed-verification limits add stricter controls:

- **Recipient caps:** Emails sent to user-entered addresses are additionally capped per target address.
- **Failed verifications:** Counted per client IP even for signed-in users, with failed second factors also counted per account.
- **Daily tier & TOTP lockouts:** Every failure budget includes a daily tier. TOTP failures additionally accumulate over weeks without resetting on success, lifting automatically once that multi-week window passes (unlike NIST SP 800-63B's permanent lockout).

## Refusals

Each auth failure maps to one error response. For tenant, channel, row, and user error responses, see [Refusals](./permissions/REFUSALS.md).

| Condition | Response | Reason |
| --- | --- | --- |
| Token missing in this browser or expired | `401` `<kind>_not_found` or `<kind>_expired` | Without a valid token proof, the request is unauthenticated |
| Passkey not registered on the server | `404` `passkey_not_found` | Credential ID comes from the authenticator; reveals no account |
| Link or invitation belongs to another signed-in account | `409` `user_mismatch` | Conflicts with the active account state, not request syntax |
| Institutional identity or asserted address held by another account | `409` `sso_conflict` or `sso_email_exists` | Caller account state conflict, not a server fault |
| Unauthenticated or ended session | `401` `unauthorized`, `no_session`, `session_expired`, or `session_revoked` | The only four responses that trigger a frontend redirect to sign-in |
| Tenant quota reached | `403` `restrict_by_app` (or `restrict_by_org` for member seats) | Quota limit, not a rate limit; waiting does not lift it |
| Tenant daily invitation email limit reached | `429` `invitation_limit_reached` with `retryAfter` | Rate limit that resets daily (adjustable via `invitationEmailsPerDay`) |
| Account-security route missing recent step-up proof | `403` `step_up_required` listing allowed methods | Triggers `withStepUp` to prompt verification and retry |
| Sign-in method blocked by tenant SSO policy | `403` `sso_required` with the SSO connection | Tenant restricts linked users to its configured SSO connection |
