---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: cachedOrganizationName, loadChannelTabActions, useSlugChangeCallback, guardNavTabs
---
<!-- review:unreviewed -->

# Channel route helpers in the entities module

Three helpers in `~/modules/entities/` do what each channel module wrote for itself: `guardChannelTabs` guards a channel's page tabs, `cachedChannelName` reads its name for a route `head`, and `useFollowSavedChannel` follows a saved slug. `cachedOrganizationName` is gone, and `loadChannelTabActions` is no longer exported.

## What & why

Apps copied these three blocks per channel type, and the copies drifted: one skips the route reload after a rename, so the browser tab keeps the old name. `guardChannelTabs` reads the slot and actions the tab bar reads. `cachedChannelName` reads the query cache, detail first. `useFollowSavedChannel` returns a form's `onSaved`: a new slug replaces only the slug param, on the same tab with the same search; an unchanged slug reloads the routes.

## Blast radius

Apps with channel modules of their own. The compiler finds `cachedOrganizationName` and `loadChannelTabActions`. It finds no copied name reader or slug callback: search for them. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. Replace `cachedOrganizationName(match.context)` with `cachedChannelName('organization', match.context.organizationId)` from `~/modules/entities/channel-route`.
2. Replace each `guardNavTabs(matches, '<layout route id>', { slotConfig: channelSlotConfig(<row>, '<type>.tabs'), allowedActions: await loadChannelTabActions(<row>) })` with `await guardChannelTabs(matches, '<layout route id>', <row>)` from `~/modules/entities/use-channel-tab-options`.
3. Replace each `cached<Name>Name` helper, and each `head` that reads `match.context.<name>?.name`, with `cachedChannelName('<type>', <the channel id>)`.
4. Replace each slug callback of a settings card (`useSlugChangeCallback`, or a `navigate` after a save that compares slugs) with `useFollowSavedChannel(<row>)` from `~/modules/entities/use-follow-saved-channel`.
5. Pass its result as the form's `onSaved`.
6. A callback with a branch of its own, such as a board under a sheet, keeps that branch and calls the returned function for the page.

## Verify

```sh
grep -rnE "cachedOrganizationName|loadChannelTabActions|useSlugChangeCallback|cached[A-Z][a-z]+Name" frontend/src | grep -v cachedChannelName   # none
pnpm check
```
