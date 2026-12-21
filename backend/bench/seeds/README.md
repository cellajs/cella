<!-- review:reviewed by:flipvanhaaren (2026-12-13, 91a48d67) -->
# Bench seeds

How benchmark seed data is defined and cleaned up.

Each `*.bench.ts` file default-exports an array of `BenchSeed` entries from `@cellajs/cli/bench` (field comments document each option). `data-setup.ts` passes this folder to the CLI seed runner. To seed an app table, add one file here.

## Bench ids

Every seeded row gets a deterministic ID from two inputs: a key string (such as its entity type) and a row index. Scenarios compute seeded row IDs the same way without querying Postgres. App seeds do not reserve numeric ranges; they identify rows by entity type and index.

All bench IDs share a dedicated UUID range unused by any other data. Each seed's cleanup deletes its table's rows in that range. Every seed run cleans up first, removing data from prior seeds and scenario runs.

## Bench users

Every bench user belongs to the first bench organization under one of two roles. Users who edit their own attachments get the lowest organization role that can read other users' attachments and write its own. The remaining users get the highest organization role and can edit any row. If only the highest role allows both, all bench users receive it.

## Adding an app seed

Copy [attachment.bench.ts](./attachment.bench.ts) to `seeds/<name>.bench.ts`, point it at your table and mock, then:

- Generate row IDs with `benchUuid('<entity type>', index)`, or define a custom `cleanupWhere` for tables without an ID column.
- Set `order` to `100` or higher (after any referenced seed); template seeds run below `100`.

## Channels above attachments

When the entity hierarchy places a channel between an attachment and its organization, the attachment seed creates that channel automatically in each bench organization using standard channel columns. All seeded and scenario-created attachments live there; apps need no extra seed for it.
