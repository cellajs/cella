---
breaking: false
clientCacheBump: false
grep: refineHomeIds, respondWith, publishLive, executeTaskMutation, teachingAssistantRole, projectAdminLtiRoles
---
<!-- review:unreviewed -->

# The template has the parts two or more apps wrote for their entity modules

An app module that wrote one of these parts itself can call the template's: the create body, the page query options, a product row's response, the publish of draft files, the archived filter, a channel's edit fields, the join, the LIS names, the create and publish mutations, option counts and the columns of a channel table.

## What & why

Two or more apps had written each of these parts, mostly the same lines. They are in the template now, the reference modules call them where they have a use, and the [add-entity](../../skills/add-entity/SKILL.md) skill lists them per file. Each step replaces lines of the app's own with a call; a module with a rule of its own keeps it.

## Blast radius

Nothing breaks: every old form still works. The steps take lines out of app modules. No path, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Create body: `<name>Bodies.createManyBodySchema` replaces `.array().min(1).max(50).superRefine(refineHomeIds(…))`.
2. Page query: `ProductPageOpts<typeof <name>ListQuerySchema>` replaces the module's own options interface, with `listed` and `filters` passed apart.
3. A row an operation read or wrote whole goes out through `toProductResponse(ctx, table, row)` or `toProductResponses`, which replace `served` constants and inline maps.
4. A single read returns what `getValidProduct` returns: delete a `servedRow` after it and a `tenantRead` around it alone.
5. Every database statement of an entity module stands in its `<name>-queries.ts`: a page query as `find<Plural>Page`, a row lock as `lock<X>`.
6. `publishLiveAttachments(txCtx, rows, now)` replaces the `publishLive<Name>Attachments` of raak, projectcampus and edumaterials; `alignUpdated` from `update-products.ts` replaces raak's own.
7. A list that adds the caller's drafts passes `cappedTotal`: the counter leaves drafts out (edumaterials: material).
8. Channel list: `nestedChannelListShape` brings `onlyArchived`; projectcampus and edumaterials delete their own field and condition.
9. Channel update body: `z.object({ ...channelEditShape('<name>'), … }).partial()`.
10. A join route calls `joinChannel(ctx, '<name>', row, role)` after the module's own policy, which requires a membership above the channel, and lists `errors(403, 409)` (projectcampus, tracy).
11. `courseTypes`, `staffRoles` and `lisContextRoles.teachingAssistant` from `#/lib/lti-vocabulary` replace the copies in `lti.app.ts` (raak, projectcampus, edumaterials).
12. A channel's response mock takes `included: mockChannelIncluded(key, row)`.
13. `permissions-config.ts`: cases in hierarchy order with grants only, `({})` for a role that gets nothing.
14. Config keys of the app's own: `declare module` on the config types at the top of `config.default.ts` (raak: `capture`, `captureExtensionUrl`).
15. `productCreateOptions({ keys, send, optimisticRow })` replaces a hand-written create (edumaterials: three products; projectcampus: label).
16. `productPublishOptions({ keys, send })` with `keys.publish` replaces a hand-written publish (projectcampus: item; edumaterials: three products).
17. An option with a need of its own spreads the template's part and replaces one callback.
18. `executeMutation(options, variables)` runs a mutation outside React (raak: `executeTaskMutation`).
19. `countOptions(rows, valuesOf, failsOtherFilter)` counts a filter's options over the rows the other filters keep.
20. A table of channels takes `channelNameColumn`, `channelCountColumns`, `channelActionsColumn` and `ChannelsTableBar` from `~/modules/entities/channel-table/`.
21. `resolveNestedChannel('<name>', args, { detailQueryOptions, fetchBySlug })` replaces a layout's own slug lookup, and `HeaderJoinedButton` a header's membership lookup.
22. `archivedFilter` on `EntityGridBar` or `ChannelsTableBar` offers archived rows; reset `onlyArchived: undefined` with the other filters (projectcampus: delete its own hook and `// fork:` lines).
23. Folders: UI in a folder named after its place on the page, functions in `helpers/`, hooks in `hooks/`, tests in `tests/`.
24. A synced product's request functions and variable types stand in `query-mutations.ts` (raak: task, label; tracy: issue).

## Verify

```sh
pnpm sdk
pnpm check
```
