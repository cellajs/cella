// review:unreviewed

import { and, eq } from 'drizzle-orm';
import type { GuardVariables } from '#/core/context';
import { baseDb } from '#/db/db';
import { executeNamed } from '#/db/prepared';
import { TTLCache } from '#/lib/ttl-cache';
import { actorsTable } from '#/modules/actors/actors-db';
import { membershipBaseSelect } from '#/modules/memberships/helpers/select';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { undeletedTenantWhere } from '#/modules/memberships/memberships-queries';
import { coalesce } from '#/utils/request-coalescing';

/** An entry serves only its bindings version, which every membership write replaces: the TTL only bounds memory. */
const membershipCache = new TTLCache<{ version: string; memberships: GuardVariables['memberships'] }>({
  maxEntries: 5000,
  defaultTtlMs: 30 * 60_000,
});

/**
 * The user's memberships at the request's bindings version; a list is never cached under a version newer than itself.
 * @returns The memberships, at least as current as the version.
 */
export const loadMemberships = async (userId: string, bindingsVersion: string): Promise<GuardVariables['memberships']> => {
  const cached = membershipCache.get(userId);
  if (cached?.version === bindingsVersion) return cached.memberships;

  return coalesce(`memberships:${userId}:${bindingsVersion}`, async () => {
    const { version, memberships } = await findMemberships(userId);
    if (version !== undefined) membershipCache.set(userId, { version, memberships });
    return memberships;
  });
};

/**
 * The user's memberships in undeleted tenants with the bindings version they hold at, queried in one statement.
 * @returns No `version` when no actor row has the id.
 */
export async function findMemberships(userId: string): Promise<{ version?: string; memberships: GuardVariables['memberships'] }> {
  const query = baseDb
    .select({
      version: actorsTable.bindingsVersion,
      membership: { ...membershipBaseSelect, createdAt: membershipsTable.createdAt, createdBy: membershipsTable.createdBy },
    })
    .from(actorsTable)
    .leftJoin(membershipsTable, and(eq(membershipsTable.userId, actorsTable.id), undeletedTenantWhere(membershipsTable.organizationId)))
    .where(eq(actorsTable.id, userId));
  const rows = await executeNamed(query);

  return { version: rows[0]?.version, memberships: rows.flatMap(({ membership }) => (membership ? [membership] : [])) };
}
