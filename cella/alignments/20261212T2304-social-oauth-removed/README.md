---
breaking: true
clientCacheBump: true
caughtBy: compiler
generate: true
grep: enabledOAuthProviders, 'oauth', oauth-verification, oauth-connect, oauth-state, oauth_failed, oauth_conflict, oauth_email_exists, unsupported_oauth, oauthIdentities, startOAuthConnect, startGithubOAuth, startGoogleOAuth, startMicrosoftOAuth, githubCallback, GITHUB_CLIENT, GOOGLE_CLIENT, MICROSOFT_CLIENT, MICROSOFT_TENANT_ID, github-user-id
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, f0a55a5e) -->

# Sign-in through GitHub, Google and Microsoft is removed

The `oauth` sign-in method, `enabledOAuthProviders` and the provider routes are gone. Institutional sign-in (`sso`)
and the OAuth server stay. An app takes `'oauth'`, `enabledOAuthProviders` and the `oauth-verification` token kind
out of its config, renames the `oauth-connect` token kind to `sso-connect`, runs `pnpm generate` with the statements
of `data.sql`, and removes the provider client ids and secrets.

## What & why

`flows/oauth`, the address verification link and its email are deleted: three providers cost a second sign-up path
with an address proof of its own. `startOAuthConnect` is `startSsoConnect` (`POST /auth/sso/connect`), cookie
`oauth-state` is `sso-state`, codes `oauth_failed` and `oauth_conflict` are `sso_failed` and `sso_conflict`. `MeAuth`
has no `oauthIdentities`, and an institution's `identity` is the list `identities`. `tokens.identity_id` and
`tokens.pending_sign_up` go, and `identities.kind` has no default.

## Blast radius

Every app: config, one migration and a `clientCacheVersion` bump. Provider identities and their sessions are
deleted. A person who signed in through a provider alone signs in by magic link to the proven address, so `magic`
must be on.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. In `shared/config/config.default.ts` delete `enabledOAuthProviders`, delete `'oauth-verification'` from `tokenKinds` and rename `'oauth-connect'` there to `'sso-connect'`.
2. Not caught by the compiler where the list is cast with `as readonly BaseAuthMethods[]`. Delete `'oauth'` from `enabledAuthMethods`, in the default and in every mode's override.
3. Run the query in the header of `data.sql` against each environment. A tenant it lists allowed providers alone and would allow every method with an empty policy: the migration stops until each has another method.
4. Run `pnpm generate`, with no hints. It writes a migration that drops `tokens_identity_id_identities_id_fkey`, `tokens.identity_id`, `tokens.pending_sign_up` and the default of `identities.kind`, and a side-effects migration whose token trigger no longer names `identity_id`.
5. Put the statements of `data.sql` at the top of the first of those two migrations.
6. Caught by the compiler. Rename `startOAuthConnect` to `startSsoConnect`, give each `insertIdentity`, `findIdentityBySubject` and `lockIdentityKey` call a `kind`, read `institutions[].identities` where the app read `identity`, and drop reads of `MeAuth.oauthIdentities`, `EnabledOAuthProvider` and a `provider` in `xEnabledBy`.
7. Not caught by the compiler: `oauth_failed`, `oauth_conflict`, `oauth-state` and `oauth-connect` as strings in tests and in frontend comparisons, and the app's translations of the removed locale keys. A test that relied on `linkIdentity`'s default gets a `surfconext` identity with subject `institution-user-id`.
8. Delete the `GITHUB_CLIENT_*`, `GOOGLE_CLIENT_*` and `MICROSOFT_*` entries from `cella/infra/description.yml` and `.env`, and their stored values from each environment.
9. Delete the app's OAuth app registrations at GitHub, Google and Microsoft.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm --filter backend migrate
! git grep -n -E "enabledOAuthProviders|oauth-verification|oauth-connect|oauthIdentities|startOAuthConnect" -- backend/src frontend/src shared/config
pnpm check
```

Then `SELECT count(*) FROM identities WHERE kind = 'oauth'` and
`SELECT count(*) FROM sessions WHERE auth_method IN ('github', 'google', 'microsoft')` both answer 0.
