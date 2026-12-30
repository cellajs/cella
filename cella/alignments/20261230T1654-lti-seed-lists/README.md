---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# The lti seed reads which apps it connects from `seeds.app.ts`

An app's `backend/scripts/seeds/seeds.app.ts` exports `ltiTools` and `ltiPlatforms`: the apps `pnpm seed lti` connects over LTI, this app itself or another Cella app on the same machine.

## What & why

The seed connected an app to itself alone, with its tab on the organization, where a launch reaches nobody new in an app whose contexts are courses. It now writes each half of a connection apart, under ids both apps derive from their two origins. Two local apps connect with a line in each, and each is seeded again alone.

## Blast radius

Every app: `seeds.app.ts` is app-owned and lacks the two exports. Development data only. A database that holds a connection keeps it, and the seed adds what the lists have beyond it.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Export `ltiTools` and `ltiPlatforms` from `backend/scripts/seeds/seeds.app.ts`. The template's own lines keep what the seed did: `[{ origin: appConfig.origin, name: appConfig.name, channelType: 'organization' }]` and `[{ origin: appConfig.origin, name: appConfig.name }]`.
2. Not caught by the compiler. An app whose `ltiContextChannelType` maps no organization launch sets `channelType` to a type that is a context, such as `'course'`.
3. Optional: to connect a second local app, follow [Two apps on one machine](../../docs/LTI.md#two-apps-on-one-machine).

## Verify

`pnpm seed lti`, then `pnpm check`.
