---
breaking: true
clientCacheBump: false
caughtBy: compiler
generate: true
grep: channel_key, channelKey, findChannelCountersByKeys, no_organization_held, update_tenant_no_organization, auth_methods, language_codes, requested_scopes, granted_scopes, released_fields, _updated_by_index
---
<!-- review:unreviewed -->

# Indexes no query reads are dropped, a counter row is keyed by `channel_id`, and a list of enum values is a `varchar[]`

In app code, `channelCountersTable.channelKey` is `channelId` (a uuid) and `findChannelCountersByKeys(ctx, { keys })` is
`findChannelCounters(ctx, { channelIds })`. Raw SQL that reads `channel_counters.channel_key`, or a jsonb operator on
one of six list columns, changes by hand. Then run `pnpm generate` with `hints.json` and put the two parts of `data.sql`
into the generated migration. A tenant response always carries its `organization`.

## What & why

With one id per tenant, 18 indexes had no reader: writer indexes (`<table>_updated_by_index` from `productIndexes`, both
writer indexes from `channelConstraints`), organization-led duplicates on `memberships`, `invitations` and
`service_accounts`, and `.desc()` indexes no list order could use. `channel_counters.channel_key` (text) is `channel_id`
(uuid). Six jsonb lists of enum values are `varchar[]`, five with a CHECK from `defineTable`, and `api_keys.scopes`
gains one. Immutable-column triggers run only when a fixed column moves.

## Blast radius

Every app: one migration, which rewrites seven small tables. App code changes only where it reads channel counters, the
six list columns in raw SQL, or a tenant without an organization. An app that never did is left with the migration.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `channelCountersTable.channelKey` is `channelId`, `findChannelCountersByKeys(ctx, { keys })` is `findChannelCounters(ctx, { channelIds })`, and a CDC `CountDelta` or a `SyncCorrection` holds `channelId`.
2. Not caught by the compiler. Raw SQL that reads `channel_counters.channel_key` reads `channel_id` and compares it with a uuid: delete the `::text` cast on the other side.
3. Not caught by the compiler. Raw SQL with a jsonb operator on `tenants.auth_methods`, `organizations.language_codes`, `oauth_clients.requested_scopes`, or `released_fields`, `granted_scopes` and `channel_types` of `lti_installations` takes the array form (`'x' = ANY(col)`, `col && ARRAY[...]`). Code that reads the row through Drizzle needs no edit.
4. Not caught by the compiler. An app query that filters a product or channel table by `updated_by` alone, or a channel table by `created_by` alone, declares its own index in the table file: the helpers no longer create one.
5. Not caught by the compiler. A branch for `tenant.organization` being null is dead code, and the locale keys `c:no_organization_held` and `c:update_tenant_no_organization.text` are deleted: delete them from the app's other languages (`pnpm cella i18n unused`).
6. Optional. An app table may declare `varchar({ enum: values }).array()`, which gets its CHECK from `defineTable`; a list whose values have no tuple type takes `enumListCheck(name, column, values)`.
7. Outside the repo. On each deployed database, before the release, run the queries under Verify: a stored value the app's config no longer lists stops the migration at its new CHECK. Delete the value from the rows, or keep it in the config.
8. Not caught by the compiler. Run `pnpm generate --hints "$(cat cella/alignments/20261224T0834-data-model-after-one-id/hints.json)"`. Then edit the generated migration as the comments in `data.sql` say: part 1 on top, part 2 over the six generated `USING "<column>"::varchar[]` statements. The index drops on the app's own tables come generated.

## Verify

```sh
pnpm generate   # a second run reports no change
git grep -nE "channel_key|channelKey|findChannelCountersByKeys" -- backend/src cdc/src frontend/src   # no line left
pnpm check
pnpm test:registry
pnpm test
```

On each deployed database, before the release, every value these return is in the app's config (`languageCodes`, the
access scopes of its entity types):

```sql
SELECT DISTINCT jsonb_array_elements_text(language_codes) FROM organizations;
SELECT DISTINCT unnest(scopes) FROM api_keys;
SELECT DISTINCT jsonb_array_elements_text(requested_scopes) FROM oauth_clients WHERE jsonb_typeof(requested_scopes) = 'array';
SELECT DISTINCT jsonb_array_elements_text(granted_scopes) FROM lti_installations;
```
