---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: membershipChannelColumns, membershipChannelIdCheck, membershipsTable, invitationsTable, ltiContextsTable, ltiResourceLinksTable
generate: true
---

# A membership, invitation or LTI row refuses a channel_id that names another channel than its id column

Before the release, count on every database with data the rows of `memberships`, `invitations`, `lti_contexts` and
`lti_resource_links` whose `channel_id` differs from the id column of their `channel_type`: the count must be 0. Then
run `pnpm generate`, which adds the check `<table>_channel_id_check` to the four tables. A stored row that disagrees
fails the migration: decide about such a row before the release, the migration never repairs it.

## What & why

`membershipChannelIdCheck` (`backend/src/db/utils/channel-relation-columns.ts`) builds one check per table from the
hierarchy: `channel_type = '<type>' AND channel_id IS NOT DISTINCT FROM <type>_id`, one arm per channel type, with
`organization_id` for the organization. Why: the engine and an invitation's acceptance read `channel_id`, which had no
key, and a row of one tenant could name a channel of another.

## Blast radius

Every app with data: the migration scans the four tables and fails on a disagreeing row. An app write that sets
`channel_id` from another id than its channel column answers 23514. No lens, no cache bump.

## Run

No script: manual.

## Manual steps

1. As `admin_role` on every database with data: `SELECT count(*) FROM memberships WHERE channel_id IS DISTINCT FROM CASE channel_type WHEN 'organization' THEN organization_id END;`, with one `WHEN '<type>' THEN <type>_id` per channel type below the organization.
2. Run the same count on `invitations`, `lti_contexts` and `lti_resource_links`.
3. Bring a count above 0 to the owner before the release: the migration fails on those rows, and nothing deletes or repairs them.
4. Run `pnpm generate` and commit the migration: four `ADD CONSTRAINT "<table>_channel_id_check"` statements.
5. Read the app's own inserts into the four tables: each sets `channel_id` from the same id as the column of its `channel_type`.

## Verify

```sh
pnpm generate
pnpm check
```

Each count of steps 1 and 2 answers 0 on every environment before the release, and the migration applies.
