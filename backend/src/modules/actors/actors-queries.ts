// review status:unreviewed

import { inArray } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { type ActorKind, actorsTable } from '#/modules/actors/actors-db';

interface InsertActorsOpts {
  ids: string[];
  kind: ActorKind;
  /** Leave existing ids alone. */
  onConflictDoNothing?: boolean;
}

/** Inserts actor rows for ids about to get a kind row; returns only the ids this call inserted. */
export async function insertActors(ctx: DbContext, { ids, kind, onConflictDoNothing = false }: InsertActorsOpts): Promise<string[]> {
  if (ids.length === 0) return [];
  const insert = ctx.var.db
    .insert(actorsTable)
    .values(ids.map((id) => ({ id, kind })))
    .returning({ id: actorsTable.id });
  const rows = onConflictDoNothing ? await insert.onConflictDoNothing() : await insert;
  return rows.map((row) => row.id);
}

/** Deletes actors `insertActors` just created whose kind row was skipped: every actor keeps a kind row. */
export async function deleteActorsByIds(ctx: DbContext, { ids }: { ids: string[] }): Promise<void> {
  if (ids.length > 0) await ctx.var.db.delete(actorsTable).where(inArray(actorsTable.id, ids));
}

/** Clears the actor times of actors whose kind row is gone. A deleted account leaves a bare id. */
export async function clearActorTimes(ctx: DbContext, { ids }: { ids: string[] }): Promise<void> {
  if (ids.length > 0)
    await ctx.var.db
      .update(actorsTable)
      .set({ lastSeenAt: null, lastSignInAt: null, lastActiveDay: null, previousActiveDay: null })
      .where(inArray(actorsTable.id, ids));
}
