<!-- review:reviewed by:flipvanhaaren (2026-12-16, c66e5dfa) -->
# Query

Client server-state layer ([Client](../../../cella/docs/CLIENT.md)).

- `lists/`: fetches list and detail queries and patches cached rows.
- `writes/`: mutations, the offline paused-write queue, and replay logic.
- `sync/`: client half of the sync engine (SSE stream, catchup, and range fetches that patch cached rows).

Module query files (`query.ts`, `query-*.ts`) import from `lists/` and `writes/`, never from `sync/`. Biome rejects imports that violate this boundary.
