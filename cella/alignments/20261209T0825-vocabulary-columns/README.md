---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: enabledAuthStrategies, auth_strategy, auth_strategies, authStrategy, authStrategies, isStrategyEnabled, forbidden_strategy, confirm-mfa, 'service', category: 'auth', category: 'access', category: 'admin', bundle_state, scopeType, verified_at, verifiedAt, last_verified_via, lastVerifiedVia, mailed_at, mailedAt
generate: true
---

# Columns and stored values take the docs' words

Columns and the values they store take the docs' words: `auth_strategy` is `auth_method` (`appConfig.enabledAuthMethods`, `AuthMethod`, `isAuthMethodEnabled`, a config switch's `authMethod`), `activities.category` is `kind`, the token kind `confirm-mfa` is `mfa-challenge`, an actor kind `service` is `service_account`, `verified_at` is `proven_at` (`markEmailProven`) and `mailed_at` is `emailed_at`. A bundle's `scope` is `channel`, a volume's `state` is `status` and its `draft` status is `pending`. Run `pnpm generate` with this folder's `hints.json` and append `data.sql`.

## What & why

A column said `strategy`, `category`, `scope`, `state`, `verified` or `mailed` where the docs say sign-in method, kind, channel, status, proven and emailed, and AGENTS.md reserves `scope` for access scopes and `service` for deployed processes. On the wire: `Session.authMethod`, `Tenant.authMethods`, `ActorRef.kind` `service_account`, `Bundle.channel`, `Invitation.emailedAt`, the error types `forbidden_auth_method`, `mfa-challenge_expired`, `mfa-challenge_not_found` and `bundle_status` (meta `reason`), and the access token claims `auth_method` and `actor_kind`.

## Blast radius

Every app: renamed columns with a data move, renamed exports, files and config keys, and wire fields and error types. `clientCacheVersion` goes up; no lens. Live MFA challenges end. Access tokens one release older still verify.

## Run

No script: manual.

## Manual steps

1. A `tokenKinds` override in the app's config files names `mfa-challenge` for `confirm-mfa`.
2. A module's `securityEvents` declaration says `kind:` for `category:`.
3. Code that compares an actor's or an `ActorRef`'s kind with `'service'` takes `'service_account'`; an OAuth client kind `'service'` stays.
4. Code, tests and locale overrides that name `confirm-mfa`, `confirm-mfa_expired` or `confirm-mfa_not_found` take `mfa-challenge`.
5. The codemod of `20261209T0735-docs-vocabulary` renames the exports, files and the config key `enabledAuthStrategies`. Where app code reads the template's columns, rename `verifiedAt`, `lastVerifiedAt` and `lastVerifiedVia` to `provenAt`, `lastProvenAt` and `lastProvenVia`, and `mailedAt` to `emailedAt`: the codemod leaves them, since an app table may hold its own.
6. A route's `xEnabledBy: { strategy }` and `requireSwitchOn({ strategy })` say `authMethod`, and so does an error's meta `strategy`; `forbidden_strategy` is `forbidden_auth_method`.
7. Code that reads a bundle reads `channel`, a volume's `status`, the status `pending`, and the refusal `bundle_status` with `reason`; locale overrides of `export.status.draft` and `export.scope` take `export.status.pending` and `export.channel`.
8. Raw SQL of the app's own that names a renamed column takes the new name.
9. Run `pnpm generate` with `hints.json` and append `data.sql` below the generated statements; the side-effects folder the same run writes renames `auth_method` in the sessions trigger.
10. An app that sets its own `clientCacheVersion` bumps it.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm check
```
