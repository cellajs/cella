// review:unreviewed

import { and, eq, isNotNull, or, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { executeNamed } from '#/db/prepared';
import { TTLCache } from '#/lib/ttl-cache';
import { actorsTable } from '#/modules/actors/actors-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { usersTable } from '#/modules/user/user-db';
import type { ActorRef } from '#/schemas/actor-ref';

const actorRefSelect = {
  id: actorsTable.id,
  kind: actorsTable.kind,
  name: sql<string>`coalesce(${usersTable.name}, ${serviceAccountsTable.name}, '')`,
  slug: usersTable.slug,
  thumbnailUrl: usersTable.thumbnailUrl,
};

/** References by actor id for 10 seconds: a name or picture changed by another process shows that much later. */
const actorRefCache = new TTLCache<ActorRef>({ maxEntries: 5000, defaultTtlMs: 10_000 });

/** After a change to the name, slug or picture of a user or a service account, or its deletion. */
export const dropCachedActorRef = (actorId: string): void => {
  actorRefCache.delete(actorId);
};

/** An actor without a kind row, such as a deleted user's, is absent from the result. */
async function findActorRefsByIds(ctx: DbContext, ids: string[]): Promise<ActorRef[]> {
  if (ids.length === 0) return [];
  const query = ctx.var.db
    .select(actorRefSelect)
    .from(actorsTable)
    .leftJoin(usersTable, eq(usersTable.id, actorsTable.id))
    .leftJoin(serviceAccountsTable, eq(serviceAccountsTable.id, actorsTable.id))
    // One array parameter: the text, and so the statement's name, is the same for any number of ids.
    .where(and(sql`${actorsTable.id} = any(${sql.param(ids)}::uuid[])`, or(isNotNull(usersTable.id), isNotNull(serviceAccountsTable.id))));
  return executeNamed(query);
}

const actorKeys = ['createdBy', 'updatedBy', 'deletedBy', 'fileReplacedBy', 'approvedBy', 'disabledBy', 'revokedBy'] as const;
type ActorKey = (typeof actorKeys)[number];

/** A row whose actor id columns became references: the keys it has, and only those, are replaced. */
export type WithActorRefs<T> = Omit<T, ActorKey> & { [K in ActorKey & keyof T]: ActorRef | null };

/**
 * Replaces each row's actor id columns with the actor's reference, or null once gone; reads users outside RLS.
 * A reference is up to 10 seconds old: another process may have changed or deleted its actor since.
 * @param known - References the caller already holds, e.g. the writer of rows it just created.
 */
export async function withActorRefs<T extends Partial<Record<ActorKey, string | null>>>(
  ctx: DbContext,
  rows: T[],
  known: Iterable<ActorRef> = [],
): Promise<WithActorRefs<T>[]> {
  const refs = new Map<string, ActorRef>();
  for (const ref of known) refs.set(ref.id, ref);
  const missing = new Set<string>();
  for (const row of rows) {
    for (const key of actorKeys) {
      const id = row[key];
      if (typeof id !== 'string' || refs.has(id)) continue;
      const cached = actorRefCache.get(id);
      if (cached) refs.set(id, cached);
      else missing.add(id);
    }
  }
  for (const ref of await findActorRefsByIds(ctx, [...missing])) {
    refs.set(ref.id, ref);
    actorRefCache.set(ref.id, ref);
  }

  return rows.map((row) => {
    const resolved: Record<string, unknown> = { ...row };
    for (const key of actorKeys) {
      if (!(key in row)) continue;
      const id = row[key];
      resolved[key] = typeof id === 'string' ? (refs.get(id) ?? null) : null;
    }
    return resolved as WithActorRefs<T>;
  });
}

/**
 * `withActorRefs` for rows whose `createdBy` is NOT NULL and cascades with its user.
 * @returns The rows with their creator; a row whose creator was deleted after the read is left out.
 */
export async function withCreatorRefs<T extends { createdBy: string }>(
  ctx: DbContext,
  rows: T[],
): Promise<(WithActorRefs<T> & { createdBy: ActorRef })[]> {
  const resolved = await withActorRefs(ctx, rows);
  return resolved.flatMap((row) => (row.createdBy ? [{ ...row, createdBy: row.createdBy }] : []));
}

/** `withActorRefs` for one row. */
export async function withActorRef<T extends Partial<Record<ActorKey, string | null>>>(
  ctx: DbContext,
  row: T,
  known: Iterable<ActorRef> = [],
): Promise<WithActorRefs<T>> {
  const [resolved] = await withActorRefs(ctx, [row], known);
  return resolved;
}

/** The reference of a user row, for a writer the caller already holds. */
export function userActorRef(user: { id: string; name: string; slug: string; thumbnailUrl: string | null }): ActorRef {
  return { id: user.id, kind: 'user', name: user.name, slug: user.slug, thumbnailUrl: user.thumbnailUrl };
}
