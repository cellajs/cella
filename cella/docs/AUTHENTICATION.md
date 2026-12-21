<!-- review:unreviewed -->
# Authentication

This page explains how people sign in and sign up, and the tokens, [passkeys](https://www.w3.org/TR/webauthn/), second factors, step-up and rate limits behind it.

### TL;DR

Nobody has a password. A person signs in with a magic link, a passkey or an institution account, and gets a session cookie
that holds a random secret. Anything that must work once, such as an emailed link, is a token with one lifecycle.
Changing how an account is protected first asks the session to prove its user again.

## Sign-in methods

| Method | What proves the person |
| --- | --- |
| Magic link | The inbox: a link emailed to the address, opened in the browser that asked for it |
| Passkey | A WebAuthn passkey on the device |
| Institutional sign-in | An account at the institution, asserted through an identity federation ([Institutional sign-in](./authentication/SSO.md)) |
| TOTP | A code from an authenticator app, as a second factor only |

You turn methods on in `appConfig.enabledAuthMethods`. A method that is off refuses its routes, and the sessions it started stay until they expire. A passkey or TOTP already set up can still be deleted.

The sign-in page first asks for the address. A browser that signed in to that account before goes on to sign in. Every other browser sees the same page, account or not: the link, if any, arrives by email.

A sign-in ends in a [session](./authentication/SESSIONS.md), after an MFA challenge when the account requires one. An institutional sign-in starts a session of the app's own. Signing out at the institution ends nothing here.

From an address outside `SYSTEM_ADMIN_IP_ALLOWLIST`, a system administrator can neither sign in nor act as one. They act as a plain user until the session proves their passkey or authenticator app, by the sign-in or a step-up. Until then a system route answers `step_up_required`, which offers `enroll` to an administrator without a factor. The system panel asks for the step-up as it opens.

The allowlist and rate limits read the address the outermost proxy in front of the API appended. `trustedProxyHops` in the mode's config says how many such proxies there are: one in the template's production and staging, its load balancer. A count above the real one lets a client choose the address, and one below gives every client the same address, which the allowlist never matches.

## Sign-up

An account exists only once its inbox is proven. An account is identified by the proofs it holds, never by an address. Sign-up needs open registration or a pending invitation, checked at the start and at completion.

The account is created at the proof, with its address and its pending invitations: the click on a magic link to an unknown address.

An address an external party asserts becomes proven only under its connection's address rule ([Institutional sign-in](./authentication/SSO.md)).

Holding an invitation link proves nothing, since it can be forwarded:

- **Accepting.** The account holds the invited address, or opens a link emailed to that inbox for this account.
- **Address stays off.** Accepting creates the membership and never adds the invited address to the account.
- **One disclosure.** Accepting tells a signed-in link holder whether another account holds that one address.
- **Landing.** An accept opens the channel joined, from the sign-in that accepts a followed link and from the Accept button alike.

Say a person signed in to a work account opens an invitation sent to their personal address. The accept is refused until they open a new link, emailed to that address for the work account. The personal address stays off the work account.

An anonymous account is the exception to a proven inbox: nothing about it is proven. The account of a [demo tenant](./MULTI_TENANCY.md#tenant-kinds) is one. Only the [anonymous session](./ANONYMOUS_SESSIONS.md) minted for it signs it in, never an emailed link: an address is proven only from a signed-in session.

## Tokens

A token is anything that must work once. The `auth/core/tokens/` module issues, opens and spends every token, with one policy per kind. Only a hash is stored. The raw value exists only in the link, the cookie or the emailed code that carries it.

| Kind | Carried in | What it is for | Expires after |
| --- | --- | --- | --- |
| `magic` | link | Signing in or up through the inbox | minutes |
| `invitation` | link | Joining the channel it invites to | a week |
| `mfa-challenge` | cookie | The MFA challenge between the first proof and the session | minutes |
| `sso-add-identity` | cookie | Adding an institution identity to the signed-in account | minutes |
| `step-up` | code | Proving presence again with an emailed code | minutes |

Seven rules decide what opening a link does:

- Opening a link only holds it in the browser. A click on the app's page then redeems it with a POST: an email scanner or a link preview does not use it up.
- A magic link is the one link that redeems on opening, and only in the browser that asked for it.
- A planted link signs nobody in: opened anywhere else, the link waits on a page that names the address.
- The first redemption wins. The token then works for a short while in that browser alone.
- A magic link signs in once, and its sign-in spends it: a second click needs a new link. After a failed second factor the MFA challenge stays open until it expires.
- A link of another account than the signed-in one is refused.
- An expired link leads to a page that offers a new one.

A token or code issued for a session serves that session alone and dies with it.

## Second factors and MFA

With MFA on, the inbox alone no longer signs in. MFA needs both a passkey and an authenticator app. When one is lost, the other still signs in.

A passkey sign-in needs no MFA challenge. A passkey proves both factors itself: every passkey registration and sign-in requires user verification. Any other sign-in of such an account issues an `mfa-challenge` token. Only a passkey or an authenticator code completes it.

Setting up a factor or adding an institution identity sends a security email to the account's address.

In NIST SP 800-63B terms a magic link is a recovery link, not an authenticator. An account that needs AAL2 turns MFA on.

Five rules protect the factors:

- **One-time passkey challenge.** A passkey challenge serves one purpose and answers at most once.
- **Random user handle.** Every registration makes a new one, and a sign-in finds the account by its credential id.
- **Unknown passkeys.** A distinct refusal for them reveals no account, since a passkey names no address.
- **No framed ceremony.** The frontend refuses to be framed by another origin.
- **TOTP secret.** It is encrypted at rest under `DATA_ENCRYPTION_KEY`.

## Step-up

A request that changes the account or hands out lasting access needs a session that proved its user present within the last ten minutes. A step-up also sets a cookie of its own. Only a browser holding it counts as stepped up. A session cookie copied before the proof stays unproven.

How much proof a request asks depends on what it does:

| Request | Holds a passkey or TOTP | No factor, recent sign-in | No factor, older sign-in |
| --- | --- | --- | --- |
| Read a system route | factor, at any time in the session | set up a factor | set up a factor |
| Mint an API key, create or re-enable a service account, consent to an OAuth client, any write on a system route | factor | set up a factor | set up a factor |
| Add an institution identity, invite or promote someone to a role that administers | factor | emailed code | emailed code |
| Set up a passkey or authenticator app, end another session, delete the account | factor | passes | emailed code |
| Delete a passkey or the authenticator app, turn MFA on or off | factor | | |

- **Factor**: a passkey or TOTP proven on this session within the window.
- **SSO factor**: an SSO sign-in counts when the institution asserted MFA within the window.
- **Set up a factor**: the dialog adds a passkey or authenticator app, then sends the request again.
- **Passes**: the recent sign-in suffices.
- **Emailed code**: emailed for this session and typed into the same dialog. Any device can read the email.

An emailed code is no factor: it is only as strong as the mailbox. With MFA off, it may set up a new factor after one is lost: the mailbox signs in anyway. With MFA on, the other factor replaces the lost one.

A system administrator steps up only with their own passkey or TOTP, and an SSO sign-in never counts. While they hold a factor, setting up another asks for it, and so do deleting one and turning MFA off. Their first factor rests on the mailbox: only an emailed code sets it up, never a recent sign-in. A system administrator who loses every factor has no way back through the app. Recovery refuses another system administrator as its target.

On the frontend, wrap the request in `withStepUp(request)`. On a `step_up_required` refusal it opens the "Confirm it's you" dialog and sends the request once more.

Acts that only take access away need no step-up: signing out, revoking an API key or an authorized app, disabling a service account and leaving an organization.

A system administrator recovers another account from the users table, with a step-up of their own: sign the person out everywhere, or remove every passkey or the authenticator app they lost. MFA turns off when a required method is gone. The person is emailed about each act.

## Module boundary

The auth module keeps what every sign-in relies on apart from the sign-in methods, in three folders:

- `core/`: sessions, tokens and step-up.
- `flows/`: the sign-in methods.
- `account/`: the account page.

To use another authenticator, you replace the methods in `flows/` and end its sign-in in `finishSignIn`, which asks an account with MFA on for its second factor before a session starts. `core/index.ts` names what the rest of the app may import, and `backend/tests/auth-boundary.test.ts` holds three rules:

- Outside code imports the index only.
- The core imports no flow but the one read of the factors a user holds.
- The tokens module has an opener for every link kind. A flow registers its link kinds with `registerLinkOpener` when its handlers load.

Every sign-in that ends in a redirect (magic link, SSO) goes through `finishSignIn`, whose extras report the proof: a second factor already proven skips the app's own MFA challenge. An account with an address comes from `createAccount`. An LTI or demo account starts without one and comes from `insertAnonymousUser`.

## Rate limits

Rate limits slow down heavy use and guessing. Every read runs through a default limiter, counted per user or service account, or per IP address for a visitor. You declare a route's limiter in `xRateLimiter`: a write declares one, and on a read it replaces the default. A range fetch served by the [range response cache](./SYNC_ENGINE.md#range-response-cache) does not count against the read rate limit.

The OpenAPI docs show each limiter with its budget. A refusal is a 429 with `Retry-After`. The default read limiter also reports what is left of its budget in `RateLimit` header fields.

- **HMAC pseudonyms.** An IP or email address enters a limiter key as an HMAC pseudonym, never in the clear.
- **Shared counts.** Processes share counts. While the database is unreachable, each process counts on its own. A service in a process of its own can decide when that is, and how long a count may wait.
- **Lost on a crash.** A database crash or failover clears every count.

Email and failed proofs carry limits of their own:

- **Typed addresses.** An email to an address someone else typed is also capped per address.
- **Failed proofs.** They count per client address even for a signed-in user. Failed second factors also count per account.
- **Daily tier.** Every failure budget also has one, which slows a patient guesser.
- **Weeks for TOTP.** Its failures also count over weeks. A correct code never resets that count.
- **Self-lifting block.** It lifts once the weeks pass, where NIST SP 800-63B disables the authenticator.

## Refusals

Each situation has one answer. Those on a tenant, a channel, a row or a person are in [Refusals](./permissions/REFUSALS.md).

| Situation | Answer | Why |
| --- | --- | --- |
| A token this browser does not hold, or one that expired | 401 `<kind>_not_found` or `<kind>_expired` | The token was the proof: without it the request is not authenticated |
| A passkey the server does not hold for the account | 404 `passkey_not_found` | The credential id comes from the caller's authenticator: the answer reveals no account |
| A link or invitation of another account than the signed-in one | 409 `user_mismatch` | The request conflicts with the signed-in account, not with the request's shape |
| An institution account, or an address the institution asserted, that another account holds | 409 `sso_conflict` or `sso_email_exists` | The caller's state, not a fault of the app |
| Not signed in, or a session that ended | 401 `unauthorized`, `no_session`, `session_expired` or `session_revoked` | The frontend sends a person to sign-in on these four alone |
| A tenant quota that is full | 403 `restrict_by_app`, or `restrict_by_org` for member seats | The tenant's quota, not a rate. Waiting does not lift it, so never a 429 |
| A tenant's invitation emails for the day spent | 429 `invitation_limit_reached` with `retryAfter` | A rate: the next day lifts it, and a system admin raises the tenant's `invitationEmailsPerDay` |
| An account-security route without the recent proof it asks | 403 `step_up_required` naming the methods | `withStepUp` opens the proof dialog on it and sends the request again |
| A sign-in method the tenant does not allow for this person | 403 `sso_required` with the connection | The tenant decides how the people it knows through a connection sign in |
