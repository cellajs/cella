---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: maxPushSubscriptionsPerUser, push_subscriptions, pushSubscriptionsTable, disablePushSubscription, push_cap_note
generate: true
---
<!-- review:unreviewed -->

# A push subscription belongs to the device

The `push_subscriptions` table is gone: a browser's subscription is the `pushSubscription` column of its `devices` row, and a revoked session ends it. Drop `maxPushSubscriptionsPerUser` from the config and generate a migration. Every user turns push on once more.

## What & why

Signing out other sessions left their browsers showing notification titles. The subscription now sits on the device of the session that registered it, so a sign-out, a revocation and MFA end it together with the OAuth sessions. A session that expires keeps it.

`POST /push/subscriptions` answers 204 and refuses a session without a device. `POST /push/subscriptions/~remove` takes no body. `GET /push/vapid` adds `subscribed`. `disablePushSubscription` is `dropPushSubscription`, which ends the browser's half.

## Blast radius

Every app: a config key, a migration and a dropped table. Stored subscriptions name no device and are dropped. Users see the push switch off and turn it on again. Apps with `has.push` off lose nothing.

## Run

No script: manual.

## Manual steps

1. Remove `maxPushSubscriptionsPerUser` from `shared/config/config.default.ts`, and raise `clientCacheVersion` by one.
2. Run `pnpm generate`: it drops `push_subscriptions` and adds `devices.push_subscription`. No data moves.
3. Remove overrides of `c:retention.push_cap_note` from the app's locale files.
4. Code that read `pushSubscriptionsTable` calls `findPushSubscriptions` from `#/modules/auth/core`.
5. Tell users of a live app that push has to be turned on again.

## Verify

```sh
pnpm generate
pnpm check
pnpm test:registry
```

With push on in two browsers of one account, sign out the other sessions from one: the other stops showing notifications.
