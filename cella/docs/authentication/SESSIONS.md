<!-- review:unreviewed -->
# Sessions and cookies

This page explains how sessions, devices and the auth cookies work, and how soon a revocation reaches each holder of access.

### TL;DR

A session is a random secret in a cookie, and the database keeps only its hash. It expires after a week, an account
holds a capped number, and every early end records who ended it and why. Every auth cookie is signed, and only the
ones a click from an email or a federation's callback must carry are Lax.

## Sessions

A session signs one browser in to one account. The stored hash of a session, an API key or a link is an HMAC under `DATA_HASH_SECRET`. A row written straight into the database with a hash of a chosen value matches nothing. If you change the secret, every session, API key and link ends at once.

A revocation, membership or system role change reaches every process within seconds. A failed session lookup fails the request and never counts as signed out.

Sign-ins in one browser do not stack up:

- **One per account.** A browser holds one active session per account.
- **Same-site sign-in.** It ends the session it replaces, even another account's.
- **Cross-site sign-in.** Another account's session runs out alone, since the sign-in arrives without the old cookie.

A sign-out ends the session and any sign-in in progress before it clears a cookie. A failed sign-out leaves the browser signed in, and the sign-out page offers to try again. A sign-out also clears an opened invitation: the next person at the browser cannot read it. Other accounts' offline work and the device cookie survive a sign-out: it sends no `Clear-Site-Data`.

An ended session keeps its row for the sessions list, stamped with who ended it and why, such as a sign-out, an end from another session or the session cap. Its streams close within a minute. Its collaborative editor sockets and the Yjs tokens minted before the end lapse within 90 seconds.

A copied cookie cannot end each new sign-in of the person it was copied from: ending another session asks this one for a [step-up](../AUTHENTICATION.md#step-up).

A client learns of a lost session from a 401's `type`: `unauthorized`, `no_session`, `session_expired` or `session_revoked`. The frontend redirects to sign-in on these. Any other 401 refuses a proof while signed in.

A session route's 401 to a request with a session cookie carries no `WWW-Authenticate`. The body's `type` says what ended or failed.

## Revocation

A revocation reaches each holder of access within a known bound. The process that writes it drops what it changed from its caches at the commit; another process keeps an entry until it expires. Managing members counts a change at once: an invite, a role change, a removal and withdrawing or resending an invitation take the actor's roles as stored when they write.

| What a removed or revoked holder keeps | At most | Ended by |
| --- | --- | --- |
| REST after a membership, session or user change | At the commit in the writing process, at the CDC report in the API process, 10 s in another | `invalidateCache.user`, `revokeSessions` |
| System power on REST after the role or the account's last factor goes | The role as the row above. The factor is read at each request, and a write needs it proven in the last 10 minutes | `invalidateCache.user`, `systemRoleStepUpMethods` |
| REST after a change of a tenant's status or sign-in methods | At the write in its process, 10 s in another | `invalidateCache.tenant` |
| REST in an archived channel | At the archive in its process, 10 s in another | `invalidateCache.org` |
| An organization row | 60 s in another process. No decision reads a field of it beyond its existence | `invalidateCache.org` |
| An API key | At the revoke in its process, 10 s in another, and 10 s after its creator's membership change | `invalidateCache.serviceAccount` |
| A session after its connection leaves active, until a re-enable | 10 s | `readSession` |
| An access token, a JWT of an hour | The consent it was issued under is read at each use, and a verdict on it kept 15 s in another process | `invalidateCache.grant` |
| A stream after a membership delete | At the commit. Another membership write at the CDC report | `updateStreamMemberships` |
| A stream after a session revoke or expiry | At the revoke in its process, else 60 s | `closeStreams`, `recheckStreamSessions` |
| A stream after a write of a tenant's status or sign-in methods, or a demo's end | At the write in its process, else 60 s | `closeOrganizationStreams`, `recheckStreamSessions` |
| A Yjs socket | 90 s after the Yjs token route last signed it a Yjs token. What was typed meanwhile is materialized under the newest editor who may still update the row | `authorizeYjsEditor`, the relay's `renewToken` |
| A member's signed file URL | 2 h. It names bytes its holder could fetch when it was signed | `getSignedUrlFromKey` |
| A file URL signed under a share | 15 min, never past the share's end | `presignSharedFilesOp` |
| A share | Until `~unshare` or the share's end date | `unshareProductOp`, `shareIsActive` |
| An export bundle's download URL | 5 min, and none is signed past the bundle's `expiresAt` | `downloadBundleOp` |
| An upload signature | 15 min | `signedUploadParams` |

## Devices

A device id lets the server recognize a browser that signed in before: a sign-in from a new browser emails the person, unless it came through their inbox. A database leak cannot correlate browsers across accounts, since `DATA_HASH_SECRET` peppers the stored hash.

## Cookies

Auth cookies carry the session and the steps of a sign-in.

| Cookie | What it holds | SameSite |
| --- | --- | --- |
| `session` | The session secret | Strict |
| `session-step-up` | The proof of the session's last step-up, which counts only with it | Strict |
| `device-id` | The browser's device id | Lax |
| `magic-requested` | The magic link this browser asked for | Lax |
| `magic-held`, `invitation-held` | A link opened here that waits for confirmation | Strict |
| `sso-state` | The federation round trip, which a new start replaces | Lax |
| `sso-recovery` | An institution's refused sign-in | Strict |
| `passkey-challenge`, `totp-challenge` | The WebAuthn challenge, and the TOTP secret being set up | Strict |
| `embedded-browser-key` | The browser's key for the embedded sessions on one platform's site | None, Partitioned |
| A token kind's own cookie | The token, or a redeemed link's single-use value | Its policy |

Lax cookies are the ones a navigation from another site must carry: the click from an email, the federation's callback.

- **Signed.** Every auth cookie is signed in every mode, over its name, expiry and content.
- **Tied to its name.** A value moved to another cookie, or kept past its max age, counts as nothing.
- **Rotatable secret.** You roll out a new cookie secret before retiring the old one.
- **Versioned names.** When you bump `cookieVersion`, every cookie is renamed and everyone is signed out.
- **Host-only.** Outside development the cookies carry the `__Host-` prefix. All are `HttpOnly`.

The API needs no anti-forgery token. A write from another site fails on each of:

- the Strict session cookie
- the Origin or `Sec-Fetch-Site` check every form or text body gets
- the CORS preflight every JSON body needs, since the API allows no other origin
