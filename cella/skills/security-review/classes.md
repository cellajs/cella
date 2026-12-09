# Vector classes

One class is one review iteration. The scout verifies every path below at the reviewed commit before anyone attacks, because paths move. "Holds" names files in `backend/tests/security/` unless a path says otherwise. The advisory counts come from the intake of 2026-10-28 (362 advisories over 176 direct dependencies). Paths were last verified on 2026-10-29 at main 99b66bbbd (A5, B1, C1, C3, C4, C5 at ddf0595aa; A6, B4, B5, C7, C8, D1 at c19b4138c; G1, G2, H1, H2 at 7f85b820a). In Files, `backend/src/modules/auth/` is written `auth/` where a bullet starts from it. A `Sheets` line names the OWASP cheat sheets a class owns among those an [intake](./intake.md) has read.

## A. Who acts

### A1 Token and link lifecycle
- **Gain:** account takeover.
- **Merges:** replay, a link opened in another browser, expiry, single-use races, hash-only storage, randomness and length, every carrier (magic, invitation, oauth-verification, mfa-challenge, oauth-connect, step-up code, unsubscribe).
- **Advisories:** 9 (nanoid predictability and looping on bad sizes).
- **Files:**
  - `backend/src/modules/auth/core/tokens/`: `token-lifecycle.ts`, `token-policies.ts`, `tokens-queries.ts` (the compare-and-set), `tokens-db.ts`, `operations/open-link-token.ts`, tests `token-lifecycle.test.ts`, `token-policies.test.ts`.
  - Token kinds in `shared/config/config.default.ts` (and `config.template.ts`): six, `oauth-verification, invitation, mfa-challenge, magic, oauth-connect, step-up`; policies are exhaustive through `satisfies Record<TokenType, TokenPolicy>`.
  - Issuers: `auth/magic/operations/send-magic-link.ts`, `auth/oauth/operations/send-oauth-verification-email.ts`, `auth/oauth/oauth-handlers.ts` (connect token), `auth/mfa/operations/mfa-challenge.ts`, `auth/step-up/operations/send-step-up-code.ts`.
  - Invitation issuers: `modules/memberships/operations/email-invitations.ts` (every membership invitation link), `auth/invitations/operations/{resend-invitation,confirm-invitation-address}.ts`, `modules/system/operations/invite-users.ts`.
  - Spenders: `auth/sessions/operations/sign-out.ts`, `auth/mfa/operations/mfa-challenge.ts`, `auth/passkeys/passkeys-handlers.ts`, `auth/oauth/operations/{spend-connect-token,run-oauth-callback}.ts`, `auth/general/general-handlers.ts` (invitation), `auth/step-up/step-up-handlers.ts`.
  - Unsubscribe: `modules/notification/helpers/category-token.ts`, `operations/unsubscribe.ts`, routes in `notification-routes.ts`.
  - Other random sources: `auth/passkeys/operations/passkey-challenges.ts` and `auth/totps/totps-handlers.ts` (A3), `modules/service-accounts/helpers/api-key.ts` (A5), `lib/mailer.ts` (CSP nonce).
- **Holds:**
  - `magic-link`: replay of an opened link through another link's cookie, sign-in from a browser that did not ask, an email scanner using the link up, a planted link while signed in, sign-up for someone else's address.
  - `sign-out-magic-link`: the next person at a shared computer reopening the owner's link. `sign-out-mfa-challenge`: a session kept alive through a challenge at sign-out.
  - `totp-replay`: a replayed code at sign-in, step-up and setup, and two sessions from one code at once (A3 scope).
  - `unsubscribe-tokens`: a link for another user or category; GET changes nothing, POST turns off.
  - `auth/tokens/token-lifecycle.test.ts`: hash-only storage, replacement rules, browser binding, unknown or expired tokens, two concurrent mfa-challenge spends (exactly one wins), spend through the single-use cookie, rollback keeps the token.
  - `backend/tests/invitations/*`: replay after accept, a token bound to another user, the single-use cookie, expiry, two racing sessions, another invitation's data.
  - Two auth-1 removals re-verified at HEAD in `removed-protections.json`.
- **Asks:** one table, token kind x (issue, open, spend, expire, revoke with its session, race, other account) -> the line that enforces it and the test; where each random value comes from (`crypto` or nanoid) and its length.
- **Not this class:** session cookie, MAC and fixation belong to A2. TOTP, passkey and MFA factor verification belong to A3. Provider sign-in and callback state belong to A4. API keys, access tokens and signing keys belong to A5. Invitation-address takeover and cross-site GET per type belong to C7. Secrets at rest and logs belong to D1.

### A2 Sessions and cookies
- **Gain:** account takeover.
- **Merges:** the cookie MAC, attributes, injection through a name or attribute value, fixation at sign-in, the session cap, sign-out ending the stream and the cache entry, last-seen, session cache races.
- **Advisories:** 5 (hono cookie name and attribute injection, NBSP prefix on read).
- **Files:**
  - `backend/src/modules/auth/core/general/helpers/cookie.ts`: the only module importing `hono/cookie` (`setCookie`, `getCookie`, `deleteCookie`).
  - `backend/src/modules/auth/core/sessions/`: `operations/{create-session,resolve-session,sign-out,revoke-sessions}.ts`, `helpers/sign-in-context.ts`, `sessions-queries.ts`, `session-listeners.ts`.
  - `backend/src/middlewares/guard/session-cache.ts` (TTL 10 s), `backend/src/middlewares/update-last-seen.ts`.
  - Other session writers: `modules/me/me-handlers.ts`, `modules/me/operations/{revoke-my-sessions,toggle-mfa}.ts`, `modules/user/operations/delete-accounts.ts`, `modules/entities/entities-listeners.ts`, `modules/entities/operations/stream-session-recheck.ts`.
  - `backend/src/modules/oauth-server/provider.ts`: oidc-provider's own cookies, signed with `cookieSecrets`.
  - `backend/src/utils/hash-token.ts` (session, API key and link lookup by HMAC-SHA-256 of the token under `DATA_HASH_SECRET`) and `backend/src/utils/safe-equal.ts` (hash both sides, then `timingSafeEqual`).
  - `cella/docs/authentication/SESSIONS.md`. The `Set-Cookie` mentions in `auth/{oauth,totps,passkeys,general}/*-routes.ts` are OpenAPI header documentation only.
- **Holds:**
  - `cookie-integrity`: an unsigned cookie, a value signed for another cookie name, a past max age, a foreign secret.
  - `session-model`: a forged secret via a cached session id, the stored hash replayed as a cookie, an expired session via a warm cache, a failed lookup that must not sign out.
  - `session-cache-race`: a revoked session kept by an in-flight lookup.
  - `session-endings`: sign-out, revoke from another device, MFA on, cap eviction, same-browser replace, deleted account; the open stream and cache entry die with the session.
  - `session-recheck`: a session revoked on another instance, expired, user deleted outside the API.
  - `tests/sign-in/session-cap` (oldest beyond the cap evicted) and `tests/sign-in/sign-out` (a forged cookie naming the victim's session id revokes nothing).
  - `auth/tokens/token-policies.test.ts`: SameSite per policy.
- **Asks:** every `setCookie` call's name and attribute values against the five advisories (does any value come from a request?); a new session id at sign-in; what a stolen cookie does after sign-out.
- **Not this class:** session cache correctness and the 10 s window belong to C8. Slot caps on the relay and stream belong to C1 and B5. Step-up and MFA proofs belong to A3. Token kinds, magic links and invitations belong to A1. Device-id PII hashing and log redaction belong to D1. `X-Forwarded-For` for the sign-in address belongs to A6. CSRF and Origin on the cookie routes belong to C7.

### A3 Second factors and step-up
- **Gain:** account takeover.
- **Merges:** WebAuthn verification (origin, rpId, one purpose and one answer per challenge, counter, attestation), TOTP (encrypted secret, lockout in every process, replay), the step-up window and its methods, the factor race, MFA on and off, the lost-factor path.
- **Advisories:** 1 (simplewebauthn attestation chain).
- **Files:**
  - `backend/src/modules/auth/{passkeys,totps,mfa,step-up}/`. `auth/mfa` has no routes file: `mfa-queries.ts`, `operations/{factor-rules,mfa-challenge}.ts`; the toggle route is in `me-routes.ts` with `modules/me/operations/toggle-mfa.ts`.
  - `backend/src/middlewares/guard/step-up-guard.ts`: three guards, `stepUpGuard` (account), `stepUpFactorGuard` (factor), `stepUpEnrollGuard` (enroll).
  - `verifyRegistrationResponse` and `verifyAuthenticationResponse` are called only in `auth/passkeys/`; `verifyPasskeyAssertion` callers: `passkeys-handlers.ts`, `mfa-challenge.ts`, `step-up-handlers.ts`.
  - `verifyTotp` callers: `mfa-challenge.ts`, `step-up-handlers.ts`; `confirmTotpSetup` caller: `totps-handlers.ts` (setup).
  - `requireStepUp` outside the guards: `modules/oauth-server/interactions.ts` (consent), `modules/service-accounts/operations/update-service-account.ts` (re-enable); `readStepUp` in `toggle-mfa.ts`, `send-step-up-code.ts`, `step-up-handlers.ts`.
  - Stamp writers: `updateSessionSteppedUp` in `auth/sessions/sessions-queries.ts` (called from `passkeys-handlers.ts`, `totps-handlers.ts`, `step-up-handlers.ts`); `setUserSession(... steppedUpVia)` in `mfa-challenge.ts` and `toggle-mfa.ts`.
  - Sign-in without an MFA challenge: `finish-sign-in.ts` runs `startMfaChallenge` for magic and provider sign-in; a passkey sign-in sets the session at once (documented in `AUTHENTICATION.md`).
- **Holds:**
  - `passkey-challenges`: a reused sign-in challenge, a sign-in challenge answering MFA, another account's passkey on MFA, a stale counter, a clone whose counter moved during verification, another account's credential id on registration.
  - `passkey-verification`: wrong challenge, foreign origin, foreign rpId, user presence without verification, a signature of another key.
  - `mfa-challenge`: a second session via a completed challenge's cookie; a wrong factor keeps the challenge open.
  - `totp-replay`: a replayed code on MFA, a sign-in code reused as step-up, a setup code reused as second factor, one code sent twice at once.
  - `brute-force-limits`: guessing codes via `/auth/step-up`, many accounts from one address, one account from many addresses, a lockout ended in the database but still held in a process.
  - `step-up`: a sign-in or MFA passkey response used as step-up, a wrong code, a code emailed to another session, no email code with MFA on.
  - `step-up-routes`: stale session, another session's step-up, expired window, recent sign-in without a held factor, SSO without MFA, for every guarded route.
  - `step-up-db-failure`: a pool timeout or deadlock answers 503 or 409, never a 401 that counts as a wrong code, and stamps nothing.
  - `mfa-factor-race` (factor delete racing the MFA toggle), `mfa-step-up` (the toggle needs step-up, MFA on needs both factors, an SSO session cannot turn MFA on).
  - `tests/sign-in/{totp,passkey}` (another user's passkey id on delete, a second key refused); `tests/sign-in/devices*` and `device-id` cover new-browser notices and device cookies.
- **Asks:** the WebAuthn L3 verification steps as a checklist against the `@simplewebauthn/server` options; the step-up-routes table against the AUTHENTICATION.md table.
- **Not this class:** session cookie MAC, fixation and `setCookie` values belong to A2, including the `totp-challenge` cookie signing and name binding. The `sso` stamp, `email_verified` and the connection id through MFA belong to A4. Machine tokens, API key hashing and OAuth consent contents belong to A5 (the step-up on them is table 2). Secrets in logs and `DATA_ENCRYPTION_KEY` handling belong to D1. The rate limiter store shape belongs to C8.

### A4 Provider and institutional sign-in
- **Gain:** account takeover.
- **Merges:** state, nonce, PKCE, id_token verification, which provider claims are trusted (`email_verified`), account linking and its 409 family, the verification email, every `ctx.redirect` target, SAML and OIDC federation (assertion signature, audience, replay, metadata trust), the tenant sign-in policy.
- **Advisories:** none.
- **Files:**
  - `backend/src/modules/auth/flows/oauth/`: `oauth-handlers.ts`, `oauth-routes.ts`, `oauth-schema.ts`, `identities-{db,queries}.ts`, `helpers/{providers,code-flow,oauth-cookie,provider-profile}.ts`, `operations/{provider-round-trip,redirect-to-provider,run-oauth-callback,oauth-verification-url,send-oauth-verification-email,spend-connect-token}.ts`.
  - `backend/src/modules/auth/flows/sso/`: `sso-routes.ts`, `role-from-claims.app.ts`, `helpers/{federation-client,federations,federation-keys,transform-sso-claims}.ts`, `operations/{start-sso,sso-callback,complete-sso-sign-in,connect-sso-identity,create-sso-account,sso-recovery,insert-sso-membership,get-sso-entry,list-sign-in-federations}.ts`.
  - `backend/src/modules/connections/`: routes, queries, `operations/{create,update,delete,get,assert-claim-values-free}`.
  - Tenant sign-in methods: no tenants method module; the policy field is `tenants.authMethods` in `modules/tenants/tenants-db.ts`, enforced in `backend/src/middlewares/guard/tenant-guard.ts`.
  - Redirect: `backend/src/lib/error.ts` (redirect handling).
  - Docs: `cella/docs/AUTHENTICATION.md`, `cella/docs/authentication/SSO.md`.
  - Routes: social starts and callbacks use `publicGuard` with `tokenLimiter` on callbacks; SSO routes are all `publicGuard`; connections CRUD uses `userGuard, sysAdminGuard` and takes the tenant from the path.
  - Tests live at: `backend/tests/sign-in/{oauth,sso,sso-policy}.test.ts`, `backend/tests/sso-federation-client.test.ts`, `backend/tests/connections.test.ts`, `backend/tests/invitations/claim-on-signup.test.ts`, `backend/tests/security/oauth-connect.test.ts`.
- **Holds:**
  - Login CSRF and injected callback: `oauth` (invalid state, no state cookie for each provider; the cookie must name the same provider).
  - Authorization code swap: `oauth` (PKCE binding), `sso-federation-client` (S256 and nonce in the URL).
  - Forged or replayed id_token: `sso-federation-client` (other nonce, other client, userinfo of another subject; a rejected code forgets discovery). The nonce check for social sign-in is the oauth4webapi `expectedNonce` in `auth/oauth/helpers/providers.ts`.
  - Implicit linking by address: `oauth` (an address that matches a local user without identity gives 409, connect to another user's address gives 409, a provider account of another user).
  - A signed-out sign-in moving a verification to another inbox: `oauth`.
  - Connect to a victim account via forged state or stale pin: `oauth-connect`, `oauth`.
  - An account from an unproven address (OAuth sign-up, invite): `oauth`.
  - Wrong institution or domain: `sso` (institution not accepted, no address, provisioning off, another user's identity without pin). Recovery abuse: `sso`.
  - Tenant policy: `sso-policy` (a member's identity bound however they signed in, no magic link to an institution-proven address).
  - Connections admin: `connections` (non-sysadmin and sso off, domain uniqueness).
  - Claim on proof: `invitations/claim-on-signup` (claims bind only to the proven account).
  - Redirect: `oauth` (an attacker `redirectPath`), plus the `shared` safe-redirect unit tests.
- **Asks:** the RFC 9700 client checklist per provider; a table of trusted claims; a table of redirect targets and their origin (all build on `appConfig.frontendUrl` today); federation metadata refresh and signature.
- **Not this class:** machine tokens, the OAuth server, consent and the `oauth-grants` test belong to A5 (that test covers the OAuth server, not provider sign-in). Sessions, MFA, step-up after sign-in and the device cookie belong to A2 and A3. Invitation-address takeover through the confirmation link belongs to C7. Magic-link mechanics belong to A1. Log content of federation refusals belongs to D1. The discovery fetch (`oauth-metadata-fetch-*` tests) belongs to C5.

### A5 Machine proofs and the authorization server
- **Gain:** token forgery, so everything a tenant holds.
- **Merges:** `jwtVerify` options (algorithms, audience per tenant, issuer, clock tolerance, typ), the JWK set and the `next` -> `current` -> `retired` promotion that nothing runs today, API key hash and prefix, scope masking, `client_credentials`, consent, the token-grant cache after a revocation, the CSRF skip that covers API keys but not bearer tokens (AUTH_SUBSTRATE section 1), a key sent with a browser `Origin`, the tenant-of-key check before any lookup.
- **Advisories:** 6, plus 2 pattern lessons (jose padding oracle, hono JWT scheme and NumericDate; pattern: hono algorithm confusion x2).
- **Sheets:** Microservices_Security.
- **Files:**
  - `backend/src/modules/oauth-server/` (not under `auth/`): `keystore.ts` (mint, ensure, load private set, public set), `verify-access-token.ts` (the only `jwtVerify`), `adapter.ts` (hashes `AuthorizationCode` and `RefreshToken` ids; service accounts are their own clients), `interactions.ts` (consent routes), `provider.ts`, `grant-policy.ts`, `revoke-grant.ts`, `server.ts`, `signing-keys-db.ts`, `resources.ts`.
  - The `oauth` service: `backend/src/modules/oauth-server/oauth-service.ts` (calls `mintMissingSigningKeys`, then `createProvider`; started in-process by the API under singleVM).
  - `backend/src/modules/service-accounts/`: `helpers/api-key.ts`, `operations/{issue,create,revoke}-api-key.ts`, `service-accounts-queries.ts`.
  - `backend/src/middlewares/guard/`: `machine-guard.ts`, `token-guard.ts`, `actor-guard.ts`, `api-key-cache.ts`, `token-grant-cache.ts`, `invalidate-cache.ts`.
  - `jose` is imported in `verify-access-token.ts` (verify), `keystore.ts` (mint and local set), `signing-keys-db.ts` (type). The `mcp/` package holds no jose, jwt or Bearer code; MCP tokens are checked in the backend `tokenGuard`.
  - Tests: `backend/tests/{oauth-server,service-accounts,mcp,mcp-service}.test.ts`, `backend/src/modules/mcp/mcp-{server,tools}.test.ts`, `backend/src/middlewares/guard/{token-guard,api-key-cache}.test.ts`, `backend/tests/auth-methods/{enforcement,route-methods}.test.ts`.
- **Holds:**
  - `token-guard.test.ts` (`it.each(forgeries)`): other issuer, expired, another organization's audience each give 401 and set no actor, with a positive control.
  - `api-key-scope`: a read-only key cannot mint write scopes through `client_credentials`.
  - `oauth-metadata-fetch-limit`: bounds metadata document and sector fetches per address.
  - `route-guards`: each route's guard chain. `csrf`: cross-site form posts are refused.
  - `oauth-server.test.ts`: a wrong client secret, a resource outside the deployment (`invalid_target`), a token acts as the service account masked by scopes, revoking a connected app revokes its tokens.
  - `service-accounts.test.ts`: a revoked key gives 401, a browser Origin gives 403, a foreign tenant gives 403 (guard order puts `tenant-guard` before the tenant lookup), roll overlap, expiry boundary, a disabled account with a cached key, revoke through another account, an account without a grant at the tenant door, only the hash is stored, the list never shows the hash.
  - `api-key-cache.test.ts`: an account drop empties its keys, an in-flight read at the drop stores nothing, unknown keys are never cached.
  - `mcp.test.ts`: a tokenless call gets the RFC 9728 challenge, a call outside scope is refused per call; `token-guard.test.ts`: an API key on the MCP face is no token.
  - `auth-methods/*`: tenant sign-in policy against `actor.authMethod` (tokens carry `auth_method`); A4 policy tests, cited here for the token path.
  - In code: key shape and CRC reject typos before a lookup (`api-key.ts`); the `Origin` refusal and live grant reads in `machine-guard.ts`; `isSystemAdmin` false for every machine proof; `client_secret_basic` and `none` only, PKCE required (`provider.ts`).
- **Asks:** the verify options as a table; a forged token under each wrong option; the CSRF skip decision; a token used after its grant or key is revoked, within the cache TTL; the rotation gap; audience, issuer and tenant checked on every face (REST, MCP, the relay, LTI), and a kind checked by every verifier; every route a key or token reaches narrowing by scope and by binding, none falling back to its owner's role above the token's organization; session-only routes (passkeys, keys, clients, address change) refusing keys and access tokens; a service account, its keys and tokens after its creator is demoted or leaves, or the account is disabled; routes that take an actor, user or tenant id from the request; routes that use a connection's or client's stored secret for a caller who cannot read it; whether a request without a proof can look like an internal actor.
- **Not this class:** session cookie signing and the session cache belong to A2. Magic link and invitation token lifecycle belong to A1. `hash-pii`, TOTP and cookie helpers in `backend/src/utils` belong to A2 and A3. The Yjs upgrade token belongs to B5. MCP tool-level reads and writes belong to B6. Request-size caps on tokens and the metadata fetch size belong to C1. The metadata document fetch belongs to C5. IP-based trust for the system admin belongs to A6. Provider-side OIDC sign-in with `oauth4webapi` belongs to A4.

### A6 Address-based trust
- **Gain:** system admin from a spoofed address.
- **Merges:** `SYSTEM_ADMIN_IP_ALLOWLIST` through `isSystemAccessAllowed`, where the client address comes from behind the load balancer (which forwarded header, set by whom), the internal listener's peer check (`internalSourceRefusal`), rate-limiter keys by address, geoip, request details in emails.
- **Advisories:** 3, plus 1 pattern lesson (hono `ipRestriction` IPv4-mapped IPv6, non-canonical IPv6, IPv4 bypass; pattern: spoofed connection info).
- **Files:**
  - `backend/src/middlewares/guard/sys-admin-guard.ts` (reads the `isSystemAdmin` that `userGuard` sets only from an allowed address).
  - `backend/src/lib/listeners.ts` (`internalSourceRefusal`), `backend/src/lib/request-details.ts` (country, browser, os; no address), `backend/src/lib/geoip.ts`, `backend/src/middlewares/rate-limiter/` (`helpers.ts`, `core.ts`).
  - Added files: `backend/src/utils/get-ip.ts` (the one function that yields the client address), `backend/src/utils/system-access.ts` (allowlist parsing and `isSystemAccessAllowed`), `backend/src/utils/ip-subnet.ts` (`toRateLimitIp`, `isPublicPeer`, `isPublicDestination`, `unmapIPv4`).
  - Other call sites: `middlewares/guard/user-guard.ts` (sets `isSystemAdmin`), `modules/auth/sessions/operations/{resolve-session,create-session}.ts`, `modules/mcp/mcp-tools.ts` (copies `x-forwarded-for` and `authorization` into the in-process request), `modules/oauth-server/interaction-policy.ts` (rebuilds a Context from `cookie`, `x-forwarded-for` and the node socket).
  - Infra: `cella-cli:src/infra/caddy/Caddyfile` is the SPA proxy and reads no client address; the API machines sit behind the Scaleway load balancer (`cella-cli:src/infra/resources/loadbalancer.ts`, `forwardProtocol: 'http'`, no proxy protocol); machines take no inbound but the load balancer's address on the service and agent ports (`cella-cli:src/infra/resources/security-groups.ts`, `inboundDefaultPolicy: 'drop'`); internal frontends admit private-network sources only.
- **Holds:**
  - `backend/src/utils/get-ip.test.ts`: forged left-most entries ignored, `x-real-ip` ignored, rightmost entry, trimming, null.
  - `system-admin-ip`: a session cached from the allowlisted address gives no system scope from another (`x-forwarded-for` varied), and the reverse order.
  - `internal-listener`: a public peer is refused on every route and on the CDC upgrade, secret or not; the public listener and dot-segment paths cannot reach the internal routes.
  - `backend/tests/emails/request-details.test.ts`: request details appear only in email about the recipient's own action, never the inviter's.
  - `backend/src/utils/ip-subnet.test.ts`: mapped and differently spelled forms share a bucket; private, loopback and ULA are not public.
  - The machines drop all inbound but the load balancer's address, so no client reaches the API without the load balancer.
- **Asks:** one function that yields the client address, its inputs per deployment (load balancer, dev, test), and a test with a forged forwarded header; canonical form of allowlist entries; the hono version minimum for the three fixes.
- **Not this class:** rate-limit budgets per route belong to E1. Header and body parsing differentials belong to C7. The CDC and relay shared secrets after the peer check belong to the class of their module (B5 for the relay). Network ACLs, security groups and load balancer IAM belong to the infra review (F3).

## B. What they may do

### B1 Object-level access across every read path
- **Gain:** cross-tenant read.
- **Merges:** cross-tenant and cross-organization reads, 404 against 403, home scoping and elevated roles, drafts, share links, nullable ancestors, the RLS backstop as `runtime_role`, a system admin without a membership, catchup views, Yjs document to entity, MCP tool reads, counters and member previews, `listUsers` search, who sees whom (`read` on `user`), activities, notifications.
- **Advisories:** none.
- **Sheets:** Authorization, Authorization_Patterns, Authorization_Decisions_And_Output_Handling, Authorization_Policy_And_Data_Distribution, Insecure_Direct_Object_Reference_Prevention, Multi_Tenant_Security.
- **Files:**
  - The engine: `shared/src/permissions/` (`check-access.ts`, `engine/check.ts`, `visitor-views.ts`, `row-conditions.ts`, `access-scopes.ts`).
  - `backend/src/permissions/`: `get-valid-product.ts`, `get-valid-channel.ts` (re-exported by `index.ts`), `readable-rows.ts` (`listedProductsWhere`, `ownDraftsWhere`, `readableChannelsWhere`, `boundRowsWhere`), `read-grants.ts` (the grants as SQL), `split-by-permission.ts`, `view-read-status.ts` (`viewReadStatus`); the grants themselves are the engine's (`readGrants`, `channelReadGrants` in `shared/src/permissions/check-access.ts`); `backend/src/core/list-read-check.ts`.
  - `backend/src/db/tenant-transaction.ts` (`tenantRead`, `tenantWrite`).
  - `backend/src/modules/entities/entities-queries.ts`; `backend/src/modules/memberships/helpers/member-counts.ts`.
  - `backend/src/modules/entities/helpers/send-to-stream.ts` (dispatch and read decisions) and `entities/stream/` (`send-signal.ts`, `audiences.ts`, `build-change.ts`, `subscriber-manager.ts`).
  - `backend/src/modules/mcp/` (`mcp-tools.ts`, `mcp-server.ts`, `mcp-routes.ts`; no read code of its own); `backend/src/modules/yjs/operations/authorize-yjs-editor.ts` (the document-to-entity access check); `shared/src/documents/yjs-token.ts` (B5).
  - `getUsersOp` in `backend/src/modules/user/operations/get-users.ts`, query in `user-queries.ts`; `backend/src/permissions/visible-people.ts`.
  - Activities: no read route, and no API code reads the table.
  - Callers: `getValidProduct` in `modules/attachment/operations/{get-attachment,update-attachment,link-attachment-keys}.ts` and `authorize-yjs-editor.ts`; `getValidChannel` in organization, memberships (`get-members`, `list-invitations`, `plan-invites`, `create-memberships`, `delete-memberships`, `update-membership`, `resend-pending-invitation`, `withdraw-pending-invitation`) and service-accounts operations; `listedProductsWhere` in the attachments and bundles lists, `get-unseen-counts.ts`, `mark-seen.ts` (with `ownDraftsWhere`), `member-counts.ts`, `propagation-hints.ts`; `readableChannelsWhere` in the organizations list and `lti-contexts-queries.ts`; `splitByPermission` in `delete-attachments.ts`, `delete-organizations.ts`; `filterExistingProductIds` in `entities/embedding-queries.ts`; `checkAccessPerActor` in `notification/operations/fan-out.ts`.
  - The template has one product (attachment) and one channel (organization): `listedProductsWhere` reads the first list, `readableChannelsWhere` the second.
- **Holds:**
  - `read-sweep`: every route whose path names a channel or product id, for each type of the app, answering a row its caller may not read otherwise than a missing one, or a read of the caller's own tenant naming it. Callers: another tenant's admin, its member who is the row's organization admin, a holder of each home role whose `read` cell is not 1, an API key that may read the organization alone, a visitor.
  - `cross-tenant`: a user of tenant A reading or writing on tenant B's path, or signing tenant A's attachment from B's session.
  - `cross-org`: org B ids in a body, a query or a membership or invitation path on tenant A's path (404), a batch delete naming a foreign id, `getUser`/`listUsers` outside a shared org, a cache warmed on org A's path served on org B's.
  - `defense-in-depth`: `listOrganizations` leaking another tenant's organization. `product-existence`: 403 only for a readable row.
  - `backend/src/permissions/{get-valid-product,get-valid-channel,split-by-permission,read-scope,view-read-status}.test.ts`: foreign-tenant and foreign-organization rows read 404; a draft channel for a non-member; a bulk call acting on another author's draft; engine, SQL and dispatch agreeing on every row across random policies; a grant below the organization or a row condition proving no catchup frontier.
  - `entities/stream/send-mirror.test.ts`, `entities/helpers/send-eligibility.test.ts`: a stale topic registration after membership removal, a reader of only a non-first row, a malformed membership poisoning a batch, batch against single decisions.
  - `tests/catchup-baseline`, `tests/catchup-propagation`: a view outside memberships leaking numbers, a hint naming an unreadable row.
  - `notification-access`: inbox, instant email and digest naming a left organization's items. `mark-seen`: confirming a deleted or hidden attachment.
  - `member-visibility`, `user-organizations`, `user-list-system-role`, `member-personal-view`, `deleted-tenant`, `tenant-access`.
  - `system-admin-writes`: the system role alone reading or writing inside a tenant, a join without the role or a recent factor.
  - `yjs-token` and `tests/yjs-http`: token or pull/push for an entity the caller may not update; `tests/mcp` and `mcp-server.test.ts`: a call outside scopes.
  - `tests/integration/rls-security`: attachment reads across tenants and without tenant context as `runtime_role`, writes for another tenant or none, and the removal of a tenant not due; `tests/integration/schema-verification`: channel tables have no RLS, composite FK on product tables and on every channel reference, a channel slug key per tenant and none across tenants, a runtime grant beyond its map.
  - `permission-engine-boundary`: any file but `check-access.ts` importing `getAllDecisions`. `readable-rows` (a channel list holds what the single read admits, drafts included, on the app's matrix too). `route-guards`. `tests/organization-member-previews` (at most 3 previews, only `UserMinimalBase` fields). `pnpm test:core:runtime`.
- **Asks:**
  - PERMISSIONS.md's rule "any grant the single-row path honours must appear in lists and over SSE" as a table: path x grant source (membership, relation, share, draft) -> the test. The paths to cover: single row, list, SSE, MCP tools, counters, member previews, search, activities, Yjs, catchup.
  - Per row a route loads by id: tenant, organization and the named channel compared in the read. Per write: the same scope repeated in its WHERE or lock, or a role or membership that changed after the check passes. A personal object (session, passkey, key, push subscription, preference) on a `[userGuard]`-only route is filtered on the session's user.
  - Per create, move and batch: the engine decides on the target, on source and target for a move, and on each row of a batch. Per cross-row reference (id array, embedding, mention, link, binding) and per sub-resource (files, description, children, activities): what its writer or reader reaches, and whether the parent row's own rule (`own`, draft, bound) decides.
  - Per answer: a 403, 409, 412 or validation error comes only after the access decision.
  - Per list: the engine's filter in every query mode and for a caller with no readable channel; filters, sorts and the derived search column over served columns only; an option the caller may not use refused, never dropped; slug, code, number and search lookups under the same filter; no request query or body spread into a query; counts against row conditions; organization-wide reads over channels below where the caller holds no role.
  - Which paths reach tombstones, drafts and archived rows, for whom, and which state transitions the server orders.
- **Not this class:** role escalation, last admin and invitations belong to B2. Which fields a reader sees (`membershipShownTo`, `mfa`, system `role`, secret columns, email in user lists) belongs to B3. Stream fan-out mechanics (subscriber caps, membership refresh timing, session close, signals) belong to B4; the disclosure question stays here. Yjs token lifecycle and claims belong to B5. MCP token audience, scopes and consent belong to B6. The client-address and system-admin allowlist belong to A6. The tenant policy, tenant context and database logins belong to G2 and G1; their tests stay cited here as the backstop.

### B2 Roles and function-level access
- **Gain:** escalation inside a tenant.
- **Merges:** role escalation on a membership update, the last admin, invitations (role against the inviter's, resend, pending, declined, draft), the service-account role cap and bindings, `system_roles` written by the admin connection only, the system role in user lists, tenant lifecycle actions, app-defined roles (`elevated`, `prepareRoles`).
- **Advisories:** 2 (hono improper authorization, JWT scheme).
- **Sheets:** Authorization, Authorization_Patterns, Authorization_Decisions_And_Output_Handling, Authorization_Policy_And_Data_Distribution, Insecure_Direct_Object_Reference_Prevention.
- **Files:**
  - `backend/src/modules/memberships/` (also holds the invitation routes in `memberships-routes.ts`).
  - `backend/src/modules/auth/core/invitations/operations/{accept-invitation-token,confirm-invitation-address,get-redeemed-link,may-sign-up,resend-invitation}.ts`.
  - `backend/src/modules/service-accounts/`, `backend/src/modules/system/` (`system-schema.ts` has no role field; `system_roles` has no app writer, only seeds and migrations: `backend/scripts/seeds/00-init.seed.ts`, `backend/scripts/migrations/10-rls.migration.ts`), `backend/src/modules/tenants/`.
  - Guards in `backend/src/middlewares/guard/`: `sys-admin-guard.ts`, `tenant-guard.ts`, `user-guard.ts`, `step-up-guard.ts`.
  - `shared/config/hierarchy-config.ts`.
  - Call sites: `leaveMembership` in `me/me-routes.ts` and `me/operations/leave-membership.ts`; account deletion in `user/operations/delete-accounts.ts` (last admin by cascade).
- **Holds:**
  - `last-admin`: demote, remove, leave, delete the account, two admins removed concurrently: all 409 `last_admin`, with a positive control. Deleting the organization frees the account; an organization whose other members have no proven address goes with it.
  - `membership-update`: a member cannot promote self. `permission-enforcement`: a member session cannot update the org, invite as admin, resend or delete memberships.
  - `pending-invitations`: no account oracle on list, resend, invite, check; a member cannot withdraw. `declined-invitations`: a declined invitation cannot be accepted by id, token or inbox proof. `resend-invitation`: no re-mint of rejected, revoked, accepted or used invitations.
  - `tests/invitations/*`: draft invites held, only `prepareRoles` dispatch, a member cannot publish; invite and accept flows.
  - `tests/service-accounts`: a member cannot create an account, key scopes mask grants, revoke through another account, no grant at the tenant door, quota.
  - `tests/integration/admin-only-write-guard`: `runtime_role` cannot insert, update or delete `system_roles`, nor write `activities`, `sync_state` or `sync_incidents`, even with the grant open; the admin connection and the user-delete cascade still work.
  - `user-list-system-role` (B3 field visibility, listed because the plan names it); `tests/system-update-user`; `tests/tenants`.
- **Asks:**
  - Every write that carries a role or a binding, who may set it and the cap, as a table, a role from an SSO or LTI claim included; what each cap does when one side resolves no role.
  - Routes: a route without a guard refused at load, and every public route public on purpose; routes under an organization, channel or product id whose chain ends at `userGuard` or `actorGuard`; what each chain proves, in order; per gated capability (publish, archive, export, role change, a share), every route that reaches it, custom verbs and batches included, and its check.
  - Memberships: what accepting an invitation binds and checks again, and whether a response carries a token; whether a caller can become `createdBy` of a row it did not create; when an implied membership ends and at which role it starts; per proof and per connection, how long a lost role, membership, account or key keeps working, against the written window; every route that returns users or memberships, its visibility rule and fields; any act-as path; how the first system admin comes to exist.
  - Tenants: every path that reaches tenant data without `tenantGuard`; what a connection's claim binds to and which tenants the resulting session reaches; the tenant's sign-in policy against every proof and every path that issues a session; what a system route reaches without a membership, and the join; what a demo account can call; per gate (sign-up, self-join, demo creation, a request form), every entry; what ends with a tenant, an organization or a member, and what a restore brings back.
- **Not this class:** field visibility of `role` and the system role in user lists belongs to B3. Cross-tenant and object reads belong to B1. Invitation address takeover belongs to C7. API key hashing and token signing belong to A5. Session cache and bindings cache staleness belong to C8. SSE and catchup grants belong to B1 and B4.

### B3 Property-level access
- **Gain:** secret exposure, integrity.
- **Merges:** mass assignment (the body pick), the writable set per update route, the secret-column registry (responses, logs, the CDC row image), visibility by relation (the MFA setting, the personal view, addresses of organization members, invited addresses), `included` membership, activities `changedFields`, base against full schemas.
- **Advisories:** none.
- **Sheets:** Mass_Assignment.
- **Files:**
  - `backend/src/db/secret-columns.ts`: the registry (api_keys.hash, oauth_clients.secretHash, passkey_challenges.challengeHash, sessions.secretHash and steppedUpSecretHash, signing_keys.privateJwk, tokens.secretHash and singleUseToken, totps.secret), the allowed look-alikes and the pattern, with the app's own tables spread in from `secret-columns.app.ts`.
  - `withActorRefs` in `backend/src/modules/actors/actor-refs.ts` (single-row `withActorRef`); output is `ActorRef` (id, kind, name, slug, thumbnailUrl; no email).
  - `backend/src/modules/activities/` (`activities-db.ts`, `activities-schema.ts`, mocks, module; no route reads it). Readers: `backend/src/lib/cdc-socket.ts` and `modules/entities/entities-queries.ts` (selects `id` only).
  - Every `*-schema.ts`.
  - Tests: `backend/tests/security/{mass-assignment,response-secrets,user-mfa-visibility,member-personal-view,profile-image-urls,trace-redaction}.test.ts`; `cdc/src/tests/secret-columns.test.ts`.
- **Holds:**
  - `mass-assignment`: `updateMe` with `email` and `mfaRequired` beside `givenName`, `updateOrganization` with another `tenantId` and `createdBy`; the row keeps both.
  - `response-secrets`: nine routes searched for every stored value of a secret column and every secret column name.
  - `user-mfa-visibility`: a member who sees the user and an admin of another org reading `mfaRequired` on `getUser` and `listMembers`; the field is absent without `include=mfa`.
  - `member-personal-view`: another member's hide, mute and order in `listMembers`; pins that email is shown org-wide.
  - `profile-image-urls`: an avatar or banner pointed at another host. `trace-redaction`: a token in a request span and in the request log line (D1).
  - `cdc/src/tests/secret-columns.test.ts`: a new column matching the secret pattern in neither map.
- **Asks:** per update route the writable columns against its schema, read from the OpenAPI document as request-bodies.test does; per response schema the fields and the relation that may see them; the values `changedFields` carries; the same allowlist on every secondary write path (batch update, copy, import, MCP tool), and a check of the new value when an update changes a parent; every served row selected through `servedColumns` or answered through `servedRow`, error bodies and sign-in answers included; each `include` or related row decided on its own, not on the anchor's check; stream frames, activities, logs, job payloads and notification bodies against the REST allowlist; a field that differs per viewer in a shared or cached answer; the schema a share link's visitor reads.
- **Not this class:** the role ceiling on `inviteMembers`, `createServiceAccount` and `updateMembership` belongs to B2. `welcomeText` and description media URLs (`requireBlockMediaUrls`) belong to C4. HLC `fieldTimestamps` and `replayed` in `stx` belong to C1. Row reach of listMembers, listUsers and getUser belongs to B1. Invitation-address takeover belongs to C7.

### B4 Stream fan-out
- **Gain:** cross-tenant read by fan-out, denial of service.
- **Merges:** `accessDecisions` per change and per signal, a change sent too wide, a signal's ids as an existence leak, a membership change mid-stream, a session end closing the stream, the stream session recheck, CR or LF in `frame.event` and `id` passed to `writeSSE`, the subscriber cap (`streamConnectLimiter`), catchup frontiers (`opaque`, `forbidden`), propagation hints, the `pg_notify` payload.
- **Advisories:** 1 (hono SSE control-field injection through CR or LF).
- **Sheets:** WebSocket_Security.
- **Files:**
  - `backend/src/modules/entities/stream/`: audiences, build-change, change-bundles (product changes held per audience and decided when sent), helpers, send-signal, signal-registry, subscriber-manager, types, versioned-signals.
  - `backend/src/modules/entities/entities-handlers.ts` (stream handler, catchup), `backend/src/schemas/stream-schemas.ts`.
  - `sync-events.ts` is the frontend prioritizer file; the backend equivalents are `modules/entities/entities-listeners.ts` and `stream/send-signal.ts`.
  - `cdc/src/lib/api-messages.ts` (audience key, activity id), `cdc/src/lib/setup-check.ts` (the publication's draft row filter, compared before every subscription).
  - `backend/src/modules/entities/helpers/send-to-stream.ts`: `accessDecisions`, `rowReadDecisions`, `readerFrames`, `sendChange`, `sendMoveOuts`.
  - `backend/src/modules/entities/entities-listeners.ts`: bus listeners for product events, session end, membership refresh plus user signal, versioned reader signal; `backend/src/lib/cdc-socket.ts` (`noteGeneration` ends every stream on a new generation).
  - `backend/src/modules/entities/helpers/session-streams.ts` (`closeStreams`, `closeStreamsWhere`, `closeOrganizationStreams`, `resyncStreams`); `backend/src/modules/entities/operations/stream-session-recheck.ts` (60 s recheck).
  - `backend/src/modules/tenants/operations/apply-tenant-status-change.ts` (archive and restore close the streams); `backend/src/modules/auth/core/sessions/operations/revoke-sessions.ts` (emits `session.revoked`).
  - `sendSignal` callers: `entities-listeners.ts`, `modules/notification/operations/{fan-out,mark-read}.ts`; declarations in `modules/memberships/memberships-module.ts` and `modules/notification/notification-module.ts`.
  - Catchup: `modules/entities/operations/{stream-catchup,propagation-hints}.ts`, `backend/src/permissions/view-read-status.ts`.
- **Holds:**
  - `session-endings`: a signed-out, revoked, evicted, replaced, MFA-superseded or deleted-account session keeps streaming.
  - `session-recheck`: a session revoked on another instance, expired, deleted outside the API; a changed system role or factor leaves the stream open; a stalled reader stalls the recheck.
  - `outside-writes`: a removed member keeps reading through a cached session after a CDC membership event; the bindings version moves at every membership write.
  - `entities/stream/send-mirror.test.ts`: a removed member still receives, draft rows reach anyone, a several-row event misses its second-row reader.
  - `entities/stream/send-signal.test.ts`: a signal reaching another user, a stream whose membership is gone, another organization or an undeclared type.
  - `entities/stream/move-out.test.ts`: a reparented row stays visible to who lost it. `entities/helpers/send-eligibility.test.ts`: a malformed membership poisons the batch.
  - `tests/catchup-baseline`: numbers for a foreign org or a mismatched path. `tests/catchup-propagation`: a hint names an unreadable row. `tests/sync-generation`: generation read as the API role.
  - `tests/attachment-notifications`: a mention reaches an account without read access. `tests/integration/cdc-event-bus`: two memberships removed in one transaction arrive as one event.
  - `entities/stream/frames.test.ts`: the heartbeat is a named event and stops with the stream.
- **Asks:** the fan-out table (change kind x subscriber relation -> frame or nothing); where event names and ids come from; what a deleted tenant's subscribers still receive; the per-user subscriber cap; when each frame is decided, against which copy of the memberships; what delete frames and signals carry; who can inject a change message (the CDC socket, the bus, a notice); whether range, catchup and tombstone reads are the list's filter over a scope the server names; whether notifications, digests and pushes check the read again when sent.
- **Not this class:** object-level reads and range reads belong to B1. The CDC secret and the internal listener belong to the `internal-listener` test and A6. Sign-up pace and account creation belong to the A classes. The `pg_notify` of the Yjs log and the relay belong to B5. Invitation visibility as a property belongs to B3. Frontend handling of frames (`frontend/src/query/sync/`) is client code.

### B5 Collaborative documents
- **Gain:** cross-tenant read, integrity.
- **Merges:** the upgrade token (short-lived, signed by the backend, verified with the public half in the relay), token audience per document, origin validation at upgrade, awareness payload abuse, `/internal/yjs/materialize` on the internal listener, outside writes, update-log retention, relay outage behaviour.
- **Advisories:** 2 (ws origin and memory disclosure).
- **Sheets:** WebSocket_Security.
- **Files:**
  - `shared/src/documents/yjs-token.ts`.
  - `backend/src/modules/yjs/`: `yjs-routes.ts`, `yjs-handlers.ts`, `yjs-internal-handlers.ts`, `operations/{get-yjs-token,authorize-yjs-editor,materialize-description,record-outside-write}.ts`, `helpers/sign-yjs-token.ts`, `yjs-module.ts`, `yjs-materializers.ts`.
  - `yjs/src/`: `server/{upgrade,ws-server,auth}.ts`, `data/permissions.ts`, `collab/{relay,materialize,sweep,compaction,sessions}.ts`, `constants.ts`.
  - `backend/src/lib/listeners.ts` (internal listener, `internalSourceRefusal`).
  - `postMaterialize` in `yjs/src/collab/materialize.ts` is the only caller of the internal route; `authorizeDocument` has one non-test caller in `yjs/src/server/upgrade.ts`; `signYjsToken` has one caller in `get-yjs-token.ts`.
  - Tests: `backend/tests/security/{yjs-token,yjs-materialize,internal-listener}.test.ts`, `backend/tests/{yjs-http,yjs-outside-write}.test.ts`, `yjs/src/tests/*.test.ts` and `yjs/src/tests/integration/*.test.ts`.
- **Holds:**
  - A token for another document, tenant or type: the URL entity type, tenant and entity id must equal the signed claims (403) (`yjs/src/tests/upgrade-handler.test.ts`).
  - A forged or edited token: Ed25519 verify with the public key only, the relay cannot mint (`auth.test.ts`).
  - A revoked member: a new token is refused at the route and the relay refuses a reconnect (`revocation.test.ts`); an open socket closes at `exp`.
  - Scope forgery: storage, session key and the materialize body use the scope read from the row, not the token (`permissions.test.ts`).
  - Frames before authorization never apply; the pre-verification queue is capped.
  - Materialize: a wrong or missing secret, a public address peer, a public listener path, a wrong tenant or organization, no eligible editor, a suspended tenant, a stale merge against an outside write (`yjs-materialize`, `internal-listener`).
  - `yjs-token` and `tests/yjs-http`: token or pull/push for an entity the caller may not update.
- **Asks:** a token reused for another document or after a membership loss; one socket serving a second document or outliving its token; the origin check; what a client writes into awareness that others render (with C4); what the relay accepts from a read-only or scoped token (awareness, stateless messages, writes); who can write the update-log notice the relay trusts. Message caps belong to C1.
- **Not this class:** frame, document and send-buffer sizes belong to C1. The table name from the token's `entityType` belongs to C3 (here only the `isProduct` gate). Presence colours and names rendering belong to C4. Block media URL sanitizing belongs to C4. Description content as stored XSS belongs to C4.

### B6 MCP face
- **Gain:** cross-tenant read.
- **Merges:** the token-only face, audience per organization endpoint, `tools/list` against scopes (unfiltered by decision), the step-up scope answer, confused deputy, token passthrough, session ids, tool descriptions and entity content returned to a model (the client's problem, stated once), rate limits per actor.
- **Advisories:** none.
- **Sheets:** MCP_Security.
- **Files:**
  - `backend/src/modules/mcp/`: `mcp-tools.ts` (redispatches through `app.fetch`; input schema, tool outcome), `mcp-server.ts` (JSON-RPC methods, scope mask), `mcp-handlers.ts`, `mcp-routes.ts` (guards `[tokenGuard, tenantGuard, orgGuard]`, `mcpRequestLimiter`), `mcp-module.ts`.
  - The tool registry is the OpenAPI registry read by `buildMcpTools` in `mcp-tools.ts`; the tool marker is `xMcpTool` in `backend/src/core/openapi-extensions.ts`, checked at route build in `backend/src/core/x-routes.ts`.
  - The `mcp` service: `backend/src/modules/mcp/mcp-service.ts` (own `createBaseApp`, mounts only `mcpHandlers`); `SERVICE=mcp` starts it; in-process under singleVM in `backend/src/main.api.ts`.
  - `backend/src/middlewares/guard/token-guard.ts`, `machine-guard.ts` (`setActorFromToken`), `backend/src/modules/oauth-server/{verify-access-token,resources,provider}.ts`.
  - Tools registered today: four `xMcpTool` routes, all attachments, in `backend/src/modules/attachment/attachment-routes.ts`.
  - Tests: `backend/tests/mcp.test.ts`, `backend/tests/mcp-service.test.ts`, `backend/src/modules/mcp/mcp-server.test.ts`, `mcp-tools.test.ts`, `backend/src/middlewares/guard/token-guard.test.ts`, `backend/tests/security/{api-key-scope,oauth-grants}.test.ts`.
- **Holds:**
  - `token-guard.test.ts`: forged, expired, other-issuer, `alg:none` and HS256-with-public-key tokens never set an actor; a token for another organization's MCP resource is refused.
  - `tests/mcp.test.ts`: a token for another tenant gives 401; a read token calling a write tool gets the scope to step up to (single and batch); a tool call charges the route's own limiters once.
  - `api-key-scope`: a read-only key cannot mint a write token through `client_credentials`.
  - `mcp-server.test.ts`: arguments the route schema refuses never reach the route; a tool outcome never carries SQL or a 5xx message.
  - `oauth-grants`: a member-less user, a revoked grant, a removed membership or a revoked key stops an existing token at the next request.
  - `tests/mcp-service`: the MCP service serves the routes and runs in-process.
- **Asks:** the MCP security best practices page as a checklist; which headers and which actor the internal redispatch carries, whether it acts on the target the scope check saw, and only on routes marked `xMcpTool`; a tool call with a token minted for another organization's endpoint.
- **Not this class:** token signing, key rollover and revoke caches belong to A5. Object-level reads behind a tool belong to B1. Consent, redirect URI matching, CIMD fetch, PKCE and mix-up `iss` belong to the OAuth server (A5, with `oauth-metadata-fetch-ssrf` and `oauth-connect` tests). Batch size, HLC in tool stx and body size belong to C1. Process-local caches in a split worker belong to C8. Prompt injection through returned content is the MCP client's problem.

## C. What goes in

### C1 Resource exhaustion by input shape
- **Gain:** denial of service.
- **Merges:** unbounded collections (the trigger), a chunked request against `bodyLimit`, JSON depth, compressed JWE, ReDoS (zod 2023, sanitize-html, ws), nanoid sizes, and every own cap: `maxPageSize` and `skip`, `include` lists, search terms, Yjs update size, uploads (`max_size`, `max_number_of_files`), SSE subscribers, pg-boss payloads, CDC batches, email batches.
- **Advisories:** 30 (zod, hono chunked body limit, jose JWE, ws fragments and header count, yaml nesting, node-server aborted handshake, otel baggage).
- **Files:**
  - `backend/src/middlewares/body-limit.ts`, `backend/src/schemas/common-schemas.ts`, `backend/src/middlewares/rate-limiter/` (`core.ts`, `helpers.ts`, `limiters.ts`, `points-cache.ts`, `tests/`), `backend/src/lib/transloadit.ts`.
  - `backend/src/modules/entities/stream/` and its handler `backend/src/modules/entities/entities-handlers.ts`.
  - The relay: `yjs/src/` (`server/ws-server.ts`, `server/upgrade.ts`, `server/rate-limiter.ts`, `constants.ts`) and `backend/src/modules/yjs/`.
  - Config: `shared/config/config.default.ts` (`pageSizes`, `maxBodySize`, `uppy`, `localBlobStorage`); `config.template.ts` repeats them.
  - `ctx.req.json()` call sites: `middlewares/rate-limiter/buckets.ts` (email and bulk-length readers, after `dynamicBodyLimit`), `modules/yjs/yjs-internal-handlers.ts`, `modules/oauth-server/interactions.ts`; `modules/mcp/mcp-routes.ts` takes `jsonBody(z.any())`.
  - `JSON.parse` sites: `backend/src/lib/cdc-socket.ts` (each CDC frame), `modules/yjs/helpers/{description-update,sanitize-block-media}.ts`, `backend/src/utils/extract-keywords.ts` (stored descriptions).
  - pg-boss is cron-only: `backend/src/lib/pg-boss.ts`, `jobs-service.ts`; no `boss.send` with request data.
- **Holds:**
  - `request-bodies`: an array or record schema in the OpenAPI document without `maxItems` or `maxProperties` (zod collection exhaustion).
  - `backend/src/schemas/common-schemas.test.ts`: `maxPageSize` 0, 1001, 2^53 and negative, malformed `skip`, an `orderBy` outside its fields.
  - `backend/tests/yjs-http.test.ts`: a Yjs push chunk over 512 KB (400) and a body over 1 MB (413 `body_too_large`), with a full chunk as positive control.
  - `backend/src/modules/yjs/operations/append-yjs-update.test.ts`: an update over `yjsMaxUpdateBytes`. `yjs/src/tests/upgrade-handler.test.ts`: `yjsPendingQueueCap`.
  - `backend/src/middlewares/rate-limiter/tests/` and `brute-force-limits`: the limiters' budgets (policy per route belongs to E1).
- **Asks:** one cap table: input dimension -> cap -> where enforced -> test; a chunked body against the limit; `JSON.parse` depth; a regex inventory where user input meets a `RegExp`; the hono, jose and ws version minimums. Request strings in the OpenAPI document without `maxLength`, `enum`, `format` or `pattern` are listed by running the scout over the document (request side, path params excluded).
- **Not this class:** rate-limit policy per route and budgets belong to E1. SSE fan-out and backpressure correctness belong to B4. SQL cost of `OFFSET` and `ILIKE`/`fold_search` belongs to C3. Outbound fetch size of OAuth client metadata (`oauth-metadata-fetch-limit`) belongs to C5. CDC socket authentication belongs to E3 and B5. XSS in sanitized HTML (sanitize-html, dompurify) belongs to C4. The hono CORS ReDoS advisory is unused (no CORS middleware in `backend/src/middlewares/app.ts`) and belongs to C7.

### C2 Object-shape poisoning
- **Gain:** code execution in a browser, integrity.
- **Merges:** `__proto__` and `constructor` keys in bodies, records, query params and i18n interpolation; `Object.assign` with request keys; JSON columns and who writes them (`tenants.restrictions`, `toolsConfig`, settings); Yjs map keys; objects stored in IndexedDB.
- **Advisories:** 6 (dexie, immer, hono `parseBody` dot notation, DOMPurify config pollution).
- **Files:**
  - `boundedRecord` in `backend/src/schemas/common-schemas.ts`.
  - JSON columns (17 files): `tenants.restrictions` in `backend/src/modules/tenants/tenants-db.ts`; `toolsConfig` in `backend/src/db/utils/channel-columns.ts`; organization settings are `organizationFlags` and `setupConfig` in `backend/src/modules/organization/organization-db.ts`.
  - `frontend/src/query/` cache merges. Persisted stores: `ui-store.ts`, `user-store.ts`, `navigation-store.ts`, `board-store.ts`, `offline-files-store.ts`, `docs-search-store.ts` (under `frontend/src/modules/...`) and `frontend/src/query/sync/sync-store.ts`.
  - `backend/src/utils/merge-patch.ts`: the one merge helper (`applyMergePatch`, RFC 7396, on the row an update locked; `userFlags` merge in SQL, `||` with the nulls stripped). `backend/src/core/stx/*` (stx field maps).
  - `shared/src/config-builder/utils.ts` (`mergeDeep`, config build only; skips `__proto__`, `constructor`, `prototype`).
  - `shared/src/documents/derive-description-core.ts`, `backend/src/modules/yjs/helpers/sanitize-block-media.ts` (`JSON.parse` of block JSON).
  - Test: `backend/tests/security/request-bodies.test.ts`.
- **Holds:**
  - `request-bodies`: every array and record in the OpenAPI document has a size bound (a record with a million keys).
  - Zod 4 drops `__proto__` from record and object input.
  - Enum-keyed records: `channelToolsConfigSchema` keys must be a storable slot of the row's type (`backend/src/schemas/tools-config.ts`); quota keys must be in `quotaKeys` (`tenants-schema.ts`); flag objects are `z.object` over config keys (`organization-schema.ts`, `user-schema.ts`).
  - `applyMergePatch` merges the parsed patch into the stored value and skips `__proto__`, `constructor` and `prototype` keys on top of Zod dropping `__proto__`.
  - The persisted sync store saves `generation`, `caughtUpAt`, `refetchDueAt` and the keyed `orgs` map; `contrast`, `publicAlertsSeen` and `hintsSeen` belong to `ui-store.ts`.
  - `Object.fromEntries` in `auth/sso/helpers/transform-sso-claims.ts` uses config-listed keys (`federation.snapshotClaims`).
- **Asks:** a record with `__proto__` through every record-taking route; the JSON column table; the dexie and immer version minimums.
- **Not this class:** block JSON walking and HTML sanitizing belong to C4. The metadata document fetch by `oidc-provider` (`modules/oauth-server/provider.ts`) belongs to C5 and C7. Rate limit on that fetch belongs to C1. `sql.raw` keys (counter keys in `modules/entities/counters-queries.ts`) belong to C3. Record size caps belong to C1. Yjs map keys: no app code reads user map keys; document size belongs to C1.

### C3 SQL assembly and identifiers
- **Gain:** code execution on the server, so cross-tenant read.
- **Merges:** every `sql.raw` argument: `member-counts.ts` (`'${type}'`, `scopeColumn`), `entities-queries.ts` (jsonb paths from entity types), `counters-queries.ts`, `yjs-queries.ts` (table and column names), `rls-helpers.ts` (setting names), `path-column.ts`; sort keys and `ORDER BY` from a request; `ILIKE` escaping of `%`, `_` and `\`; `current_setting` values; migrations written as strings.
- **Advisories:** 13 (drizzle identifier escaping, pg 2018 in eleven rows).
- **Files:**
  - `backend/src/modules/memberships/helpers/member-counts.ts`, `backend/src/modules/entities/entities-queries.ts`, `backend/src/modules/entities/counters-queries.ts`, `backend/src/modules/yjs/yjs-queries.ts`, `backend/src/db/rls-helpers.ts`, `backend/src/db/utils/path-column.ts`.
  - Added by grep: `backend/src/modules/entities/counter-keys.ts` (`likeAny` builds `col LIKE 'prefix%'` from constant prefixes), `backend/src/db/utils/jsonb-counters.ts` (`jsonbIntRaw`, inlines a jsonb key with `'` doubled), `backend/src/utils/sql.ts` (`textSearchFilter`, the only LIKE helper), `backend/src/utils/order-column.ts` (`getOrderColumns`), `backend/src/db/tenant-transaction-opening.ts` (the `BEGIN; SELECT set_config(...)` text for the API and the relay, `yjs/src/data/db.ts`).
  - `shared/src/config-builder/entity-hierarchy.ts` (`pathColumnSql`, `homeIdSql`, the text `sql.raw` receives); `shared/src/utils/schema-naming.ts` (`toColumnName`, `toTableName`).
  - Other raw sites: `yjs/src/data/permissions.ts`, `cdc/src/pipeline/{record-flush,verify}.ts`, `cdc/src/utils/apply-flush-deltas.ts`, `backend/src/lib/jobs-health.ts`, `backend/scripts/jobs.ts`, `backend/bench/seed-utils.ts`.
  - `cdc/dist/main.js` is a build artifact, not a site.
- **Holds:**
  - Types come from hierarchy enums; `backend/src/modules/schema-contracts.test.ts` is the test the plan names.
  - `backend/src/utils/order-column.test.ts`: the sort lookup and fallback. `backend/src/db/utils/path-column.test.ts`: the SQL path expression equals the TS path.
  - In code: the idAlphabet check (`tenant-transaction-opening.ts`); the `isProduct` gate before dynamic table names (`yjs-queries.ts`, `yjs/src/data/permissions.ts`); signed-token binding of `entityType` (`yjs/src/server/upgrade.ts`); `escapeLikePattern` (`utils/sql.ts`); `jsonbIntRaw` quote doubling.
- **Asks:** a table of every raw argument's origin (config enum, hierarchy column, request); the escape helper and its callers; a search term with `%`.
- **Not this class:** RLS policy semantics around `current_setting` belong to G2. `q` and `maxPageSize` caps and `boundedRecord` belong to C1. `lastPostedAtOrder` (memberships `orderBy=lastPostedAt`) is a sort expression in a column map and enters this table if it holds raw text. Whether a refused tenant id answers 400 or 500 is error handling (E3).

### C4 Output encoding: HTML, PDF, email, CSS
- **Gain:** code execution in a browser on the app origin.
- **Merges:** the DOMPurify call in `blocknote/full-html.tsx` and its options against the 37 advisories (IN_PLACE, SAFE_FOR_TEMPLATES, custom elements, config pollution, mXSS, open redirect); `sanitize-html` in the backend and its call sites; `escapeValue: false` on both i18n instances; the formula guard of every table export and the Markdown escape of an export's documents; pdf.js executing JavaScript on open in the attachment preview (`attachment/render/pdf.tsx`); `docs/code-viewer.tsx`, `ui/chart.tsx` and `themer.ts` (`--brand: ${color}`) as sinks; email rendering (`neutralizeBrevoTags`, `sanitizeEmailSubject`); SVG and HTML uploads served from the public bucket; Yjs awareness names; `Content-Disposition` on downloads; the Content-Security-Policy of the app origin.
- **Advisories:** 68 (DOMPurify 37, sanitize-html 17, react and react-dom 8, i18next 2, react-pdf 2, maplibre 1, i18next-http-backend 1).
- **Files:**
  - `frontend/src/modules/common/blocknote/full-html.tsx`: the DOMPurify import, URI regexp and call.
  - `sanitize-html` is a backend dependency with call sites in `backend/emails/components/safe-html.tsx` (`sanitizeEmailHtml`, `SafeHtml`) and `backend/src/lib/mailer.ts` (HTML params).
  - `escapeValue: false`: `frontend/src/lib/i18n.ts` and `backend/src/lib/i18n.ts`; emails use `backend/emails/i18n.ts` with `escapeValue: true` and a `plainText` opt-out.
  - Exports: `spreadsheetCsv` and its formula guard in `shared/src/bundle/csv.ts` (callers `frontend/src/lib/export.ts` and `shared/src/bundle/tables.ts`); `escapeMarkdownText` in `shared/src/bundle/blocks-to-markdown.ts`.
  - pdf.js: `frontend/src/modules/attachment/render/pdf.tsx` (worker bundled from react-pdf's pdfjs copy, see `frontend/vite.config.ts`; `file` comes from `attachment-render.tsx`).
  - `frontend/src/modules/docs/code-viewer.tsx` (shiki `codeToHtml`, used by `docs/viewer-group.tsx`); `frontend/src/modules/ui/chart.tsx` (`<style dangerouslySetInnerHTML>`, used only by stories); `frontend/src/modules/common/themer.ts` (`color` from `appConfig.theme.colors`).
  - Email: `neutralizeBrevoTags` in `backend/src/lib/mailer.ts`; `backend/src/utils/sanitize-email-subject.ts`; templates use `plainText` for subject, preview and greeting (`backend/emails/templates/*.tsx`); `backend/emails/renderer/escape-string.ts`. Other raw sinks: `backend/emails/components/primitives/raw.tsx`, `container.tsx`, `backend/emails/components/email-button.tsx`, `backend/emails/renderer/jsx-to-string.ts`.
  - Upload templates: `shared/config/transloadit-config.ts` (public avatar, cover and newsletter; private attachment, whose `use` list exports `':original'`); `backend/src/lib/transloadit.ts` only signs params. Uppy types: `shared/config/config.default.ts`, `frontend/src/modules/attachment/table/use-attachments-upload-dialog.ts`.
  - CDN origins: `shared/src/config-builder/app-config.ts`, `shared/src/is-cdn-url.ts`.
  - Downloads: no `Content-Disposition` in `backend/src`, `frontend/src`, `shared/src` or `cella-cli:src/infra`; downloads are a client `<a download>` of a blob (`frontend/src/lib/export.ts`) or a presigned or CDN URL (`attachment-render.tsx`, `attachments-carousel.tsx`).
  - Awareness: `frontend/src/modules/common/description/collaborative-blocknote.tsx` (sets `user: { name, color }`); peers render with BlockNote `YCursorPlugin`; the relay (`yjs/src/collab/relay.ts`, `yjs/src/constants.ts`) checks awareness client-id ownership, rate and entry counts.
  - Response headers: the app origin is served by Caddy with a CSP (`cella-cli:src/infra/caddy/Caddyfile`, built by `frontendHeaders` in `shared/src/frontend-csp.ts`, which the proxy service's `headers` in `cella/infra/description.yml` names, asserted by `cella-cli:src/infra/tasks/smoke.ts` and `cella-cli:src/infra/tests/unit/caddyfile.test.ts`), plus HSTS, `X-Frame-Options SAMEORIGIN` outside `/embed/`, `nosniff`, referrer, permissions and COOP. The API sets Hono `secureHeaders` (`backend/src/middlewares/app.ts`, `shared/src/service/health-app.ts`) with no CSP of its own; the bucket and CDN set none in `cella-cli:src/infra/`.
  - CSP shape: `script-src 'self'`, with `*.gleap.io` under `has.chatSupport` (no `unsafe-inline`, no `unsafe-eval`), `style-src 'self' 'unsafe-inline'`, `img-src 'self' blob: https: data:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `connect-src` lists the API, Yjs, S3, maps and the monitoring DSN's origin, Transloadit under `has.uploads` and gleap under `has.chatSupport`.
- **Holds:**
  - `tests/emails/email-escaping`: a sender, org, actor or context name cannot inject a link into invite, mention and digest email; button text cannot inject markup into the Outlook fallback; subject and preview stay unescaped while the rendered email escapes once.
  - `tests/emails/brevo-send`: a name cannot open a Brevo template tag, no `|safe` on an undeclared key, typed placeholder text is not filled, digest user text is neither markup nor Brevo syntax.
  - `block-media-refs`: a document cannot load media from outside the organization (client writes, malformed media block, welcome text, relay writes), and a link card loads only asset images and links only to http(s).
  - `profile-image-urls`: an avatar or banner cannot point at another host through a CDN-prefixed URL.
  - `upload-visibility`: an attachment cannot be stored public by choosing the public bucket, no system upload token without the system role, public templates store re-encoded images.
  - `cella-cli:src/infra/tests/unit/caddyfile.test.ts`: Caddy binds the CSP header; `cella-cli:src/infra/tasks/smoke.ts` fails a deploy without it.
  - `cella/tests/proxy-contract.test.ts`: the proxy redirects a share link and the OAuth metadata root locations to the app's own service paths, and never to another origin.
- **Asks:** sink -> sanitizer options -> version minimum as a table; pdf.js `isEvalSupported` and the worker origin; the SVG upload policy; `--brand` validation; the CSP's remaining reach (CSS injection, `img-src https:` beacons, markup injection, the `*.gleap.io` script host).
- **Not this class:** sanitize-html ReDoS belongs to C1. DOMPurify prototype pollution belongs to C2. The i18next-http-backend path traversal and URL injection belong to C5. Presigned URL shape and storage keys belong to C6. Hono headers and `secureHeaders` defaults belong to C7 and A2.

### C5 Server-side requests and outbound trust
- **Gain:** secret exposure (cloud metadata), reads of internal services.
- **Merges:** the six server-side `fetch` sites (client metadata for CIMD, the provider round trip, Brevo, geoip, the health probe, the relay's materialize call), federation metadata, Transloadit and Companion fetching a user's URL for `@uppy/url`, the planned link cards (in-app fetch of user URLs) and webhooks (outbound to user URLs), the metadata address (infra M3), DNS rebinding, redirects followed, size and time caps, TLS verification.
- **Advisories:** 1 (i18next-http-backend).
- **Files:**
  - `frontend/src/modules/common/uploader/helpers/uppy-helpers.ts`: `@uppy/url` with `COMPANION_URL` and `COMPANION_ALLOWED_HOSTS` from `@uppy/transloadit`; used by `open-image-upload.ts` and `blocknote/custom-file-panel/uppy-upload-panel.tsx`.
  - `backend/src/lib/health-probe.ts` (caller `backend/src/lib/health.ts`), `backend/src/lib/geoip.ts`, `backend/src/lib/mailer.ts` (Brevo), `yjs/src/collab/materialize.ts` (the relay's materialize call), CIMD and provider fetches in `backend/src/modules/oauth-server/`.
  - `backend/src/lib/guarded-fetch.ts` is the one fetch of an address a tenant, a member or a third party supplies: the CIMD fetch (`providerFetch` in `provider.ts`), the LTI calls and `backend/src/modules/link-cards/`. It vets each hop with `isPublicDestination` in `backend/src/utils/ip-subnet.ts` and connects to the vetted address.
  - The service code is `backend/src/modules/oauth-server/oauth-service.ts` and `backend/src/modules/mcp/mcp-service.ts`, each a `SERVICE` of the backend image (`waitForApi` in `shared/src/service/wait-for-api.ts`). `mcp-tools.ts` uses an in-process `app.fetch`, not a network call.
  - `cdc/` has only a WebSocket client (`cdc/src/network/websocket-client.ts`). `backend/src/lib/transloadit.ts` only signs params. S3: `backend/src/lib/object-storage.ts` builds a client for `https://${appConfig.s3.host}`.
  - `backend/src/modules/push/helpers/push-service-endpoint.ts` and `push-sender.ts` (endpoint allowlist).
- **Holds:**
  - `oauth-metadata-fetch-limit`: a flood of first-time client ids from one address fetches no more documents than the budget (`clientMetadataFetchLimiter`); the same flood through the consent page shares the budget; a cached document naming a `sector_identifier_uri` makes no sector fetch; known clients refresh without spending the budget; discovery and JWKS stay outside the budget.
  - `backend/src/modules/push/push-sender.test.ts`: the metadata address and a `;`-suffixed lookalike host are refused as push endpoints (host allowlist, legacy `url.parse` differential).
  - `oauth-metadata-fetch-ssrf`: a client id on a link-local address is refused by the guarded fetch before any request; the provider adds its 5 KiB cap and 2.5 s timeout.
  - `backend/src/lib/guarded-fetch.test.ts` and `backend/tests/link-cards.test.ts`: private, mapped and literal addresses, a redirect into a private address or past the limit, HTTPS to HTTP, a lying `Content-Length`, a gzip body past the cap, a stall, and a host that answers the check with one address and the connection with another; link cards refuse sign-in details, other ports and non-public literals before fetching, and store only sniffed JPEG, PNG, GIF or WebP.
- **Asks:** one outbound policy, decided once before link cards and webhooks ship: destination rule (private ranges and the metadata address refused), redirect limit, size and time caps, no credentials forwarded; today's sites against it as a table.
- **Not this class:** provider claims, `redirect_uri` handling and `state`/open redirect belong to A4. Email content and templating belong to D3. Cloud metadata address blocking at the network layer belongs to F3 (M3 is noted here). SVG and HTML uploads, signed URL scope and `logo_uri` rendering belong to C4 and C6. Companion's own fetching of user URLs happens at Transloadit; CSP `connect-src` for it is in `shared/src/frontend-csp.ts`.

### C6 Files and storage
- **Gain:** cross-tenant read, code execution in a browser.
- **Merges:** storage keys (traversal, one key space per tenant), presigned URL lifetime and scope per variant, public against private bucket, a content type trusted from the client, filenames in headers, size caps, image conversion, replaced-image release, the deleted-storage sweep, upload token minting, uploads by service accounts (open), the offline file cache in the browser, bucket policies and hashed asset paths (infra G1).
- **Advisories:** none.
- **Files:**
  - `backend/src/modules/attachment/helpers/` (`signed-url.ts`, `storage-key.ts`, `stored-file.ts`, `signed-url.test.ts`).
  - `backend/src/modules/attachment/operations/`: `get-presigned-urls.ts`, `create-attachments.ts`, `link-attachment-keys.ts`, `delete-replaced-images.ts`, `delete-attachments.ts`.
  - `backend/src/lib/object-storage.ts` (S3 client, `storedObjectSize`, `deleteStoredObjects`, `deleteStoredPrefix`), `backend/src/lib/transloadit.ts` (+ `transloadit.test.ts`), `backend/src/db/storage-columns.ts`.
  - The `me` upload token: `backend/src/modules/me/operations/get-upload-token.ts` (route in `me-routes.ts`, handler in `me-handlers.ts`).
  - Templates: `shared/config/transloadit-config.ts`; visibility: `shared/src/upload-visibility.ts`.
  - Sweep: `backend/src/modules/entities/operations/clear-deleted-storage.ts`, queue `modules/entities/deleted-storage-db.ts`.
  - Tests: `backend/tests/deleted-storage.test.ts`, `backend/tests/replaced-images.test.ts`.
  - Frontend: `frontend/src/modules/attachment/{file-url.ts,helpers/parse-uploaded.ts,offline/{download-service,upload-service,storage-service,attachments-db}.ts}`, `common/uploader/helpers/{uppy-helpers,fresh-assembly-options}.ts`, `frontend/src/query/local-user-db.ts`.
  - Callers: `deleteReplacedImages` from `update-me.ts`, `update-user.ts`, `update-organization.ts`; `signedUploadParams` only from `get-upload-token.ts`; `getSignedUrlFromKey` only from `get-presigned-urls.ts`; `deleteStoredObjects` from `delete-replaced-images.ts` and `clear-deleted-storage.ts`; `deleteStoredPrefix` only from `clear-deleted-storage.ts`; `storedObjectSize` via `stored-file.ts`.
- **Holds:**
  - `storage-keys`: planting another tenant's or member's key on an own attachment row, `..` and dot segments, a `blob:` key signed or hidden behind a prefix, a client naming a bucket or claiming public, a planted key presigned, an upload token into another organization, linking keys by a non-uploader, twice, or to a deleted row. Enforced in `namesUploaderStorage` and `isSignableKey` (`storage-key.ts`) and `isOrganizationKey` (`media-ref.ts`).
  - `signed-url.test.ts` and `operations/get-presigned-urls.test.ts`: presign of another tenant's, denied or missing id with one `refusedIds` answer (no existence oracle).
  - `upload-visibility`: public file via the public bucket for an attachment, a non-admin newsletter token; `transloadit.test.ts`: a public template exports only re-encoded images.
  - `attachment-idempotency`: a replay returning another member's rows. `profile-image-urls`: an avatar or banner at a foreign host.
  - `deleted-storage` and `replaced-images`: a sweep or release deleting a key a live row, a seed or another holder names.
  - A missing storage key in the bucket is refused (`storedFileSize` HEADs every variant, 400 `missing_object`). Signed upload params expire in 15 minutes with a nonce per token; the token route is limited per user (`limiters.ts`).
- **Asks:** a presigned URL for another tenant's key; a key with `..`; a file declared `text/html` on the public bucket; what the bucket origin shares with the app origin (with C4); who may sign what, for how long, and what a revoke, a delete or a row going private changes for stored objects and issued URLs; every signing route, anonymous and secondary ones included, applying the row's rule (private, draft, bound); an export's per-item checks at build and its check at download; what an anonymous visitor gets from a share code, and who may mint one; on public and token routes, each id in the request proven to belong to the anchor row.
- **Not this class:** content-type rendering, CSP, SVG in the editor and the `img-src https:` beacon belong to C4. Tombstone range reads leaking `keys` and filenames to later members belong to B1. Storage keys and S3 secrets in logs, and `S3_ACCESS_KEY_*` at rest, belong to D1. Bucket policies, `minimumReleaseAge`, the frontend bucket's hashed paths and the builder's links belong to the infra review (G1). Rate limiter bypass of the upload-token limiter belongs to A6 and B4. Transloadit's own fetching through `/document/convert` belongs to C5.

### C7 Request parsing, routing and cross-site differentials
- **Gain:** guard bypass, reaching internal routes.
- **Merges:** `routedPath` in `server.ts` with encoded paths (`lib/listeners.ts` already notes `/api/%2e%2e/internal/cdc`), repeated and encoded slashes, header de-duplication, a cross-site form post per Content-Type, the absence of CORS as the design, the load balancer's prefix handling, the Host header, `Referrer-Policy` on invoke-token paths, `isbot` as a bypass.
- **Advisories:** 8, plus 1 pattern lesson (hono mount prefix with encoded paths, query after the fragment, CSRF middleware bypass by Content-Type x2, Vary injection, path confusion; node-server encoded slashes, repeated slashes, double dots).
- **Sheets:** REST_Security.
- **Files:**
  - `backend/src/server.ts`: `routedPath`, the `getPath` option that strips `/api`, `/mcp` and each app worker's path (`appBackendServicePaths`) once and routes a custom method's `:verb`. The oauth process mounts itself in `backend/src/modules/oauth-server/server.ts` with `startsWith` on the raw `req.url`; the load balancer prefix `/oauth` precedes it (`shared/src/config-builder/service-paths.ts`).
  - `backend/src/lib/listeners.ts`: `servePublic`, `internalApp` (source refusal, then body limit), `isCdcUpgradePath` (raw-target match), `serveInternal` upgrade handler. Internal routes: `/internal/yjs`, `/internal/cdc` (WebSocket upgrade only), the shared health path.
  - `backend/src/middlewares/app.ts`: chain order is request-log context, `secureHeaders` (`overwrite: false`: the invoke-token handler in `general-handlers.ts` sets its own `Referrer-Policy`), otel, request id, logger, CSRF, client version, body limit, `compressResponse` from `middlewares/compress.ts` (GET only). CSRF skips a request with an API key or access token header, and the `crossSiteRequests` modules declare (`getCrossSiteRequests` in `backend/src/lib/module.ts`). The template's set is pinned in `examined` of `backend/tests/security/csrf.test.ts`, each with what proves it: the one-click unsubscribe (`notification-module.ts`), the LTI login and launch posts (`auth-module.ts`). An `untraced` declaration also skips otel and the logger; the template declares none.
  - `backend/src/middlewares/require-no-bot.ts` (used on `metrics-routes.ts`, `magic-routes.ts` and the auth routes in `general-routes.ts`).
  - `backend/src/middlewares/guard/machine-guard.ts` (an API-key request carrying `Origin` is refused 403 `browser_origin`); `backend/src/modules/service-accounts/helpers/api-key.ts` (`hasApiKeyHeader`).
  - Infra: `cella-cli:src/infra/resources/loadbalancer.ts` (path routes with `matchPathBegin`, internal frontends and ACLs, apex redirect), `cella-cli:src/infra/caddy/Caddyfile` (frontend only). Prefixes `/api`, `/yjs`, `/mcp`, `/oauth` in `shared/src/config-builder/service-paths.ts`, and an app worker's from `backend-services.app.ts` beside it, stated again as each service's `pathPrefix` in `cella/infra/description.yml` (an app's own service in `description.app.yml` beside it); mcp, oauth and an app worker reuse the backend image under `SERVICE`, and `backend/src/routes.ts` mounts every registered module in every mode.
  - Tests: `backend/tests/prefix-mount.test.ts` and `backend/tests/request-id.test.ts` at `backend/tests/`; `csrf`, `malformed-ids`, `internal-listener` under `backend/tests/security/`.
- **Holds:**
  - `internal-listener`: the CDC socket is not reachable from the public listener under `/internal/cdc`, `/api/%2e%2e/internal/cdc`, `/api/../internal/cdc` or `/api/internal/cdc`; `/internal/yjs/materialize` is a 404 on the public listener under plain, `/api` and `/api/%2e%2e` prefixes even with the relay secret; `isCdcUpgradePath` matches only the exact raw target; dot-segment paths to the CDC socket on the internal listener are 404; an empty or missing secret is refused; a non-private peer is refused on every internal route; the health path stays served.
  - `csrf`: a form post (`application/x-www-form-urlencoded`) with a session cookie from a foreign origin, or with no Origin, is a 403 before the handler; from the app's own origin it works. Every `crossSiteRequests` declaration of an `maintainer: 'cella'` module is in its `examined` list or the test fails; each examined post passes from a foreign origin, and an undeclared sibling of each (`/notifications:resubscribe`, `/auth/lti/finish`) is a 403.
  - `malformed-ids`: malformed and NUL ids in path segments answer 400 or 404 without a 500 or a query echo.
  - `prefix-mount`: over a real socket `''`, `/api`, `/mcp` serve the same route with path, query, headers and bodies intact; an unknown path under a prefix is a 404 `route_not_found`.
  - `request-id`: a caller cannot choose the request id.
  - There is no CORS middleware; a cross-origin `fetch` with a JSON body needs a preflight that no route answers with a grant. `secureHeaders` is on every response.
- **Asks:** a request-shape table (encoding, slashes, fragment, duplicate headers, methods) against load balancer, Node and Hono together, on staging; a cross-site post with each Content-Type; the node-server version minimum; whether every handler takes tenant, organization and ids from what the guard validated, and whether a body or query field can change the organization the guard resolves roles for; whether each decision on a path string (a guard, a public-path or CSRF exemption) is bound to the matched route under HEAD, OPTIONS, a trailing slash, an encoded segment, a stripped prefix and a custom `:verb`; what an internal route or call trusts (a marker, a header, a listener, a debug or setup route), and whether an outside request can present it.
- **Not this class:** body sizes, HLC stamps and MCP batches belong to C1. Address trust, `X-Forwarded-For` and the internal listener's peer policy belong to A6. GET state change through `invoke-token` and OAuth callbacks belong to A1 (token spend) and A4. Output encoding and `Content-Type` of responses (`nosniff`) belong to C4. `isbot` is an email-scanner prefetch guard (400 `maybe_bot` for a bot User-Agent on `openLinkToken`, `getRedeemedLink`, `acceptInvitationToken` and similar), not an access control; spend semantics belong to A1. The separate mcp and oauth processes' own headers and body limits belong to their module classes (B6, A5).

### C8 Caches and cross-request state
- **Gain:** cross-user read.
- **Merges:** the membership, organization, tenant, session, API key and token-grant caches with their invalidation across processes, module-level state that outlives a request, `ttl-cache.ts`, `points-cache.ts`, the per-user database in the browser (holds), service-worker caches of API responses.
- **Advisories:** 1, plus 1 pattern lesson (hono cache middleware; pattern: per-request context not isolated).
- **Sheets:** Web_Cache_Security.
- **Files:**
  - `backend/src/middlewares/guard/*-cache.ts` (api-key, membership, org, session, tenant, token-grant) and `invalidate-cache.ts`.
  - `backend/src/lib/ttl-cache.ts`: every cache wraps it (`@isaacs/ttlcache`; `load()` coalesces reads per cache and drops results of reads older than the last invalidation). `backend/src/utils/request-coalescing.ts` (in-flight map, keys scoped by the caller).
  - `backend/src/middlewares/rate-limiter/points-cache.ts`; `frontend/src/lib/sw.ts` (Serwist).
  - The `mcp` and `oauth` services hold no cache of their own; their code is `backend/src/modules/mcp/*` and `backend/src/modules/oauth-server/*`.
  - Tests: `backend/tests/security/{outside-writes,session-cache-race}.test.ts`, `backend/src/middlewares/guard/api-key-cache.test.ts`, `backend/src/lib/ttl-cache.test.ts`, `backend/src/middlewares/rate-limiter/tests/points-cache.test.ts`.
- **Holds:**
  - `session-cache-race`: a session read in flight at a revoke stores nothing; a burst shares one read.
  - `outside-writes`: a membership removal reported by CDC drops the cached session; a revoke by another process is seen after the 10 s TTL; every membership insert, update, delete and cascade moves `actors.bindings_version` (trigger in `backend/src/db/membership-rules.ts`), which is why `membership-cache.ts` needs no drop.
  - A tenant archive or suspend moves the members' bindings version (`modules/tenants/operations/apply-tenant-status-change.ts`).
  - `api-key-cache.test.ts`: account-wide drop, in-flight read at the drop not stored, unknown key not cached.
  - `ttl-cache.test.ts`: no value read before an invalidation is stored or handed out; two caches' flights stay apart.
  - Session expiry is rechecked outside the cache (`resolve-session.ts`); the token grant is read per use (`machine-guard.ts`).
  - `points-cache.test.ts`: window and debt.
- **Asks:** a cache inventory: key, what the answer depends on, invalidation source, TTL, test; a grep for module-level mutable state in request paths; which responses a shared HTTP, CDN or service-worker cache may keep, and for whom; what a sign-out and a membership loss remove from the browser's stores.
- **Not this class:** who may read an entity belongs to B1. Token lifetimes and the key cache TTL belong to A5. Session lifecycle and revoke belong to A2. Yjs relay socket authorization held for a socket's life (`yjs/src/collab/sessions.ts`) belongs to B5. SSE subscriber state (`entities/stream/subscriber-manager.ts`) belongs to B4 and A2. HLC state belongs to C1 and E2.

## D. What comes out

### D1 Secrets and sensitive data
- **Gain:** secret exposure.
- **Merges:** the secret-column registry, `DATA_ENCRYPTION_KEY` (TOTP secrets, the private JWK), the PII hash secret, the cookie MAC key, env-mode secrets, log redaction (`redact-keys.ts`), OTel attributes, error messages, request details in emails, the CDC row image, activities, the browser (the per-user database deleted on a hard sign-out; what a soft sign-out leaves; the service worker), `.env` in dev, seeds.
- **Advisories:** 1 (otel `db.user` span attribute).
- **Files:**
  - `backend/src/db/secret-columns.ts` (registry, pattern, `secretColumnsOf`).
  - `backend/src/lib/redact-keys.ts`; `backend/src/lib/pino.ts` (adds `req.headers.authorization` and `req.headers.cookie`); `cdc/src/lib/pino.ts` and `yjs/src/lib/pino.ts` reuse `redactPaths`.
  - `shared/src/telemetry/tracing/redacting-span-processor.ts` (scrubs every span), `shared/src/telemetry/redact-url.ts` (key list), `backend/src/lib/tracing.ts` (http, undici, pg instrumentations).
  - `backend/src/lib/error.ts` (`exposesServerMessages`, `hideIfServerError`, `appErrorHandler`).
  - `backend/src/utils/data-encryption.ts` (AES-256-GCM, HKDF per purpose); users: `modules/auth/totps/helpers/totp-secret-encryption.ts`, `modules/oauth-server/keystore.ts`, `utils/list-page.ts` (page tokens, a purpose per list and params).
  - `backend/src/utils/hash-pii.ts`, `hash-token.ts`.
  - `backend/src/env.ts`, `backend/src/env-service-secrets.ts`, `runtimeSecrets` in `cella/infra/description.yml` and an app's `description.app.yml`.
  - CDC strip: `cdc/src/table-registry.ts` (`strippedKeys`), `cdc/src/utils/strip-row-data.ts`; activity: `cdc/src/lib/create-activity.ts`, `cdc/src/utils/get-changed-fields.ts` (names only).
  - Browser: `frontend/src/query/local-user-db.ts`, `frontend/src/query/local-user-storage.ts`, `frontend/src/query/idb-kv-storage.ts`, `frontend/src/lib/sw.ts`, `frontend/src/modules/auth/end-session.ts`, `frontend/src/query/on-error.ts`.
  - `.env.example` lists every secret name; no seed script reads a secret.
- **Holds:**
  - `response-secrets`: seeds real secrets, requests routes, fails when a stored secret value or a secret-named key appears in any body at any depth.
  - `trace-redaction`: a magic, invitation, unsubscribe or OAuth-callback token in a URL must not reach an exported span or the request log line.
  - `failed-query-redaction`: a request value in a failed query must not reach a log, a span or a colliding database `detail`.
  - `page-tokens`: a page token holds no readable position, and an altered or forged one, or one replayed with other params or on another list, answers 400 `invalid_page_token`.
  - `server-error-messages`: a failed query must not show in a 5xx outside development (development is the control).
  - `backend/src/env.test.ts`: a service mode boots without secrets of other modes; the API refuses to boot without the Yjs key; short or empty cookie and unsubscribe secrets refuse to boot; a rotated cookie list boots.
  - `tests/emails/security-inbox`, `request-details`. `cdc/src/tests/secret-columns.test.ts`: a column matching the pattern outside both maps fails.
- **Asks:** a secrets inventory (name, where it lives, who reads it, rotation path) and the at-rest story per store (Postgres, bucket, browser, logs, traces); the otel version minimum.
- **Not this class:** which fields a response shows by relation belongs to B3. User and email enumeration belongs to D2. Email content and escaping belong to D3. Presigned-URL authorization belongs to B1 and C6. Fetch sinks that leak a secret through a URL belong to C5. Rate-limit pseudonym key space belongs to D2.

### D2 Enumeration and side channels
- **Gain:** reconnaissance for A1 and E1.
- **Merges:** account enumeration, the Refusals table of PERMISSIONS.md as the policy, timing-safe comparison of tokens and hashes, invited addresses, `listUsers` search by address, a 429 as an oracle, error `type` differences, response sizes.
- **Advisories:** 1 (hono timing comparison).
- **Files:**
  - `cella/docs/PERMISSIONS.md` (the Refusals table).
  - `backend/src/modules/user/operations/get-users.ts`, `get-user.ts` (`getUsersOp`, `getUserOp`).
  - `backend/src/middlewares/rate-limiter/limiters.ts`.
  - `backend/src/utils/safe-equal.ts`: the code's own comparison helper (the hono `timingSafeEqual` is not imported).
  - Call sites: `isRecognizedBrowser` in `check-email` (`auth/general/general-handlers.ts`), `magicLinkLimiter.exempt`, `send-magic-link.ts`; `maySignUp` in `send-magic-link.ts` and `run-oauth-callback.ts`; `findUserByEmail` in anonymous paths (`send-magic-link.ts`, `modules/requests/operations/create-request.ts`, `run-oauth-callback.ts`, `create-sso-account.ts`).
  - Tests: `backend/tests/security/{account-enumeration,product-existence,member-visibility,user-organizations,pending-invitations}.test.ts`.
- **Holds:**
  - `account-enumeration`: an email in the passkey challenge body changing the answer; a passkey no account holds naming an email (same 404 for account and stranger); `recognized` true for an address the prober's browser never signed in to; a waitlist form answering account, stranger and repeat differently. The owner's browser still learns `recognized: true` (positive control).
  - `product-existence`: getAttachment and updateAttachment confirming an unreadable id (404 for missing and unreadable; 403 only for a readable row).
  - `member-visibility`: every route that names a person (users, search, profile, another user's organizations, member and invitation lists, invites) finding someone the viewer's roles do not read; an unseen member's invite plan differing from an outsider's.
  - `user-organizations`: organizations of another user across tenants and where the caller sees them, a malformed `memberUserId` reaching the database, role and hidden filters on another user's list.
  - `pending-invitations`: the pending list, resend, invite response and invite check telling an account from a new address.
  - `tenant-access`: missing, inactive and foreign tenants told apart; `checkSlug` 204/409; another tenant's channel slug checked and created.
  - `brute-force-limits`: emailing one address forever, the magic budget telling account from none, check-email lookups without end.
  - `resend-invitation`: resend by address against an unknown id answer alike. `cross-org`: `getUser`/`listUsers` outside the organizations the viewer reads people in.
  - `unsubscribe-tokens`: the token is verified before the user lookup (401 first, 404 only after a valid HMAC).
- **Asks:** every "does X exist" answer in the API as a table against the Refusals table; every comparison of a secret.
- **Not this class:** invitation token takeover and invoke-token under a cross-site GET belong to C7. Cookie MAC forgery, session revocation and the device cap belong to A2 and A1. `sso_email_unproven` and SSO address trust belong to A4. Brute-force budgets of TOTP and step-up codes belong to A3. Email content, who can email whom and Brevo params belong to D3. Secrets at rest and in logs belong to D1. Relay tokens belong to B5.

### D3 Email, push and notification channels
- **Gain:** abuse, phishing from the app's sender.
- **Merges:** header and subject injection, template params, who can make the app email whom (invitation floods), digest content across organizations, one-click unsubscribe without CSRF, push endpoint ownership and its URL, Matrix content, security emails on factor changes, email scanners opening links.
- **Advisories:** none.
- **Files:**
  - `backend/src/lib/mailer.ts`: the only Brevo caller (fixed `https://api.brevo.com/v3/smtp/email`).
  - `backend/emails/templates/*.tsx` (16 templates), `backend/emails/{frame,types,i18n,shared-texts}.ts`, `backend/emails/renderer/*`, `backend/emails/components/safe-html`. `welcome.tsx` has no sender.
  - `backend/src/utils/sanitize-email-subject.ts` (control characters to a space, 150 characters).
  - Notification emails: `backend/src/modules/notification/emails/{mention,comment,digest}-email.tsx`, `operations/{run-digest,build-digest,send-instant-emails,fan-out,unsubscribe}.ts`, `helpers/{category-token,render-digest-html}.ts`.
  - `backend/src/modules/push/{push-sender,push-queries,push-schema,push-routes,push-handlers}.ts`, `helpers/push-service-endpoint.ts`.
  - `mailer.sendEmails` callers: `send-invitation-emails.ts`, `send-magic-link.ts`, `send-step-up-code.ts`, `send-oauth-verification-email.ts`, `send-account-security-email.ts`, `confirm-invitation-address.ts`, `create-request.ts`, `remove-due-tenants.ts`, `send-newsletter.ts`, `run-digest.ts`, `send-instant-emails.ts`.
  - Invitation email senders (`send-invitation-emails.ts`): `sendChannelInviteEmails` from `email-invitations.ts`, `sendMemberAddedEmails` from `create-memberships.ts`, `sendSystemInviteEmails` from `resend-invitation.ts` and `invite-users.ts`. `sendAccountSecurityEmail` callers: `run-oauth-callback.ts`, `totp-budget.ts`, `totps-handlers.ts`, `passkeys-handlers.ts`, `connect-sso-identity.ts`, `send-sign-in-emails.ts`, `toggle-mfa.ts`. `sendSecurityInboxEmail` callers: `sys-admin-guard.ts`, `send-sign-in-emails.ts`, `create-tenant.ts`, `system-listeners.ts`.
  - CSRF skip: `crossSiteRequests` in `notification-module.ts`, read by `backend/src/middlewares/app.ts` and pinned in `backend/tests/security/csrf.test.ts`. Limiters: `backend/src/middlewares/rate-limiter/limiters.ts` (`spamLimiter`), `core.ts`.
- **Holds:**
  - Brevo tag injection: `neutralizeBrevoTags` breaks every opener except the mailer's nonce-keyed placeholders (`tests/emails/brevo-send`).
  - Subject header injection: newline and control characters removed, then tags neutralized (`email-escaping`: subject unescaped, rendered email escaped once).
  - Declared HTML params go out sanitized; digest section HTML escapes channel names (`brevo-send`, `email-escaping`). HTML in names: invite, mention and digest templates escape names (`email-escaping`, `email-templates`); names refuse `<>` and control characters (`common-schemas.ts`).
  - Sender and reply-to are fixed to `appConfig.senderEmail` and the inviter's own address. `X-Request-Id` is server-generated (`request-id`). The inviter's whereabouts never reach the invitee (`tests/emails/request-details`).
  - Unsubscribe: HMAC over `userId:category`, constant-time, verified before any read; GET only redirects; POST needs the token; a per-address failed-proof limiter (`unsubscribe-tokens`). One-click header per recipient, one recipient per request (`brevo-send`).
  - Digest: rows need a current membership of the row's organization, then per row `findReadableSubjectIds`. Instant email: the fan-out emails only the rows it just wrote, each for a member of the row's organization who may read the row (`notification-access`). The digest query is per `userId`: one digest spans every organization the user is still in, never others.
  - Push: endpoint allowlist at store and at send, payload is ids only, delete is scoped to the caller (`push-endpoints`, `push-sender.test.ts`).
  - Account-exists email: one per address per day. Waitlist and info request repeats dropped by a unique index. Sign-in notices: three per user per 24 hours, none for inbox sign-ins. Magic link per address cap 3 per 30 minutes (`brute-force-limits`).
- **Asks:** the Brevo params and headers as a table; a member emailing a non-member; push endpoint host validation.
- **Not this class:** invitation address handover into `emails` belongs to C7. Rate limiter mechanics and buckets in the database belong to C1 and C8. Token entropy, token storage and magic-link and step-up code guessing belong to A1 and A5. Logging of addresses, push endpoints and email addresses belongs to D1. Outbound request hosts (Brevo, Matrix, push) belong to C5. Who may create a tenant or organization (the sender of invitation floods) belongs to the E classes and B1.

## E. Abuse and failure

### E1 Rate limits and business-flow abuse
- **Gain:** abuse, cost, brute force.
- **Merges:** the writes without a limiter (`routesWithoutLimiter` in `route-guards.test.ts` names each with its bound; every read has the read pace), tiers and daily ceilings, keyed pseudonyms, the store failure mode (an attempt the store cannot count goes through: by design, to decide), tenant quotas, sign-up and invitation floods, SSE connects, upload tokens, MCP calls, the points budget per tenant against per actor, code space against budget for OTP and step-up codes.
- **Advisories:** none.
- **Files:**
  - `backend/tests/security/brute-force-limits.test.ts`, `backend/src/middlewares/rate-limiter/tests/` (7 files), `backend/tests/sign-in/session-cap.test.ts`.
  - The limiter family in `backend/src/middlewares/rate-limiter/`: `limiters.ts`, `core.ts` (`rateLimiter`, modes `limit`, `success`, `fail`, `failseries`), `helpers.ts` (stores, reserve, pseudonym, `chargeLimiter`), `tiers.ts` (`reserveTiers`, `settleTiers`, `slowTier`), `points-cache.ts` (in-process fast path for `pointsLimiter` and `readLimiter`, which `createXRoute` mounts on every GET route without a limiter); `backend/src/middlewares/rate-limiter/rate-limits-db.ts` (table `rate_limits`).
  - Declared in routes through `xRateLimiter` and exported to the OpenAPI document as `x-rate-limiter` (`backend/src/core/openapi-extensions.ts`); `route-guards.test.ts` reads `x-guard` and `x-enabled-by` from `app.getOpenAPI31Document`. `insertEntityLock` is listed as a rate limiter (`backend/src/middlewares/insert-entity-lock.ts`).
  - Limiters outside routes: `machineBurstLimiter` in `machine-guard.ts`; `totp-budget.ts` (account tier); `create-request.ts` (one account-exists email per address per day); `send-sign-in-emails.ts` (daily sign-in notice budget per user); `clientMetadataFetchLimiter` through `chargeLimiter`.
- **Holds:**
  - `brute-force-limits`: a magic-link email flood from new client addresses; the cap telling no account from none and letting the owner sign in; step-up guessing; check-email lookups; many accounts from one address, with a shared-address positive control; one account from many addresses; a parallel burst on TOTP; a lockout ended in the database but held in a process; navigation past the budget redirects.
  - `rate-limiter/tests/burst-budgets.test.ts`: a parallel burst cannot pass a failure, send or points budget. `budget-enforcement.test.ts`: tenant budget exact, clamped to the ceiling, 0 means ceiling, no second budget inside a window.
  - `tiers.test.ts`: failures counted in hourly and daily tiers, the 24 h tier holds, a failing store gives no 500 (attempt uncounted), error redirects counted.
  - `identifier-validation.test.ts`: no address in the clear in the key, IPv6 /64 and case share one bucket, an empty key refused. `points-cache.test.ts`: fast-path accounting. `limiter-scope.test.ts`: `chargeLimiter` outside a request refuses.
  - `tests/sign-in/session-cap`: the per-user session cap evicts the oldest sessions, counts MFA sessions.
  - `tests/tenants` (a retry of `createTenant` reuses the orphan tenant).
- **Asks:** route x limiter from the OpenAPI document, as route-guards.test does, with the reason each unlimited route is cheap; the store-down decision; budgets against code spaces.
- **Not this class:** entropy and guessability of tokens belong to A1 and A5. The TOTP window and daily restart belong to A3. The stream cap belongs to B4. MCP tool charges belong to B6. Body and batch caps belong to C1. Invitation address takeover belongs to C7. Upload content and size belong to C6.

### E2 Write integrity and the sync engine
- **Gain:** integrity, cross-tenant write.
- **Merges:** `stx` idempotency and a replay by another actor, forged ids or writer fields in mutation variables, `afterSeq` range reads and tombstones, the written-fields list the yjs module reads (`changedFields` on the mutation bus), outside writes, lenses accepting an old shape, `insertEntityLock`, overlapping edits, immutability triggers, counters, `write_conflict`, embeddings keeping only ids the writer reads, soft delete and restore across tenants.
- **Advisories:** none.
- **Files:**
  - `backend/tests/security/{attachment-idempotency,embedded-ids}.test.ts`; in `backend/tests/`: `attachment-overlapping-edits.test.ts`, `attachment-seq-reads.test.ts`, `recount-sequence.test.ts`, `catchup-baseline.test.ts`, `catchup-propagation.test.ts`.
  - Schema evolution tests: `shared/src/schema-evolution/tests/{engine,engine-empty,queued-variables}.test.ts` and `backend/src/core/schema-evolution/tests/body-lenses.test.ts`.
  - Immutability tests: `backend/tests/integration/rls-security.test.ts`.
  - `findReplayedRows` is used by `modules/attachment/operations/create-attachments.ts`; `insertEntityLock` by `organization-routes.ts`; `filterExistingProductIds` is defined in `modules/entities/embedding-queries.ts`; `stxWithIds` is used by the soft deletes. There is no restore route.
- **Holds:**
  - `attachment-idempotency`: user B sending A's mutationId with a new id gets only its own row, stored `createdBy` is B; B sending A's row id gets nothing (`refusedIds`); the same user with the same ids on another tenant's path gets nothing of the first tenant; a deleted row is not revived; partial and concurrent replays; quota with replays.
  - `attachment-overlapping-edits`: field timestamps of two edits while the row is held.
  - `attachment-seq-reads`: seq order, tombstones, a page size above 1000 read as 1000 and a negative one refused, `afterSeq` exclusive and `untilSeq` inclusive, `channelId` narrowing, a range read with a page token or skip refused, `afterId` reading the unstamped rows first and paging over them.
  - `recalculate-sequence` (counters), `embedded-ids` (a host keeps only ids its writer reads, an unreadable create home answers 404), `catchup-propagation` (no unreadable row named).
  - `rls-security`: every immutable column, memberships, append-only activities.
  - Lenses: `shared/src/schema-evolution/tests/engine.test.ts` (normalize), `body-lenses.test.ts` (alias accepted, missing HLC refused, an alias cannot replace canonical absence).
- **Asks:** an `stx` replayed as another actor; a create with a client-chosen id already used in another tenant; a lens that widens a shape; in delete, invite and settings handlers, the writes, emails and outbound calls that run before the permission decision.
- **Not this class:** replay of a paused mutation by another user on the same device belongs to C8. HLC length, shape, drift and body size caps belong to C1. Tombstone content in range reads belongs to B1. The materialize writer re-check belongs to B5. Request-body key dropping belongs to B3. Tenant quota ceilings and limiter tiers as abuse belong to E1.

### E3 Exceptional conditions, fail-open paths and alerting
- **Gain:** guard bypass under failure, denial of service.
- **Merges:** an exception that ends a service, fail-open when a dependency is down (the limiter store, a cache, Brevo, S3, Transloadit, the OAuth service, the relay, CDC lag), a database failure during a second-factor check (holds), `onError` output, health endpoint exposure, migrations swallowing errors, alerts on lockouts and admin sign-ins, OTel export failure.
- **Advisories:** 2 (yaml uncaught exception, node-server unparsable Host).
- **Files:**
  - `shared/src/service/service-lifecycle.ts` (`setupGracefulShutdown`), installed by `backend/src/main.api.ts` and by `runAsService` for a service in a process of its own (`backend/src/main.ts`, `cdc/src/main.ts`, `yjs/src/main.ts`); a service the API hosts under `singleVM` installs none.
  - Entries: `backend/src/main.ts` (modes, `exitOnStartFailure`), `backend/src/main.api.ts`, `cdc/src/main.ts`, `yjs/src/main.ts`, `backend/src/main.migrate.ts`.
  - `backend/src/lib/error.ts` (`toClientError`, `appErrorHandler`, pool timeout to 503).
  - Health: `backend/src/lib/{health,health-grades,health-probe,jobs-health}.ts`, `shared/src/service/health-app.ts`, `shared/src/health-status.ts`, `cdc/src/network/health.ts`, `yjs/src/server/ws-server.ts`, `backend/src/modules/oauth-server/server.ts`; tests `backend/tests/health.test.ts`, `backend/tests/health-grades.test.ts`, `backend/tests/integration/jobs-store.test.ts`.
  - Limiter store failure: `backend/src/middlewares/rate-limiter/{helpers,tiers,core}.ts`.
  - Email: `backend/src/lib/mailer.ts` (`sendBatch`, `postToBrevo`).
  - Storage: `backend/src/lib/object-storage.ts`, `modules/attachment/helpers/stored-file.ts`, `operations/{create-attachments,link-attachment-keys}.ts`, `signed-url.ts`, `backend/src/lib/transloadit.ts`, `modules/me/operations/get-upload-token.ts`.
  - OAuth: `backend/src/modules/oauth-server/{verify-access-token,keystore,grant-policy}.ts`, `backend/src/middlewares/guard/{token-grant-cache,service-guard}.ts`.
  - Sessions: `backend/src/modules/auth/core/sessions/operations/{resolve-session,create-session}.ts`, `send-sign-in-emails.ts`.
  - CDC: `cdc/src/pipeline/{replication,collect-message}.ts`, `cdc/src/lib/{flush-buffer,replication-state,failure,setup-check,cdc-metrics,transaction-buffer}.ts`, `cdc/src/network/health-reporter.ts`. Yjs: `yjs/src/server/{upgrade,rate-limiter}.ts`, `yjs/src/data/permissions.ts`.
  - `shared/src/telemetry/otel.ts`, `shared/src/telemetry/pino.ts`, `backend/src/lib/tracing.ts`.
  - Migrations: `backend/scripts/migrations/{10-cdc,10-rls,10-immutability,10-unlogged,10-jobs,99-verify}.migration.ts`, `backend/tests/integration/schema-verification.test.ts`.
  - Jobs: `backend/src/lib/{jobs,pg-boss,jobs-service}.ts`; cron jobs `notification-digest`, `tenants-removal`, `deleted-storage-cleanup`, `lti.rotate-connection-keys` (in `*-module.ts`), `retryLimit: 0`. Retention is the `10-retention.migration.ts` partition procedure; no `sweepRules` job exists in this checkout.
- **Holds:**
  - `step-up-db-failure`: an exhausted pool answers a step-up 503 `service_unavailable` and a deadlock 409 `write_conflict`, the session stays not stepped up, the same proof works after.
  - `server-error-messages`: a failed query in staging, tunnel and production answers `Internal server error` with no SQL (development shows it as control).
  - `tests/health`: a failed job-store read puts `jobs_unreadable` in the anonymous diagnostics, never the query text; shallow is 204, full carries the components; CDC's own grade passes through. `tests/health-grades`: only `api` and `database` reach `unhealthy`; a stale CDC report is never graded better than CDC graded it.
  - `tests/integration/jobs-store`: queues and crons converge as the runtime role, a job runs, `supervise` works, health reads the store.
  - `failed-query-redaction` (D1): logs and spans carry no request value from a failed query.
  - In code: a session read failure stays the request's failure, never "signed out" (`resolve-session.ts`); the cookie is kept on a failed read. Yjs authorization failure closes the socket 4503; its connection limiter refuses on any error. CDC: an unknown flush failure never acknowledges; the setup check keeps the stream stopped while replica identity or the publication is wrong. The Matrix helper never throws; a failed email send throws to its caller, and a request that stored its rows before the email logs it. `@hono/node-server` answers an unparsable Host with 400, not a throw.
- **Asks:** a dependency outage table (dependency -> request outcome -> closed or open -> test); process-level handlers; what pages an operator; per guard and verifier, the outcome when its input (a cookie, an address, a context field, an expiry) is absent or unparsable, or its lookup throws.
- **Not this class:** limiter budget values and the TOTP guessing ceiling belong to A3. Sign-out ordering belongs to A2. Invitation takeover and TRACE belong to C7. Cache staleness windows belong to C8. SQL and secrets in logs belong to D1. Outbound fetch limits and the geoip download belong to C5. Relay tokens and backpressure belong to B5, B4 and C1. Federation address proof belongs to A4. Deploy health checks, switches and runbooks belong to the infra review.

## F. Platform

### F1 Supply chain and build integrity
- **Gain:** secret exposure, code execution.
- **Merges:** `minimumReleaseAge: 1440`, `blockExoticSubdeps`, `allowBuilds`, the lockfile, `pnpm cella audit`, overrides hygiene, third-party scripts in the browser (Gleap, Sentry's browser SDK), locale and font loading, subresource integrity, base images by digest (infra G12), CI tokens, lefthook.
- **Advisories:** 10 (the 2026 `@tanstack/*` malware release, playwright downloads without certificate verification, otel module generation).
- **Files:**
  - `pnpm-workspace.yaml`: `allowBuilds`, `blockExoticSubdeps`, `minimumReleaseAge` (with an exclude for `@cellajs/cli`), `overrides`, `updateConfig.ignoreDependencies`. No `trustPolicy`, `onlyBuiltDependencies` or `.npmrc`.
  - `package.json` (`packageManager`).
  - `.github/workflows/ci.yml`, `.github/workflows/release.yml` (no `.github/actions`); `lefthook.yaml`.
  - `shared/src/frontend-csp.ts`, set by `cella-cli:src/infra/caddy/Caddyfile` from `{$FRONTEND_CSP}`.
  - Dockerfiles: `Dockerfile`, `cella-cli:src/infra/agent/Dockerfile`, `cella-cli:src/infra/caddy/Dockerfile`, `backend/db/Dockerfile`.
  - `pnpm cella audit` lives in `@cellajs/cli` (not in this repo; `.github/SECURITY.md` names it); the repo config is the `updateConfig` block in `pnpm-workspace.yaml`.
  - CI has no merge queue (`ci.yml` says so).
- **Holds:**
  - Fresh release blocked: `minimumReleaseAge: 1440` refuses a version published under a day ago.
  - Exotic transitive sources (git, tarball URLs): `blockExoticSubdeps`.
  - Install scripts: only esbuild and lefthook may build; images install with `--ignore-scripts` and `--frozen-lockfile`.
  - CI: `permissions: {}` at the top; jobs `contents: read`; every third-party `uses:` is a 40-character SHA with a tag comment; the trigger is `pull_request` only (no `pull_request_target`); heavy jobs run only for same-repo branches; the privileged-changes step of `lint` and `release-applied` hold no secret.
  - Browser: `script-src 'self'`, with `*.gleap.io` under `has.chatSupport`, no `unsafe-inline` for scripts, `object-src 'none'`, `font-src 'self' data:`. Fonts are self-hosted (`frontend/index.html`). Gleap and Sentry's browser SDK are npm packages bundled by Vite (`frontend/src/modules/common/gleap-support.ts`, `frontend/src/lib/monitoring.ts`). They carry lockfile integrity, not a script tag.
  - The infra review (`INFRA_ADVERSARIAL_REVIEW.md`: the F2 line on a compromised build dependency, which reaches a builder that holds no key; G1; G12), cited and not redone.
  - The workspace settings, the audit and cella#1549.
- **Asks:** an inventory of code that runs from the network at install, build, CI and in the browser, and what a compromised package in each tier reaches (the infra review's F2 line).
- **Not this class:** dev server exposure, Storybook and `.env` on disk belong to F2. The builder's links and deploy key handling belong to the infra review (F3). CSP `connect-src` breadth for exfiltration after XSS belongs to C4; here only the third-party script cover is counted.

### F2 Dev-time exposure
- **Gain:** a developer laptop, which the infra review rates as the observer and operator keys (F6, F7).
- **Merges:** the dev server's file access rules, the HMR socket's origin, Storybook code injection from the local network and from a website, `@vitejs/plugin-basic-ssl`, `helpers.fake`, drizzle studio, `.env` on disk, seeded accounts, `--network host`, DNS rebinding against localhost.
- **Advisories:** 149 (vite 118, storybook 21, vitest 8, faker 1, openapi-ts 1).
- **Files:**
  - `frontend/vite.config.ts`: `server.host`, `strictPort`, proxy to `localhost` ports, tunnel-only `allowedHosts` and `hmr`, `basicSsl()` when `frontendUrl` is https and not tunneled; no `server.fs`, no `server.cors`.
  - `frontend/.storybook/main.ts` (`viteFinal` adds a proxy `/api/dev/emails` to the API), `frontend/.storybook/start-storybook.ts` (`storybook dev -p <frontend port + 3006> --quiet --no-open`, no `--host`).
  - `frontend/vitest.config.ts` (storybook project in headless Chromium via the playwright provider).
  - `backend/scripts/drizzle-studio/start.ts` (`pnpm dev` and `pnpm studio`; port is the frontend port + 4006; runs `drizzle-kit studio --port` with no `--host`; the studio page is a website talking to the local port). Studio answers every origin with `DATABASE_ADMIN_URL`: an accepted exposure, kept in `pnpm dev` by the developer's choice.
  - `shared/README.md` (dev ports).
  - `backend/compose.yaml` (services `db`, `db_test`, `db_testbed`; no `network_mode: host`); `.env.example` (postgres superuser, `runtime_role`, `admin_role`).
  - Listeners: API `servePublic` and internal `serveInternal` in `backend/src/lib/listeners.ts` (default `0.0.0.0`), called from `backend/src/main.api.ts`; relay `yjs/src/server/ws-server.ts`; cdc health `cdc/src/index.ts`; mcp `backend/src/modules/mcp/mcp-service.ts`; jobs health `backend/src/lib/jobs-service.ts`.
  - Seeds: `backend/scripts/seeds/00-init.seed.ts` (admin user is magic link by email, no password); `backend/scripts/mint-session.ts` (mints a signed cookie, refuses outside development and test); `backend/src/routes.ts` mounts `/dev/emails` whenever mode is not production.
  - `pnpm testbed` in `@cellajs/cli` (ports shifted by 70, its own database `DATABASE_TESTBED_PORT`), `backend/bench/config.ts` (default admin URL).
- **Holds:**
  - Vite's default `allowedHosts` refuses a non-IP, non-localhost `Host`: DNS rebinding of an attacker name to the dev server answers 403.
  - Vite `server.fs.strict: true` and the `.env*`, `*.pem`, `*.key` deny list are the unmodified defaults; `vite.config.ts` does not set `fs`.
  - Vite's HMR upgrade requires a `webSocketToken`, which refuses cross-site socket reads.
  - Storybook binds `127.0.0.1` without `--host` and refuses unknown Host headers.
  - Vitest runs in CI and dev without `--ui` or `api`.
  - The internal listener refuses public peers before any route reads its secret.
  - The mint-session script refuses outside development and test. The seeded admin has no password.
  - The `factors` seed writes factors only in development and test, and `DEV_ADMIN_PASSKEYS` holds public keys alone. A passkey answers only for the host it was registered on, never a deployed domain.
- **Asks:** what `pnpm dev`, `pnpm story` and `pnpm studio` bind to (loopback or every interface) and what a malicious page in the developer's browser reaches; one rule; the version minimums. These are the bulk of live advisories over time, so the rule matters more than any single bump.
- **Not this class:** the supply chain of installing these packages, the lockfile, `minimumReleaseAge` and third-party scripts belong to F1. The `/dev/emails` preview route, request handling on the API listener and internal-route secrets belong to the A and C classes (A6 for the address check, B5 for the relay). Vite and Storybook build output shipped to production belongs to F1 and D1.

### F3 Deployment and infrastructure
- **Gain:** none stated; the infra review owns it.
- **Merges:** done by the infra review: `INFRA_ADVERSARIAL_REVIEW.md` (G1 to G13, M1 to M8), cella#1549 and #1550; open items in `INFRA_CONFLICTS.md`.
- **Advisories:** none.
- **Files:** none of its own. Where it meets app code: A6 (the address), C5 (the metadata address, M3), C7 (load balancer prefixes), C6 (bucket policies), F1 (image digests).
- **Holds:** the infra review's own tests and runbooks.
- **Asks:** nothing in this catalog; open items live in the infra review.
- **Not this class:** every app-code question belongs to the class named under Files.

## G. Below the app

### G1 Database roles, grants and owner paths
- **Gain:** code execution as the table owner, so cross-tenant read and write.
- **Merges:** which login each service runs as (`runtime_role`, the relay's `yjs_role`, the owner `admin_role`), role attributes and memberships, privileges nobody listed (TRUNCATE, REFERENCES, TRIGGER, TEMP, CREATE, sequences, the job store, PUBLIC), grants made outside the migrations (a provider's `all`, a restore, default privileges), owner connections reachable from request code, owner sessions and definer functions without a pinned `search_path`, jobs, CDC and verifiers acting on rows the runtime role can write, the publication's columns and row filters, who writes the audit trail, secret columns every service of one login reads, the network path and TLS, the server minor.
- **Advisories:** none.
- **Sheets:** Database_Security.
- **Files:**
  - `backend/scripts/db/create-db-roles.ts`: `runtime_role`, the relay's `yjs_role` and `admin_role` (REPLICATION where the provider allows it, no BYPASSRLS: it bypasses RLS as the owner) in development; in production they are the provider's users, made by the deploy engine at the levels of `databaseRoleLevels` in cella-cli, and a release creates and alters none.
  - `backend/scripts/migrations/10-rls.migration.ts`: `classifyRlsTables` (the runtime and relay grant maps, the definer-fed tables), `runtimeFunctions`, `runtimeGrantsSql` (revokes CREATE on the database and every schema and every table privilege from the runtime role and the relay, then grants the maps; a privilege the provider granted stays and fails the verify); the app's half is `appRuntimeGrants` in `backend/src/db/product-tables.app.ts`.
  - `backend/scripts/migrations/99-verify.migration.ts`: `loginRefusals` (attributes, memberships, owned objects, CREATE, TRUNCATE, TRIGGER, REFERENCES, definer EXECUTE), `grantCheck` in both directions, the pinned `search_path` of owner sessions. `backend/scripts/db/migrate-database.ts` runs the grants and this verify again at every release, after the server version check, and of the migration folders only the newest runs its closing block.
  - Job store: `backend/scripts/migrations/10-jobs.migration.ts` (the runtime role's privileges there), `backend/scripts/db/install-jobs-schema.ts` (refuses a `bam` command or a queue `table_name` the runtime could have written).
  - Connections: `backend/src/db/db.ts` (`baseDb`; `getAdminDb` throws inside a request, and the owner override of `biome.jsonc` lists the files that may import it), `cdc/src/lib/db.ts` (CDC as `admin_role`, for REPLICATION), `yjs/src/data/db.ts` (the relay as `yjs_role`, through `DATABASE_YJS_URL`, with `search_path` pinned on each connection).
  - `backend/src/db/immutability-triggers.ts`: owner-only write and truncate triggers on `system_roles`, `activities`, `sync_state`, `sync_incidents` and `sync_bulk_markers`.
  - `backend/src/db/server-version.ts` (`minimumServerVersionNum`), checked by `migrate-database.ts` and `backend/tests/global-setup.ts`; `backend/db/Dockerfile` pins the image.
- **Holds:**
  - The verify block, at migrate and at every release: a login with an attribute, a membership, an owned object, CREATE, TRUNCATE, TRIGGER, REFERENCES or a definer beyond its list, or a grant beyond or below its map, fails the release by name.
  - `tests/integration/schema-verification` (verify block refusals): a runtime grant beyond its map, a definer trigger made invoker.
  - `tests/integration/admin-only-write-guard`: neither the runtime role nor any login but the owner writes or truncates `system_roles` or the history tables, whatever its grants; the owner writes without being a superuser.
  - `jobsGrantsSql`, at migrate and at every job store install: a runtime role that may write `bam`, update a queue's `table_name` or execute a function beyond `job_now` and `create_queue` fails it.
  - `backend/src/db/db.test.ts`: the owner pool throws inside a request, the seed connection too. `tests/integration/rls-security` (tenant removal): `remove_due_tenant` removes no tenant that is not due.
  - A server below 17.12 is refused at migrate and at test setup.
- **Asks:**
  - Per environment, the catalog against the intended set: each login's attributes, memberships (with SET and INHERIT), owned objects and privileges, PUBLIC's and the default privileges; what resets a grant a provider or a restore adds between releases.
  - Per service, its login and the connection strings it holds; which handlers reach the owner pool; whether CDC needs the owner, or a login with REPLICATION and narrow grants would do.
  - Per table the runtime role may write, whether a job, CDC, a verifier or the relay trusts its rows (signing keys, queues, the job store); who can write what CDC or the API reads as truth (`pg_logical_emit_message`, a notice, the socket); whether a job handler reads its tenant again or believes its payload; owner statements in retention and sweeps that take names from data; who can change or delete activities and security events.
  - The publication's tables, column lists, row filters and replica identity; which secret columns a column grant or a separate login could keep from most services.
  - The network path and TLS per environment; which statements on RLS tables use `ON CONFLICT`, what pins the server minor in dev, test, CI and production, and what reports a lagging one.
- **Not this class:** policies, tenant context and functions that read past a policy belong to G2. Which rows a request reads under its login belongs to B1. SQL text assembly belongs to C3. Secrets at rest and in logs belong to D1. The provider's users, network rules and the deploy's privileges belong to the infra review (F3).

### G2 Row security and tenant context
- **Gain:** cross-tenant read and write.
- **Merges:** a table with a tenant's rows outside the policy (on neither list, or without a `tenant_id`), RLS enabled and not forced with code running as the owner, a policy on a missing, empty or unknown tenant, a write that leaves a row in another tenant, the source of every tenant id a helper opens, a setting or a transaction left on a pooled connection, work outside the helper that reads nothing and acts on it, read-write where read-only was meant, `include_deleted` left on, raw or bulk statements without a tenant filter, a transaction pooler, views, definer functions, triggers and unique or foreign keys that read past the policy, shared namespaces (advisory locks, NOTIFY channels, sequences, counters), the relay's own tenant transactions, the tables outside RLS that decide access.
- **Advisories:** none.
- **Sheets:** Multi_Tenant_Security.
- **Files:**
  - `backend/src/db/rls-helpers.ts`: `tenantPolicy`, the one policy of an RLS table, false on a missing or empty `app.tenant_id`, tombstones only with `app.include_deleted`.
  - `backend/src/db/tenant-transaction-opening.ts`: the opening text (BEGIN, transaction-local `set_config`, the write context) and the id alphabet; the API and the relay (`yjs/src/data/db.ts`) open with it.
  - `backend/src/db/tenant-transaction.ts`: `tenantWrite`, `tenantRead` (its `organizationId` option selects among the actor's tenants through `admittedTenantOf`), `tenantReadById`, `tenantWriteById`, `publicTenantRead`. `backend/src/db/create-connection.ts` (`transactionOpenedWith` destroys a failed connection), `backend/src/db/write-transaction.ts`, `backend/src/db/utils/request-organization.ts`.
  - Classification: `classifyRlsTables` in `backend/scripts/migrations/10-rls.migration.ts` (RLS tables, tenant tables outside RLS and tables without a `tenant_id`, each with its reason) and the app's lists in `backend/src/db/product-tables.app.ts` (`appRlsTables`, `appTenantTablesOutsideRls`, `appTablesWithoutTenant`), asserted by `99-verify.migration.ts`.
  - Functions and triggers: the definer lists in `99-verify.migration.ts`; `backend/scripts/migrations/{10-counter-functions,10-fold-search,10-tenant-removal,10-deletion-queue,20-share-lookup,20-product-numbering}.migration.ts`; `backend/src/db/immutability-triggers.ts`, `backend/src/db/membership-rules.ts`.
  - Keys: `backend/src/db/utils/{constraints,organization-foreign-key,channel-relation-columns}.ts` (composite tenant keys, slugs keyed per tenant). `cella/docs/MULTI_TENANCY.md`.
- **Holds:**
  - `tests/integration/rls-security`: the tenant context lasts one transaction; a read transaction refuses a write; an id outside the alphabet never reaches the opening text; a nested failure keeps the tenant context; a failed transaction's connection goes back to the pool. Another tenant's attachments, and any without a context, read nothing; no insert for another tenant or none, and no UPDATE or DELETE reaching one; composite keys refuse a channel of another tenant.
  - `tests/integration/schema-verification`: channel tables without RLS; composite keys on product tables and every channel reference; verify refusals for a table with an `organization_id` and no `tenant_id`, a table keyed to a tenant table without one, a second organization per tenant, a slug key across tenants.
  - The verify block: each RLS table holds exactly one permissive policy for every command with the tenant match; every table with a `tenant_id` is under it or exempt by name; every definer function runs as `admin_role` with a pinned `search_path`.
  - `tenant-selector`: a client's organization id outside the actor's tenants answers 404 before any read or write. `cross-tenant`: reads, writes and signing across tenants through a session.
  - `pnpm test:core:runtime` runs the core suite as `runtime_role`; the default run bypasses RLS.
- **Asks:**
  - Per tenant helper call site, the source of the tenant id (a guard, a membership row, a row read first, a signed token, the client); per exit of the transaction helper, what stays on the connection; the deployment's pooling mode.
  - The policy on NULL, on '' and on an unknown tenant, and an INSERT or UPDATE of `tenant_id` under it; what stops an injected `set_config`, and whether that residue is written down.
  - `baseDb` queries on RLS tables that read nothing and act on it; the `includeDeleted` paths; raw `sql` fragments and bulk statements on tenant tables without a tenant filter of their own.
  - Views without `security_invoker`, definer functions, triggers that trust `current_user`, a setting or a column the writer sets; unique and foreign keys that span tenants and answer as an oracle; advisory locks, NOTIFY channels, sequences and counters one tenant can observe or block.
  - What backs up the application on the tables outside RLS that decide access or identify people (memberships, sessions, tenants, channels); which tests run as the runtime role.
- **Not this class:** logins, grants and owner connections belong to G1. Which rows inside one tenant a caller reads belongs to B1. `sql.raw` text belongs to C3. The relay's token and document scope belong to B5.

## H. The app built on it

### H1 What an app forgets
- **Gain:** cross-tenant read in an app, through a step its developer or agent left out.
- **Merges:** each registration point of a new entity, table, route, column, signal, job or flag against what refuses its omission (load, typecheck, migrate, a test in the app's CI, the style check, nothing), the state of each before it is registered, helper options whose default is the wide value, a config typo, an empty cell or an absent env value that widens, a matrix that gives the anonymous actor or the least role something internal, a reference module copied with a property safe only for it, security tests that name the template's entities, nets that run only in the template's CI, only nightly or only as the owner.
- **Advisories:** none.
- **Sheets:** Authorization_Regression_Testing, Secure_Product_Design.
- **Files:**
  - `cella/skills/add-entity/SKILL.md`: the registration points, in order.
  - Config: `shared/config/hierarchy-config.ts`, `shared/config/permissions-config.ts` (a type without a `case` is denied to every role), `shared/config/permissions.gen.md` (the policy table, which CI compares with the config), `shared/src/permissions/policy-matrix.ts` (refusals when the matrix builds).
  - App files: `backend/src/db/{product-tables,channel-tables,secret-columns,storage-columns}.app.ts`, `backend/src/modules.app.ts`, `backend/src/mocks/product-mocks.app.ts`.
  - Load: `backend/src/core/x-routes.ts` refuses a chain whose first guard proves nobody or declares no schemes, a guard, cache or limiter that reads context no guard before it provides, a route a key or token reaches without a scope, `xCache` beside the route's own middleware or preconditions; `backend/src/core/openapi-extensions.ts`, `backend/src/lib/module.ts`.
  - Migrate: `backend/scripts/migrations/99-verify.migration.ts`, run on every PR by `pnpm boot:check` (`shared/scripts/check-service-boot.ts`).
  - CI: `test:registry` in the root `package.json`, which `.github/workflows/ci.yml` runs on every PR that changes a service; the other suites run on the release and upgrade PRs and nightly.
  - `cella/check-access-paths.ts` with `cella/access-paths.txt` and the app's `cella/access-paths.app.txt`.
- **Holds:**
  - The registry suites: `route-guards`, `anonymous-guard`, `request-bodies`, `deleted-rows-range-read`, `permission-engine-boundary`, `read-sweep`, `tests/server-only-columns`, `src/mocks/product-mock-registry`, `cdc/src/tests/secret-columns`, `tests/integration/schema-verification` and `tests/integration/rls-security` iterate the app's own routes, types, tables and policy.
  - Typecheck: `satisfies Record<…EntityType, …>` makes a missing table getter or insert mock a compile error.
  - Migrate: a tenant table without the policy, or a table that names an organization without a `tenant_id`, fails the release.
  - CI fails a stale `permissions.gen.md`. A PR that changes an access path, or deletes a test under `backend/tests/security/` or `backend/tests/integration/`, waits for the `access-change` label a person sets.
- **Asks:**
  - The omission matrix: one row per thing an app can forget or get wrong when it adds a product, a channel, a table with a `tenant_id` that is no entity, a route, a list filter or sort, an aggregate, a secret column, a signal, a job, a type with share links and a bound type; columns load, typecheck, migrate, a test in the app's CI (named), the style check, nothing. For "nothing", whether the omission fails closed (no data) or open (data to the wrong reader), and the smallest mechanism that would close it.
  - Each helper option's default; what boot validation refuses in config and env; what the matrix builder refuses or reports for the anonymous actor and the least role; what in the reference module stops being true one level down (homed at the organization, no `own` read, no drafts, no nested channel).
  - Which security tests iterate the route registry or `appConfig` and which name the template's entities; what an app's `pnpm check` and PR checks run, and as which role.
- **Not this class:** whether a registered path decides right belongs to B1, B2 and B3. Docs and names that promise more than the code belong to H2. The database end state belongs to G1 and G2.

### H2 What misleads
- **Gain:** a gap an app writes by following the docs, a name or the shortest edit.
- **Merges:** a normative sentence in the docs, AGENTS.md or a skill that promises more than the code holds, two docs that disagree or a term with two senses, a name whose plain reading is safer than the code, two helpers for one job with one unsafe in some context, an escape hatch exported as widely as the safe path, a rule an app keeps by hand, an app-owned file that can switch off a template control, no written window for a revocation, a rule an agent meets in letter and breaks in effect, the shortest edit that makes a failing check pass being the unsafe one, changes to the files that decide access with no second look.
- **Advisories:** none.
- **Sheets:** Secure_Coding_with_AI.
- **Files:**
  - `cella/AGENTS.md`; `cella/docs/PERMISSIONS.md`, `MULTI_TENANCY.md`, `SYNC_ENGINE.md` and `TESTING.md` first, then the rest of `cella/docs/`; `cella/skills/*/SKILL.md`, add-entity first; the JSDoc of the helpers they name.
  - Pairs a newcomer chooses between: `ctx.var.db` and `baseDb` against `getAdminDb` (`backend/src/db/db.ts`); `tenantRead`, `tenantReadById` and `publicTenantRead` (`backend/src/db/tenant-transaction.ts`); `servedColumns` and `servedRow` against a bare select (`backend/src/db/utils/served-columns.ts`); the list reads of `backend/src/permissions/readable-rows.ts` (`listedProductsWhere`, `readableChannelsWhere`) against the grants as SQL (`read-grants.ts`).
  - What refuses an import: the restricted imports and the owner override in `biome.jsonc`.
  - App files that reach a control: every `*.app.ts` the template reads, `appGateExceptions` in `backend/src/core/gate-exceptions.app.ts`, a module's `crossSiteRequests` (`backend/src/lib/module.ts`).
  - `cella/access-paths.txt` with `cella/check-access-paths.ts`: the files a person reads again before a merge. Biome and `pnpm cella style` (in `@cellajs/cli`): what a textual rule catches.
- **Holds:**
  - `backend/src/db/db.test.ts`: the owner pool throws inside a request, whatever imported it; Biome refuses its import outside the owner override.
  - `permission-engine-boundary`: no file but `check-access.ts` imports `getAllDecisions`.
  - `csrf`: every `crossSiteRequests` declaration of a template module is in the test's examined list with what proves it.
  - `cdc/src/tests/secret-columns.test.ts`: a column that matches the secret pattern in neither map fails.
  - `check-access-paths.ts` in CI: a PR that changes a listed path waits for a person's `access-change` label.
- **Asks:**
  - Per normative access sentence in AGENTS.md, the docs and the skills: the line, test or check that holds it, or the sentence alone. Per rule told in two places, whether they agree; each term with two senses.
  - Identifiers whose plain reading promises more than they do; pairs of helpers for one job and the context where one is unsafe; escape hatches and who may import them.
  - The rules an app keeps by hand, each with what would enforce it; the controls an app can switch off by editing a file it owns; per proof, the written window for a revocation and whether the code meets it.
  - AGENTS.md rules whose check is textual; per failing check an agent meets while adding an entity, the shortest edit that passes it and whether it is the unsafe one; which paths get a second look by rule.
- **Not this class:** whether an omission is refused belongs to H1. A gap the code has whatever the docs say belongs to the class of its vector.

## Classifier rules

A new advisory enters the class of its first matching rule, read in this order; one no rule places is read by a person.

1. **Malicious code**: CWE-506, and playwright with CWE-347, go to F1.
2. **A tooling package** goes to F2: vite, storybook and `@storybook/*`, vitest and `@vitest/*`, playwright, `@vitejs/*`, `@faker-js/*`, `@hey-api/*`, `@tanstack/router-generator` and `-plugin`, `@rolldown/*`, `@biomejs/*`, knip, tsx, typescript, `@mdx-js/rollup`, rollup-plugin-visualizer.
3. **A library feature this repo does not mount** (hono's serveStatic, toSSG, JSX and SSR, the Lambda, Cloudflare, Deno and Bun adapters, proxy helper, language middleware, CORS middleware, API gateway, TrieRouter, ErrorBoundary, `cx()`, named path parameters) is n/a, except as a pattern lesson: JWT and JWK middleware A5, cache middleware C8, conninfo and IP spoofing A6, CORS middleware C7.
4. **By summary**: a hono cookie advisory A2; SSE B4; an `app.mount` prefix advisory C7.
5. **By package**: dompurify, sanitize-html, maplibre-gl, react-pdf, react, react-dom and i18next C4; pg and drizzle-orm C3; ws C1 on a resource CWE (400, 770, 476, 1050, 345) and otherwise B5; jose C1 on CWE-400 or 834 and otherwise A5; nanoid A1; zod C1; dexie and immer C2; yaml E3 on CWE-248 and otherwise C1; i18next-http-backend C5 on CWE-918 and otherwise C4; `@simplewebauthn/*` A3; `@opentelemetry/*` D1 on CWE-532, C1 on CWE-770, otherwise F1; `@hono/node-server` E3 on CWE-755, C1 on CWE-401 or 770, otherwise C7.
6. **By CWE**, first match over the advisory's CWE list:

| Class | CWEs |
| --- | --- |
| C4 | 79, 80, 116, 94, 95, 96, 74 |
| C3 | 89 |
| C6 | 22, 23, 35, 73 |
| C1 | 400, 770, 1333, 407, 834, 835, 674, 1050, 401 |
| C2 | 1321, 915, 471, 1285 |
| C5 | 918 |
| A6 | 185, 1289, 180, 290, 350 |
| A5 | 347, 1284 |
| C7 | 352, 444, 174, 50, 706, 348, 942, 113 |
| A2 | 613, 294, 640, 384, 1004, 614 |
| A3 | 295, 296, 287, 308 |
| A4 | 601 |
| B1 | 284, 862, 863, 639 |
| B2 | 269, 285 |
| D1 | 200, 201, 538, 541, 532, 522, 908 |
| D2 | 203, 208, 696 |
| C8 | 524, 488, 362 |
| B5 | 1385, 346 |
| B6 | 441 |
| E3 | 248, 755, 476 |
| F1 | 506 |
