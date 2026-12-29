<!-- review:reviewed -->
# Sessions and cookies

How sessions, revocation windows, device tracking, signed auth cookies, and anonymous sessions work.

### TL;DR

Sessions store a random secret in a signed `SameSite=Strict` cookie and only its HMAC hash in Postgres. Sessions expire after one week, are capped per account, and propagate revocations within bounded windows across REST, SSE, and Yjs. Server flows (such as demos and LTI launches) can sign in accounts without a verified email address.

## Sessions

A session binds one browser to one account. Stored hashes for sessions, API keys, and single-use links use an HMAC keyed with `DATA_HASH_SECRET`; rotating it immediately invalidates every session, API key, and link. Failed session database lookups return an error rather than treating the user as signed out.

Multiple sign-ins in one browser do not accumulate:

- **One per account:** Each browser holds at most one active session per account.
- **Same-site sign-in:** Ends any active session it replaces, even for another account.
- **Cross-site sign-in:** Does not send the prior strict cookie; another account's old session expires on its own.

Sign-out revokes the session and any in-progress sign-in flow before clearing cookies (leaving the browser signed in with a retry on failure). It clears held invitations without sending `Clear-Site-Data`, preserving the device cookie and other accounts' offline data. For client teardown, see [Ending a session](../CLIENT.md#ending-a-session).

Ended sessions remain in the sessions table stamped with who ended them and why (sign-out, remote revocation, or session cap). Ending another session requires [step-up](../AUTHENTICATION.md#step-up). Session routes omit `WWW-Authenticate` when a session cookie was sent and report the cause in the error body's `type`; only the four session `401` types trigger a frontend redirect to sign-in ([Error responses](../AUTHENTICATION.md#error-responses)).

## Revocation

Revocations apply immediately in the writing process (evicting affected cache entries on commit) and within bounded staleness windows in other processes. Member-management writes always read the actor's live roles from Postgres.

| Revoked access | Maximum stale window |
| --- | --- |
| REST after membership, session, or user change | On commit in writing process, 10 s in others |
| System admin REST after role or last factor removed | Role as above; factor checked per request; writes need 10 min step-up |
| REST after tenant status or sign-in method change | On write in writing process, 10 s in others |
| REST writes in an archived channel | On archive in writing process, 10 s in others |
| Organization row cache (existence checks only) | 60 s in other processes |
| API key | On revoke in writing process, 10 s in others, 10 s after creator membership change |
| SSO session after connection deactivated | 10 s (until re-enabled) |
| OAuth access token (1 h JWT) | Backing grant checked per request; verdict cached 15 s in other processes |
| SSE stream after membership deletion | On commit (other membership writes on CDC event) |
| SSE stream after session revocation, expiry, or demo expiry | On write in writing process, else 60 s |
| SSE stream after tenant change | On write in writing process, on CDC event in others (60 s without CDC) |
| Yjs WebSocket | 90 s after last Yjs token signing (in-flight edits materialize under latest authorized editor) |
| Member signed file URL | 2 h (covers bytes authorized at signing time) |
| Shared file URL | 15 min, capped at share expiry |
| Public row share | Immediate on `~unshare` or share expiry |
| Export bundle download URL | 5 min, capped at bundle `expiresAt` |
| Upload signature | 15 min |

## Devices

A device ID cookie identifies browsers that previously signed in to an account. Unrecognized browsers trigger a security email unless sign-in completes via magic link. Stored device hashes are peppered with `DATA_HASH_SECRET` so a database leak cannot correlate browsers across accounts.

## Cookies

Auth cookies carry active sessions and in-progress sign-in state. `SameSite=Lax` is used only for cookies that cross-site top-level navigations must carry (email link clicks and SSO callbacks).

| Cookie | Purpose | SameSite |
| --- | --- | --- |
| `session` | Session secret | Strict |
| `session-step-up` | Proof of the session's last step-up (valid only with its session) | Strict |
| `device-id` | Browser device ID | Lax |
| `magic-requested` | Magic link requested by this browser | Lax |
| `magic-held`, `invitation-held` | Opened link awaiting confirmation | Strict |
| `sso-state` | OIDC federation round trip (overwritten by a new start) | Lax |
| `sso-recovery` | Rejected institutional sign-in pending account linking | Strict |
| `passkey-challenge`, `totp-challenge` | Active WebAuthn passkey challenge or TOTP setup secret | Strict |
| `embedded-browser-key` | Browser key pairing LTI embedded sessions for a host platform | None, Partitioned |
| Per-token-kind cookie | Single-use token or redeemed link payload | Per token policy |

- **Signed and bound:** Every auth cookie is signed over its name, expiry, and value, preventing value swaps or replay past `Max-Age`.
- **Rotation and versioning:** Deploy a new cookie signing secret before retiring the previous one. Bumping `cookieVersion` renames all cookies and signs out every session.
- **Host-only and HttpOnly:** All auth cookies are `HttpOnly` and use the `__Host-` prefix outside development.
- **CSRF protection without tokens:** Cross-site writes are blocked by `SameSite=Strict` on `session`, `Origin`/`Sec-Fetch-Site` validation on form or text bodies, and CORS preflight rejection on JSON bodies (no cross-origin API requests allowed).

## Anonymous sessions

Server flows such as [demo tenants](../MULTI_TENANCY.md#tenant-kinds) and first-time [LTI](../LTI.md) launches create **anonymous accounts** (no verified email address, no sign-in method); demos sign them in with a bounded **anonymous session**. Unlike a **visitor** (unauthenticated, no actor), an anonymous user is a real actor in `users` with memberships in its assigned tenants.

### Issuing and lifecycle

Server-only helpers in `backend/src/modules/auth/core/anonymous/anonymous-account.ts` create anonymous accounts and sessions:

- `insertAnonymousUser(ctx, { id, name, slug })`: inserts a `users` row with an unroutable placeholder address (`<id>@anonymous.invalid`) and no `emails` row.
- `startAnonymousSession(ctx, user, { expiresAt })`: signs the browser in with auth method `anonymous` until `expiresAt` (at most 7 days; demos match their tenant expiry).

`createDemo` provides the reference flow: one transaction creates the anonymous account, `demo` tenant, organization, and membership, then runs `organization.created` handlers. First-time LTI launches also call `insertAnonymousUser` alongside an `lti` identity and receive the same route restrictions on `lti` embedded sessions.

Signing out of an `anonymous` session deletes its account: nothing can sign it back in. Because account deletion never deletes an organization (and fails while the user is the last organization admin), demo sign-out deletes the demo organization first; custom flows making an anonymous account an org admin must do the same. Otherwise, `deleteDueTenants` deletes any anonymous account left without memberships when its last tenant is removed.

Each flow that issues a session enforces its own limits (demos combine `appConfig.demo.perDay`, per-IP limits, and bot protection). Anonymous sessions and accounts without memberships share a 10% cap on total SSE stream capacity.

### API and route rules

The API never exposes placeholder addresses: `User.email` and `UserBase.email` return the verified address or `null`, paired with `User.isAnonymous`. Handlers must load users via `findServedUserById` or `memberSelect`, and frontend code checks `isAnonymous` rather than email strings.

Anonymous accounts reach only their assigned tenants (`tenantGuard`). Every authenticated non-tenant route (`userGuard` without `tenantGuard`) rejects anonymous and `lti` sessions with `403 anonymous_session_restricted` unless the route opts in with `xAnonymous: true` (OpenAPI `x-anonymous`):

- **Allow** read-only self-scoped endpoints (`getMe`, `listMyMemberships`, SSE stream, notifications).
- **Reject** actions that collect data, send email, link identities, or register push endpoints (invitations, `batchCreateOrganizations`, push subscriptions, `deleteMe`).

Accounts without a verified email address can never receive or accept invitations (`403 anonymous_account`).

### Converting accounts

The template ships throwaway demos without conversion, but the data model supports "sign up to keep your work" flows: verifying an email address on an anonymous account (inserting an `emails` row and issuing a fresh session) sets `isAnonymous` to `false` while preserving created data.
