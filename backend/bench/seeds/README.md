<!-- review:reviewed by:flipvanhaaren (2026-12-13, 91a48d67) -->
# Bench seeds

How the bench data is defined and cleaned up.

Each `*.bench.ts` file here default-exports an array of seeds, typed `BenchSeed` from `@cellajs/cli/bench`, whose comments describe each field. `data-setup.ts` hands this folder to the CLI's seed runner: an app adds a table to the bench data by adding one file.

## Bench ids

Every seeded row takes a deterministic id from two things: a name, such as its entity type, and its row number. A scenario computes the id of a seeded row the same way, without a query. An app's seed claims no number or range: it names its rows.

All bench ids share one range of UUIDs that no other row uses, and a seed's cleanup deletes its table's rows in that range. Every seed run starts with that cleanup, which also removes what an earlier seed or a scenario left behind.

## Bench users

Every bench user is a member of the first bench organization, in one of two roles. The users who edit the attachment they created hold the least privileged organization role that reads another user's attachment and writes its own. The others hold the organization's first role and edit any row. In an app where only the first role does both, every bench user holds it.

## Adding an app seed

Copy [attachment.bench.ts](./attachment.bench.ts) to `seeds/<name>.bench.ts` and point it at your table and mock, then:

- give its rows ids from `benchUuid('<entity type>', index)`, or write a `cleanupWhere` of your own for rows without an id
- pick an `order` of 100 or higher, after the seed of any row yours references: the template's own rows come before 100

## Channels above attachments

Where the hierarchy requires a channel between an attachment and its organization, the attachment seed writes that channel itself in each bench organization, with the columns every channel table has. Every bench attachment lives there, and the scenarios create attachments there too. An app adds nothing for it.
