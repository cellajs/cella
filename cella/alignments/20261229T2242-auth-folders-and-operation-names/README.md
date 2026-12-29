---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: generate-passkey-challenge, generate-step-up-passkey-challenge, send-sso-recovery-link, totp-challenge, core/general/helpers, flows/lti/operations, flows/lti/helpers
---
<!-- review:unreviewed -->

# The auth module groups its files by flow, and its names say what they do

Repoint imports from inside the auth module and rename three API paths. An app that imports auth only through `#/modules/auth/core` and calls the SDK gets one step: the two passkey challenge functions are `issuePasskeyChallenge` and `issueStepUpPasskeyChallenge`.

## What & why

Every auth handler calls one `<operationId>Op` in `operations/`, and routes, handlers, schemas and mocks follow the order of a sign-in. `core/general/helpers` is `core/helpers`, `flows/lti` splits into `registration`, `connections`, `launch` and `roster`, and the frontend groups `methods`, `step-up`, `sign-out` and `oauth`. A challenge or token handed out is `issue`, a throwing lookup `require`. `Passkey` and `PasskeyChallenge` are named OpenAPI schemas.

## Blast radius

Breaking for a client of the three paths below and for an app file that imports from inside the auth module. `clientCacheVersion` rises. A TOTP setup open during the deploy starts again. No database change.

## Run

No script: manual.

## Manual steps

1. SDK and paths: `generatePasskeyChallenge` is `issuePasskeyChallenge` (`/auth/issue-passkey-challenge`), and `generateStepUpPasskeyChallenge` is `issueStepUpPasskeyChallenge` (`/auth/issue-step-up-passkey-challenge`).
2. `/auth/send-sso-recovery-link` is `/auth/sso/send-recovery-link`; its SDK function keeps its name.
3. The cookie `totp-challenge` is `totp-setup`: rename it in an app's own test.
4. `#/utils/hash-token`: `newHashedToken` is `generateHashedToken`.
5. Imports from inside the backend module: `core/general/helpers/*` is `core/helpers/*`, and an LTI file is in the folder of its step (`flows/lti/launch/operations/finish-lti-launch`).
6. Session functions: `setEmbeddedSession` is `createEmbeddedSession`, `keepBrowserKey` is `refreshEmbeddedBrowserKey`, `closeSessions` is `dropRevokedSessions`, and `endMyOtherSessions` is `revokeMyOtherSessions`.
7. Imports from inside the frontend module: `auth/passkey-method`, `auth/totp-method` and `auth/sso-method` are `auth/methods/*`, `auth/step-up` is `auth/step-up/step-up`, and `auth/end-session` is `auth/sign-out/end-session`.
8. `signInOfferQueryOptions`, `pendingMagicLinkQueryOptions` and `mfaChallengeQueryOptions` are functions: call them.

## Verify

```sh
pnpm sdk
pnpm check
git grep -n -E "generate-(step-up-)?passkey-challenge|send-sso-recovery-link'|totp-challenge"   # prints nothing
```
