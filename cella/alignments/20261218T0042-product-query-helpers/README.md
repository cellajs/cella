---
breaking: false
clientCacheBump: false
grep: setQueryDefaults, registerDescriptionColumns, deriveDescriptionFields, removeQueuedUpdates, refusalReasons
---
<!-- review:unreviewed -->

# Product queries: detail defaults in one call, derived columns in the optimistic patch, a delete that cleans up after itself

A product's `query.ts` sets its detail query defaults with `setDetailQueryDefaults` from `~/query/lists/detail-query-defaults` and drops its own `queryClient.setQueryDefaults(keys.detail.base, …)` block. `patchRow`, which `productUpdateOptions` runs, now adds the columns a `registerDescriptionColumns` `derive` returns, so an app's own `derive` call in that patch goes. A delete that cancels an unsent create removes every queued write of that row, and `productDeleteOptions` toasts the reasons the server gives for refused rows.

## What & why

Each product copied an eight-line `setQueryDefaults` block with a `queryKey[2] as string` cast. `setDetailQueryDefaults(entityType, fetchRow)` holds it once, reads the id with a check that throws, and sets `syncStaleTime`: a detail query without a stale time of its own no longer refetches after 30 seconds. `patchRow` spreads `deriveDescriptionFields` when an update writes a description, so derived columns show before the server answers.

## Blast radius

Every app product with a detail query or a registered `derive`. Not breaking: an old block still works. An update that builds its own optimistic row keeps its `derive` call. No wire shape, cache version or database change.

## Run

No script: manual.

## Manual steps

1. In each product `query.ts`, replace the `queryClient.setQueryDefaults(keys.detail.base, …)` block with one `setDetailQueryDefaults('<type>', ({ id, ...path }) => …)` call, as attachment's `query.ts` does.
2. Remove the imports only that block used, such as `resolveQueryOrgTenantIds`.
3. Where an update's optimistic step runs `patchRow` or spreads `productUpdateOptions` and also merges a `derive` result into the row, remove that merge.
4. Update options that exist only to add derived columns move the derivation into `registerDescriptionColumns(type, { columns, derive })` and spread `productUpdateOptions`.
5. A delete that removes a queued publish or move of an offline-created row by hand drops that code: `productDeleteVariables` removes every queued write of a row whose create it cancels.
6. Delete options written only to toast `refusalReasons` become `productDeleteOptions({ keys, send })`: it toasts `error:<reason>.text` for each reason with that key, and the count for the rest.

## Verify

```sh
grep -rn "setQueryDefaults(keys.detail" frontend/src   # none left
grep -rn "registerDescriptionColumns" frontend/src     # read each update of these types
pnpm check
```
