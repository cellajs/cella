<!-- review:reviewed by:flipvanhaaren (2026-12-16, c66e5dfa) -->
# Query

The client's server state. [React Client](../../../cella/docs/CLIENT.md) explains how it works.

- `lists/`: reads lists and details, and writes rows into the cached ones.
- `writes/`: mutations, the queue of writes that wait offline, and their replay.
- `sync/`: the client half of the sync engine: the change stream, the catchup and the fetches that patch cached rows.

A module's query files (`query.ts`, `query-*.ts`) import from `lists/` and `writes/`, never from `sync/`. Biome refuses an import that breaks this.
