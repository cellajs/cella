---
breaking: true
clientCacheBump: false
caughtBy: compiler
generate: true
grep: evolutionContract.channel, insertEntityLock, freeSlugs, getInheritedToolsConfigs, insert_in_progress, org_limit_reached, countTenantEntityRows
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 58080eff) -->

# Channel modules call shared functions: the channel contract, `insertEntityLock` and `freeSlugs` go

A channel module exports plain `z.object` body schemas where it called `evolutionContract.channel`, drops
`insertEntityLock` from its create route, counts its quota inside the create's transaction with
`insertWithinTenantQuota`, and calls `keepItemsWithFreeSlug` where it called `freeSlugs`. The config's
`quotas.organization` line goes, and `getInheritedToolsConfigs` returns an array.

## What & why

The organization module was the pattern each channel module copied by hand, and the copies drifted. Its generic parts are
now functions in `#/modules/entities`: `toChannelResponse`, `resolveChannelListFilters`, `channelListQuery`,
`readChannelListIncluded`, `deleteChannelsOp`, `keepItemsWithFreeSlug` and `requireSlugFree`. `createXRoute` checks a
channel's update body at load, so the channel contract is gone. A tenant holds one organization: its quota key, the slug
check of its update and the in-process create lock are gone too.

## Blast radius

Every app with a channel module. Backend, one config line and a migration that drops two `organizations` indexes; the
organization's create body takes one item. An app without a channel of its own has the config line and the migration.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. In each `<type>-schema.ts`, replace `evolutionContract.channel('<type>', { createItem, updateBody })` with the two schemas themselves; the update body stays a `z.object`, which `createXRoute` reads at load and refuses when it names an ancestor column.
2. Caught by the compiler. Drop `insertEntityLock` from the `xRateLimiter` of each channel create route.
3. Not caught by the compiler. In each channel create op, delete the `countTenantEntityRows` and `requireTenantQuota` pair before the transaction and insert through `insertWithinTenantQuota(txCtx, '<type>', () => insert<Types>(txCtx, …))` inside it: two creates at once then count one after the other.
4. Caught by the compiler. Replace `freeSlugs` and the `filterWithRefusal` after it with `keepItemsWithFreeSlug(ctx, '<type>', items)`, which returns the same `{ items, refusalState }`.
5. Caught by the compiler. `getInheritedToolsConfigs(ctx, '<type>', rows)` returns one layer per row in the rows' order: `inherited.get(row.id) ?? {}` becomes `inherited[index]`.
6. Caught by the compiler. Import `loadOrganization` from `#/modules/organization/organization-queries`, and delete `organization` from `defaultRestrictions.quotas` in the app's config.
7. Run `pnpm generate`, which drops `organizations_name_index` and `organizations_created_at_index`, and put the statement of `data.sql` at the top of the generated migration: it removes `quotas.organization` from each tenant's stored restrictions.
8. Not caught by the compiler. An `onMutation` handler of `organization.created`, `organization.updated` or `organization.deleted` gets the row as stored: wrap it in `withOrganizationDefaults` where it reads `organizationFlags` or `setupConfig`.
9. Not caught by the compiler. `archiveChannelOp` dispatches `<type>.updated` for the channel and for each channel below it that it archives or restores: read the app's handlers of those events.
10. Drop overrides of `insert_in_progress` and `org_limit_reached` from the app's `error.app.json`.
11. Where it serves the app: move each channel module onto the shared functions, as the channel section of the [add-entity skill](../../skills/add-entity/SKILL.md) lists them, with `mockMembershipOf` in its mocks and `scope=organization` (`nestedChannelListShape`) where a list has its own query field for every readable row. `resolveChannelListFilters` refuses that scope without `organizationId`: pass the list's `organizationId` in its input.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm check
pnpm test:registry
pnpm --filter backend exec vitest run tests/conditional-writes.test.ts
```
