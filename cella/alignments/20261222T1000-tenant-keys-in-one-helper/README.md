---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: channelSlugConstraints, organizationForeignKey, channelRelationConstraints, tenantsTable.id, attachmentsTable, INSERT INTO activities
generate: true
---
<!-- review:unreviewed -->

# A channel table takes its keys from one helper, and a product table keys to its organization through its own

In each app channel table file, replace the writer indexes, `unique('<table>_tenant_id_unique')`,
`...channelSlugConstraints(...)`, `organizationForeignKey(table)` and `...channelRelationConstraints(...)` with
`...channelConstraints('<table>', table, '<type>')`. In each app product table file, delete `organizationForeignKey(table)`:
`channelRelationConstraints` writes that key. Then run `pnpm generate` with `hints.json`, and put `data.sql` on top of
the generated migration.

## What & why

`channelSlugConstraints` is deleted. `channelRelationConstraints` takes product types and writes the organization's key
too; `channelConstraints` writes a channel table's whole list. `tenantEntityColumns` no longer references `tenants`:
`organizations` alone keys to it. `tenantForeignKey(table, column, target)` writes a composite key between two tenant
tables. `memberships` and `invitations` get a CHECK of the roles their channel type declares, and `attachments.published_at`
and three `activities` columns lose their defaults. One call per table file leaves no line to forget.

## Blast radius

Every app with a channel or product table of its own: raak, projectcampus, tracy and edumaterials call both removed
forms. The migration drops `<table>_tenant_id_tenants_id_fkey` per entity table and adds two role CHECKs. No wire
change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. In each channel table file, one `...channelConstraints('<table>', table, '<type>')` replaces `index('<table>_created_by_index')`, `index('<table>_updated_by_index')`, the ancestor indexes, `unique('<table>_tenant_id_unique')`, `...channelSlugConstraints(...)`, `organizationForeignKey(table)` and `...channelRelationConstraints(...)`, as `organization-db.ts` has it. It writes those same names.
2. Caught by `pnpm generate` (`duplicate constraint name`). In each product table file, delete `organizationForeignKey(table)` and its import. A table that is no entity and holds an `organization_id` keeps the call.
3. Not caught. A column of an app table that names a row of another tenant table may take `tenantForeignKey(table, table.<column>, <targetTable>)` in place of `.references()`; the target needs `UNIQUE (tenant_id, id)`.
4. Not caught. An insert into `attachments` that states no `publishedAt` stores a draft. A raw `INSERT INTO activities` states `kind`, `outcome` and `source`; the compiler names each Drizzle insert that omits them.
5. Run `pnpm generate --hints "$(cat cella/alignments/20261222T1000-tenant-keys-in-one-helper/hints.json)"`, then put the two statements of `data.sql` at the top of the generated migration.

## Verify

```sh
pnpm generate --hints "$(cat cella/alignments/20261222T1000-tenant-keys-in-one-helper/hints.json)"   # a second run reports no change
pnpm check
pnpm test:registry
```

On each deployed database, before the release, every row this returns holds a role its channel type declares in the
hierarchy config; any other row fails the migration:

```sql
SELECT 'memberships' AS source, channel_type, role, count(*) FROM memberships GROUP BY 2, 3
UNION ALL SELECT 'invitations', channel_type, role, count(*) FROM invitations GROUP BY 2, 3;
```
