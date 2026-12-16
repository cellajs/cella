---
breaking: true
clientCacheBump: false
caughtBy: compiler
roots: backend, frontend, shared, cdc
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 377dc834) -->

# Key, record and translation key helpers moved, and some types were renamed or lost their export

`typedEntries` and the frontend's `~/utils/object-keys` and `~/utils/object-entries` are replaced by `shared/utils/object-keys`, and `ErrorSchemaType` and `MembershipBaseModel` have new names: the codemod rewrites those. The marketing lists, the role filter and a few exported types changed shape or place, which the type check names and the manual steps list.

## What & why

One helper each replaces casts written by hand: `objectKeys`, `objectEntries` and `recordFromKeys` in `shared/utils/object-keys`, `isRecord` for an unknown object, `KeyedTrans` for a built translation key. A type has one source: an operation input is `z.infer` of its schema, and a type another file needs is exported by name. `pnpm unused` reports an exported type nobody imports.

## Blast radius

App code that imports a moved helper or a renamed type, an app's `marketing-config.tsx`, and a grid column that showed a non-text value without `renderCell`. No database change, no `clientCacheVersion` bump.

## Run

```sh
pnpm cella align run 20261214T1824-type-helpers-and-names                                         # report only
pnpm cella align run 20261214T1824-type-helpers-and-names -- rewrite backend frontend shared cdc  # apply
```

## Manual steps

1. `isFederationKey` is imported from `shared`, and `isPool` from `shared/telemetry/pool-metrics`.
2. In `frontend/src/modules/marketing/marketing-config.tsx` the lists end in `as const`, and the ids of `whyItems`, `showcaseItems` and `pricingPlans` are the numbers of their translation keys (`about:why.title_1`). An item whose key has no translation now fails the type check: add the translation or drop the item. `InfoGrid` takes no `namespace`.
3. `useRoleSearchFilter` takes `roles` (a list) where it took `entityType`. `Select` and `ResponsiveSelect` infer their value type from `options`: drop a cast in `onValueChange`.
4. A grid column without `renderCell` renders a string or a number. A column over an array or an object gets a `renderCell`.
5. A `Trans` with `i18nKey={key as never}` becomes `<KeyedTrans i18nKey={key} />` from `~/modules/common/keyed-trans`.
6. Types that lost their name or their `export`: `UpdateMeInput`, `CreateServiceAccountInput`, `UpdateServiceAccountInput` and `CreateApiKeyInput` are `z.infer<typeof schema>` at the signature. `SessionModel` and `LinkTokenKind` are imported from their own files, not `#/modules/auth/core`, and `ErrorCode` from `#/schemas/error-response-schemas`. `ProductTable` and `ChannelTable` of `#/permissions/readable-rows` are `ProductEntityTable` and `ChannelEntityTable`.
7. Run `pnpm unused`. It now lists the app's exported types that no file imports: drop the `export`, or give a type that only a tool reads a `@public` tag.

## Verify

```sh
pnpm check
pnpm unused
```
