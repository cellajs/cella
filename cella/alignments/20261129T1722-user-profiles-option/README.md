---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: userProfiles, useOpenUserSheet, userSheetId, UserSheetHandler, getUser
---

# User profiles are an option, and `useOpenUserSheet` answers undefined without them

The app's `shared/config/config.default.ts` gains `has.userProfiles`, `true` for today's behaviour. App code that calls
the function `useOpenUserSheet` returns handles `undefined`, and an app test that calls `getUser` while its config has
profiles off turns them on for its file.

## What & why

With `has.userProfiles` off, no name, avatar, mention or search result leads to a profile. `UserSheetHandler` is not
mounted, so a `?userSheetId=` link opens nothing. `getUser` answers 404, as a route behind any `has` flag does.
`useOpenUserSheet` returns `undefined` then. `hasUserProfiles()` in the same file is the one check.

## Blast radius

Every app: the config key is required. An app that keeps profiles on sees nothing else change. App code that calls
the opener without a check fails the typecheck. No lens, database or `clientCacheVersion` change. The SDK's `getUser`
gains a documented 404.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Add `userProfiles: true` to `has` in `shared/config/config.default.ts`, or `false` for an app without profiles.
2. Caught by the compiler. Where app code calls the function `useOpenUserSheet()` returns, render the person without a button or link when it is `undefined`, as `user-cell.tsx` does.
3. Not caught. With profiles off, app code that reads `getUser` or links with `userSheetId` gets a 404 or opens nothing: read it, and check app code with `hasUserProfiles()`.
4. Not caught. With profiles off, an app test that calls `getUser` adds `overrideConfig(appConfig.has, { userProfiles: true })` at its top, as the template's security tests do.

## Verify

```sh
pnpm check
pnpm --filter backend exec vitest run tests/security/cross-org.test.ts tests/security/member-visibility.test.ts tests/security/user-mfa-visibility.test.ts
```
