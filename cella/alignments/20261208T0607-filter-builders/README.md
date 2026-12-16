---
breaking: false
clientCacheBump: false
grep: isSelected, onReplace
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 341fe1b1) -->

# A search filter's group and chips come from `oneValueFilter` and `manyValuesFilter`

`useRoleSearchFilter` and `useTenantKindFilter` build their group and chips with `oneValueFilter` and
`manyValuesFilter` in `frontend/src/modules/common/search-chips/filter-group.ts`. A filter of the app's own that spells
out its options, its toggle and its chips can do the same.

## What & why

Every filter of a search field repeated one shape: options with `isSelected`, a toggle, a replace and a chip per chosen
value. The builders take the options, the selection and `onChange`, and return `{ group, chips }`. A chosen value no
option names keeps a chip, labelled by the value. `addRecentEntry` and `withoutRecentEntry` in
`~/utils/recent-searches` keep recent searches that hold filters beside the words.

## Blast radius

Frontend only. Nothing breaks. Several values of one filter reach `onChange` in the options' order, where a toggle
written by hand added the newest last. A chip's key reads `<group>:<value>`. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. A filter of one value becomes `oneValueFilter({ key, label, options, value, onChange })`.
2. A filter of several values becomes `manyValuesFilter({ key, label, options, values, onChange })`.
3. An option's `chipIcon` is the icon its chip shows.

## Verify

```sh
pnpm check
```
