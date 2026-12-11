<!-- review status:unreviewed -->
# Bench seeds

How the bench data is defined and cleaned up.

Each `*.bench.ts` file here default-exports an array of seeds, typed `BenchSeed` from `@cellajs/cli/bench`, whose comments describe each field. `data-setup.ts` hands this folder to the CLI's seed runner: an app adds a table to the bench data by adding one file.

## Identity bands

Every seed with ids claims a fourth UUID group (`idVariant`, such as `a005`), and cleanup deletes its rows by it. The template's seeds take the `a*` band and an app's the `b*` band: the two never collide across upgrades. The id helpers in `ids.ts` and each seed's `idVariant` read one `CORE_ID_VARIANTS`: an id and the cleanup that deletes it cannot drift apart. The seed runner refuses a malformed or duplicate variant when it loads the files.

## Adding an app seed

Copy `attachment.bench.ts` (the reference) to `seeds/<name>.bench.ts`, point it at your table/mock, then:

- pick an `order` of 100 or higher (core seeds use under 100), after anything you FK-reference (e.g. `task.bench.ts` after `project.bench.ts`)
- claim an unused `idVariant` in the `b*` band, or set an explicit `cleanupWhere` when rows have no id
- import id/relation helpers from `./ids`

## Attachment home

The template's attachments live in the organization. An app that homes them in a channel says where in `attachment-home.app.ts` (app-owned): `benchAttachmentHome(index)` returns the seeded channel per ancestor id column, and `attachmentSeedOrder` places the attachment seed after those channels. The seed and the scenarios that create attachments both read it, and the seed checks it against the hierarchy's id columns (`BenchAttachmentHome` in `ids.ts`): `pnpm check` fails while a required ancestor is missing.
