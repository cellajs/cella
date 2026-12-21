<!-- review:unreviewed -->
# Sessions and cookies

This page explains session lifecycles, revocation bounds across services, device tracking, and signed auth cookies.

### TL;DR

A session stores a random secret in a signed cookie and only its HMAC hash in Postgres. Sessions expire after one week, are capped per account, and record audit metadata when ended early. Only cookies needed for email links or SSO callbacks use `SameSite=Lax`.

## Sessions

A session binds one browser to one account. Stored hashes for sessions, API keys, and single-use links use an HMAC keyed with `DATA_HASH_SECRET`. A row inserted directly into Postgres with a chosen hash matches nothing, and rotating `DATA_HASH_SECRET` immediately invalidates every session, API key, and link.

Revocations, membership updates, and system role changes propagate across processes within seconds. Failed session database lookups return an error rather than treating the user as signed out.

Multiple sign-ins in one browser do not accumulate:

- **One per account:** Each browser holds at most one active session per account.
- **Same-site sign-in:** Ends any active session it replaces, even for a different account.
- **Cross-site sign-in:** Does not send the prior strict cookie; another account's old session expires on its own.

Sign-out revokes the session and any in-progress sign-in flow before clearing cookies. If sign-out fails, the browser stays signed in and offers a retry. Sign-out also clears held invitations so the next browser user cannot read them, without sending `Clear-Site-Data` so the device cookie and other accounts' offline data remain intact. For client-side teardown and IndexedDB cleanup, see [Ending a session](../CLIENT.md#ending-a-session).

Ended sessions remain in the sessions table stamped with who ended them and why (sign-out, remote revocation, or session cap). Active SSE streams and Yjs sockets close within the bounds below. Ending another session requires [step-up](../AUTHENTICATION.md#step-up) so a copied cookie cannot terminate newer sign-ins.

The frontend redirects to sign-in only on four `401` error types: `unauthorized`, `no_session`, `session_expired`, and `session_revoked`. Any other `401` indicates a failed proof while signed in. Session routes omit `WWW-Authenticate` when a session cookie was sent and report the cause in the error body's `type`.

## Revocation

Revocations apply immediately in the writing process (which evicts affected cache entries on commit) and within bounded staleness windows in other processes. Member-management writes (invitations, role updates, removals, and withdrawing or resending invitations) always read the actor's live roles from Postgres at write time.

| Revoked access | Maximum stale window | Enforced by |
| --- | --- | --- |
| REST after membership, session, or user change | On commit in writing process, on CDC event in API, 10 s in others | `invalidateCache.user`, `revokeSessions` |
| System admin REST after role or last factor removed | Role as above; factor checked per request, writes need step-up within 10 min | `invalidateCache.user`, `systemRoleStepUpMethods` |
| REST after tenant status or sign-in method change | On write in writing process, 10 s in others | `invalidateCache.tenant` |
| REST writes in an archived channel | On archive in writing process, 10 s in others | `invalidateCache.org` |
| Organization row cache | 60 s in other processes (used only for existence checks) | `invalidateCache.org` |
| API key | On revoke in writing process, 10 s in others, 10 s after creator membership change | `invalidateCache.serviceAccount` |
| SSO session after connection deactivated (until re-enabled) | 10 s | `readSession` |
| OAuth access token (1 h JWT) | Backing grant checked per request; verdict cached 15 s in other processes | `invalidateCache.grant` |
| SSE stream after membership deletion | On commit (other membership writes on CDC event) | `updateStreamMemberships` |
| SSE stream after session revocation or expiry | On revoke in writing process, else 60 s | `closeStreams`, `recheckStreamSessions` |
| SSE stream after tenant status/auth-method change or demo expiry | On write in writing process, else 60 s | `closeOrganizationStreams`, `recheckStreamSessions` |
| Yjs WebSocket | 90 s after last Yjs token signing (in-flight edits materialize under latest authorized editor) | `authorizeYjsEditor`, relay `renewToken` |
| Member signed file URL | 2 h (covers bytes authorized at signing time) | `getSignedUrlFromKey` |
| Shared file URL | 15 min, capped at share expiry | `presignSharedFilesOp` |
| Public row share | Immediate on `~unshare` or share expiry | `unshareProductOp`, `shareIsActive` |
| Export bundle download URL | 5 min, capped at bundle `expiresAt` | `downloadBundleOp` |
| Upload signature | 15 min | `signedUploadParams` |

## Devices

A device ID cookie identifies browsers that previously signed in to an account. Sign-ins from unrecognized browsers send a security email unless completed via magic link. Stored device hashes are peppered with `DATA_HASH_SECRET` so a database leak cannot correlate browsers across accounts.

## Cookies

Auth cookies carry active sessions and in-progress sign-in state.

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

`SameSite=Lax` is used only for cookies that cross-site top-level navigations must carry, such as email link clicks and SSO callbacks.

- **Signed:** Every auth cookie is signed in every mode over its name, expiry, and value.
- **Name- and expiry-bound:** Moving a value to another cookie or replaying it past `Max-Age` fails verification.
- **Rotatable secret:** Deploy a new cookie signing secret before retiring the previous one.
- **Versioned names:** Bumping `cookieVersion` renames all cookies and signs out all active sessions.
- **Host-only and HttpOnly:** All auth cookies are `HttpOnly` and carry the `__Host-` prefix outside development.

The API requires no anti-CSRF token. Cross-site writes are blocked by three layers:

- the `SameSite=Strict` session cookie
- `Origin` and `Sec-Fetch-Site` validation on every form or text request body
- CORS preflight rejection on JSON bodies (the API allows no cross-origin requests)
