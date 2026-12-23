<!-- review:unreviewed -->
# Authentication

How the authentication methods work.

### TL;DR

Authentication is passwordless via magic links, passkeys, or institutional SSO, issuing a signed session cookie backed by a hashed secret. Emailed links, MFA challenges, and codes share one token lifecycle. Sensitive account and system operations require step-up verification.

## Sign-in methods

| Method | Proof mechanism |
| --- | --- |
| Magic link | Inbox access: an emailed link opened in the requesting browser |
| Passkey | A WebAuthn passkey on the user's device |
| Institutional sign-in | An institution account asserted via an OIDC identity federation ([Institutional sign-in](./authentication/SSO.md)) |
| TOTP | A time-based code from an authenticator app (second factor only) |

Enable methods in `appConfig.enabledAuthMethods`. Disabling a method blocks its routes while existing sessions remain valid until expiry; configured passkeys and TOTP authenticators can still be deleted.

Sign-in requests an email address first. Recognized browsers proceed directly; unrecognized browsers receive the same generic page regardless of whether the account exists, with any magic link sent by email. Every sign-in ends in an independent app [session](./authentication/SESSIONS.md) (after MFA if enabled).

System admins can sign in and access system routes only from IPs in `SYSTEM_ADMIN_IP_ALLOWLIST` ([System admins](./PERMISSIONS.md#system-admins)). Until their session verifies a passkey or TOTP factor, they act as regular users and system routes return `step_up_required` (offering `enroll` when no factor is configured).

Both the IP allowlist and rate limiters read the client IP appended by the outermost trusted proxy, configured via `trustedProxyHops` (1 in staging and production behind a load balancer). Setting this too high allows IP spoofing; setting it too low collapses all clients to the proxy IP.

## Sign-up

Accounts require a verified email inbox (except [anonymous accounts](./authentication/SESSIONS.md#anonymous-sessions)) and are identified by stored auth proofs rather than raw email addresses. Sign-up requires open registration, a pending invitation, or a waitlist entry a system admin approved, checked at both initiation and completion. An approved address creates its own organization after signing up; to place someone in an existing organization, the admin invites them to it.

New accounts are created when proof completes (such as opening a magic link for an unknown address), attaching pending invitations automatically. Federated addresses are marked verified only under the SSO connection's domain rule ([Institutional sign-in](./authentication/SSO.md)).

Holding an invitation link proves nothing because links can be forwarded:

- **Inbox verification:** Accepting requires the signed-in account to hold the invited address, or to open a verification link emailed to that inbox for the current account.
- **No address attachment:** Accepting joins the channel without adding the invited address to the account.
- **Conflict notice:** Accepting informs a signed-in link holder if another account already holds that address.

## Tokens

Single-use tokens share one lifecycle under per-kind policies. Only a hash is stored in Postgres; the raw secret exists only in the link, cookie, or emailed code.

| Kind | Transport | Purpose | Lifetime |
| --- | --- | --- | --- |
| `magic` | Link | Sign-in or sign-up via email inbox | Minutes |
| `invitation` | Link | Joining an invited channel | 1 week |
| `mfa-challenge` | Cookie | Second-factor verification between first proof and session start | Minutes |
| `sso-add-identity` | Cookie | Linking an institutional identity to a signed-in account | Minutes |
| `step-up` | Code | Re-verifying presence with an emailed code | Minutes |

Token redemption follows four rules:

- **Two-step redemption:** Opening a link stores it in the browser and requires a `POST` click to redeem, preventing email scanners from consuming it. Magic links auto-redeem only in the requesting browser.
- **Planted-link protection:** A magic link opened in another browser pauses on a confirmation page displaying the target address.
- **Single-use and race safety:** First redemption wins and binds the token briefly to that browser. Completing sign-in consumes it; a failed second factor keeps `mfa-challenge` open until expiry.
- **Account and session binding:** Links for another signed-in account are rejected. Session-scoped tokens and codes expire with their session. Expired links direct users to reissue.

## Second factors and MFA

Enabling MFA requires both a passkey and a TOTP authenticator app so losing one still allows sign-in. Once active, inbox access alone cannot sign in.

Passkey sign-ins satisfy MFA directly because every passkey ceremony requires user verification. Other methods (bar SSO asserting MFA) issue an `mfa-challenge`. Adding a factor or linking an institutional identity emails the account. In NIST SP 800-63B terms, a magic link is a recovery link rather than an authenticator; accounts needing AAL2 must enable MFA.

- **One-time challenges:** Each passkey challenge is bound to one purpose and consumed on first use.
- **Random user handles:** Every passkey registration uses a fresh handle; sign-in looks up accounts by credential ID.
- **Anti-framing and encryption:** The frontend blocks framing by other origins, and TOTP secrets are stored encrypted under `DATA_ENCRYPTION_KEY`.

## Step-up

Actions that modify account security or grant persistent access require verification within the 10-minute step-up window, stored in a dedicated `session-step-up` cookie (a copied session cookie alone cannot pass).

| Action | Holds passkey or TOTP | No factor, recent sign-in | No factor, older sign-in |
| --- | --- | --- | --- |
| Read a system route | Factor (anytime in session) | Set up a factor | Set up a factor |
| Generate an API key, create/re-enable a service account, grant OAuth consent, write on a system route | Factor | Set up a factor | Set up a factor |
| Link an SSO identity, invite or promote to a role that administers | Factor | Emailed code | Emailed code |
| Add a passkey or TOTP, end another session, delete the account | Factor | Passes | Emailed code |
| Delete a passkey or TOTP, toggle MFA | Factor | | |

- **Factor:** Passkey or TOTP verified within the step-up window (or SSO MFA asserted within the window for regular users).
- **Set up a factor:** Dialog registers a passkey or TOTP app, then retries.
- **Emailed code:** Session-scoped code read from the mailbox (not a second factor; cannot bypass active MFA).

System admins can step up only with their own passkey or TOTP (SSO MFA never counts), and their first factor requires an emailed code rather than a recent sign-in. System admins who lose all factors cannot be recovered through the app.

Actions that only revoke access require no step-up (sign-out, revoking an API key or app, disabling a service account, leaving an organization). On the frontend, wrap protected calls in `withStepUp(request)` to prompt and retry on `step_up_required`.

System admins (with step-up) can recover regular user accounts by signing them out everywhere or removing lost factors (disabling MFA if a required factor is removed and emailing the user).

## Rate limits

Every read route uses a default read limiter keyed per actor (or per client IP for visitors). Routes declare limiters via `xRateLimiter` (required on writes; overrides the default on reads). Requests served from the [range response cache](./SYNC_ENGINE.md#range-response-cache) do not count against read limits. For machine hourly budgets, see [Interoperability](./INTEROPERABILITY.md#access-scopes).

Exceeded limits return `429` with `Retry-After` (the default read limiter also sends `RateLimit` headers). OpenAPI docs list each limiter's budget.

- **HMAC-hashed keys:** Client IPs and emails enter limiter keys as HMAC pseudonyms, never plaintext.
- **Shared with fallback:** Counts share across processes in Postgres and fall back to per-process memory if Postgres is unreachable (cleared on DB crash or failover).
- **Email and verification caps:** Emails to user-entered addresses are capped per recipient. Failed verifications count per client IP (and per account for second factors) with a daily tier. TOTP failures accumulate over weeks without resetting on success and lift automatically when that window passes.

## Error responses

Each auth failure maps to one response. For tenant, channel, row, and user rejections, see [Enforcement](./permissions/ENFORCEMENT.md#error-responses).

| Condition | Response | Reason |
| --- | --- | --- |
| Token missing in this browser or expired | `401` `<kind>_not_found` or `<kind>_expired` | Request lacks valid token proof |
| Passkey not registered on the server | `404` `passkey_not_found` | Credential ID comes from authenticator; reveals no account |
| Link or invitation belongs to another signed-in account | `409` `user_mismatch` | Conflicts with active account state |
| Institutional identity or asserted address held by another account | `409` `sso_conflict` or `sso_email_exists` | Account state conflict |
| Unauthenticated or ended session | `401` `unauthorized`, `no_session`, `session_expired`, or `session_revoked` | Only four responses that trigger frontend redirect to sign-in |
| Tenant quota reached | `403` `restrict_by_app` (or `restrict_by_org` for member seats) | Quota limit; waiting does not lift it |
| Tenant daily invitation email limit reached | `429` `invitation_limit_reached` with `retryAfter` | Daily rate limit (`invitationEmailsPerDay`) |
| Account-security route missing recent step-up proof | `403` `step_up_required` listing allowed methods | Triggers `withStepUp` to prompt and retry |
| Sign-in method blocked by tenant SSO policy | `403` `sso_required` with the SSO connection | Tenant restricts linked users to its SSO connection |
