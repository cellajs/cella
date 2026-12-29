---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# A row of a known type passes every ancestor id column

Give each row passed to `rowToCheck`, `rowToCheckFrom`, `peopleToCheck`, `useMentionMembers` or a `resolve` member of `hierarchy` every ancestor id column of its entity type, `null` where it has none.

## What & why

Since [missing-values-throw](../20261228T1709-missing-values-throw/README.md) such a row throws at runtime, which an app found only by reading its code. Where the call writes the entity type as one literal, a missing column is now a compile error: `resolveHomeId('task', { projectId })` asks for `organizationId` too. `hierarchy.isAtOrInside` follows the same rule. A union of types or a plain `string` keeps the runtime check alone.

## Blast radius

App calls with a literal type and a partial row, and app functions generic over the entity type. An app without a channel below the organization has only `organizationId` to add. No database, wire or cache change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Read the missing columns from the row or its home channel and pass them; an id typed `string | undefined` is made `null` or required where it is declared.
2. Caught by the compiler. A function generic over the type passes the union it is generic over: `rowToCheck<ProductEntityType>(entityType, entity)`.
3. Caught by the compiler. A test that passes a wrong row on purpose, or a row built from `hierarchy.resolveAncestorIdsAt`, writes `hierarchy.resolveHomeId<string>('task', row)`.
4. A prop or parameter that takes such a row is typed `AncestorIdColumns<'task'>` from `shared`.

## Verify

```sh
pnpm ts
pnpm check
```
