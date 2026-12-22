---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: idbKvStorage, frameKvStorage, extraLocalUserStores, skipHydration
---
<!-- review:unreviewed -->

# A per-user store registers itself with `localUserPersist`

Each per-user Zustand store spreads `localUserPersist('<base>', (): LocalUserStore => useXStore)` into its `persist` options, in place of `name`, `skipHydration` and an `idbKvStorage` storage, and its `<name>-module` file imports the store. Delete `frontend/src/query/local-user-stores.app.ts`: the list it extended is gone.

## What & why

A store had to follow three conventions. One that missed the list in `local-user-stores.app.ts` was never rehydrated and never reset on sign-out: its state was written into the next user's `kv` table. `localUserPersist` in `query/idb-kv-storage.ts` sets the name, storage and hydration and registers the store in `localUserStores`. `idbKvStorage` is no longer exported, and `LocalUserStore` moved to `idb-kv-storage.ts`.

## Blast radius

Apps with their own per-user store: raak (`task-board-store`, `recent-projects-store`), tracy (`usage-search-store`), projectcampus (`item-feed-store`). The typecheck names each store and the `.app.` list. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Find the stores still on the old pattern: `rg -n "idbKvStorage|frameKvStorage|extraLocalUserStores" frontend/src`.
2. In each store, replace `name`, `skipHydration` and `storage` with the spread, as in projectcampus's `item-feed-store.ts`:

   ```ts
   // Before
   { version: 1, name: 'item-feed', skipHydration: true, storage: createJSONStorage(() => idbKvStorage('item-feed')) },
   // After
   { version: 1, ...localUserPersist('item-feed', (): LocalUserStore => useItemFeedStore) },
   ```

3. Keep the getter's `LocalUserStore` return type: without it TypeScript cannot type the store inside its own initializer.
4. A store whose storage was `isEmbedded ? frameKvStorage('<base>') : idbKvStorage('<base>')` passes `{ keepInFrame: true }` as the third argument.
5. Import each store from its `<name>-module` file (`import '~/modules/item/feed/item-feed-store';` in `item-module.tsx`): a store that loads after the first bind hydrates after the page renders.
6. `git rm frontend/src/query/local-user-stores.app.ts`.

## Verify

```sh
pnpm check
pnpm --filter frontend exec vitest run src/query/tests/store-lifetime.test.ts
```
