---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: sessionDaysAfterExpiry, tokenDaysAfterExpiry, apiKeyDaysAfterEnd, oidcPayloadDaysAfterUse, deviceDaysSinceSignIn, pushSubscriptionDaysUnseen, pendingLtiConnectionDays, unfinishedBundleDays, unreferencedItemsDays, unlaunchedLtiAccountDays, deletedItemsDays, deletedTenantDays, rateLimitDaysAfterWindow
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 6e3b2aac) -->

# Retention periods merge into fewer keys

`appConfig.retention` merges twelve keys into five and drops `rateLimitDaysAfterWindow`: in
`shared/config/config.default.ts`, replace the old keys as the manual steps say, and read the new key wherever app
code, a rule of `appSweepRules` or a test read an old one.

## What & why

Each merged group held one value in the template and in every app, and the privacy page already stated it as one row
or sentence. A key names what its records are (`deletedDays`, `deviceDays`), and the rule that applies it names what
it counts from. Rate limit counters go at the end of their window: the limiter reads an expired bucket as empty. The
privacy summary states one period for deleted content and organizations.

## Blast radius

Every app, through the compiler: its `config.default.ts` holds the retention block. An app that kept the template's
values keeps every period. An app that set two merged keys apart picks one value for the group. No cache or lens
change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `shared/config/config.default.ts`, `retention`: `sessionDaysAfterExpiry`, `tokenDaysAfterExpiry`, `apiKeyDaysAfterEnd` and `oidcPayloadDaysAfterUse` become `signInRecordDays: 30`.
2. Caught by the compiler. Same block: `deviceDaysSinceSignIn` and `pushSubscriptionDaysUnseen` become `deviceDays: 400`.
3. Caught by the compiler. Same block: `unreferencedItemsDays` and `unlaunchedLtiAccountDays` become `unusedDays: 30`.
4. Caught by the compiler. Same block: `pendingLtiConnectionDays` and `unfinishedBundleDays` become `unfinishedDays: 1`.
5. Caught by the compiler. Same block: `deletedItemsDays` and `deletedTenantDays` become `deletedDays: 120`, and `rateLimitDaysAfterWindow` goes.
6. Caught by the compiler. App code, the `period` of a rule in `appSweepRules` and tests read the new key where they read an old one.
7. Not caught by the compiler. An app that set two merged keys apart keeps, in the new key, the value it means for all of their records.
8. Not caught by the compiler. An app whose `deletedDays` differs from its old `deletedTenantDays` runs `pnpm generate`: `remove_due_tenant` holds the period.

## Verify

```sh
git grep -n -w -E 'sessionDaysAfterExpiry|tokenDaysAfterExpiry|apiKeyDaysAfterEnd|oidcPayloadDaysAfterUse|deviceDaysSinceSignIn|pushSubscriptionDaysUnseen|pendingLtiConnectionDays|unfinishedBundleDays|unreferencedItemsDays|unlaunchedLtiAccountDays|deletedItemsDays|deletedTenantDays|rateLimitDaysAfterWindow' -- ':!sdk/gen'
pnpm check
```

The grep prints nothing.
