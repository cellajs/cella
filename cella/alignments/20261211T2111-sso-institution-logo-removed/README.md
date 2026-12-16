---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: logoUrl
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, a32ab733) -->

# SSO institution logo removed

The SSO entry response (`getSsoEntry`) answers `institution` with `name` alone, the connection create and update bodies accept no `logoUrl`, and a connection's `config` keeps none. Remove every read of `institution.logoUrl` and every `logoUrl` an app sends when it creates or updates a connection.

## What & why

The SSO entry page (`sso-entry-page.tsx`) shows the organization's avatar through `EntityAvatar`: its uploaded thumbnail, or its initials. An organization that wants a logo there uploads its thumbnail. The institution's `logoUrl` was the only image that page loaded from an arbitrary host, which kept the CSP wide. A `config.logoUrl` stored in existing rows stays, and nothing reads it. The federation's `logoUrl` in `appConfig.federations` is another field and stays.

## Blast radius

Breaking for an app that reads `institution.logoUrl`, sends `logoUrl` for a connection or reads `config.logoUrl` of a connection row. Other apps are unaffected. Bumps `clientCacheVersion`. No migration.

## Run

No script: manual.

## Manual steps

1. Remove every read of `institution.logoUrl` from the SSO entry response.
2. Remove `logoUrl` from every body the app sends to create or update a connection, and from any `config` its own code writes.

## Verify

```sh
pnpm sdk
grep -rn "logoUrl" backend/src frontend/src   # only the federation's logoUrl remains
pnpm check
```
