// review:unreviewed

import { createHash } from 'node:crypto';
import { type Access, type ProductEntityType, readGrants } from 'shared';
import type { ActorBinding } from '#/core/context';

/** Memoized permission cache keys for unmasked access, keyed by `bindings` array (membership changes replace the array). */
const permissionCacheKeys = new WeakMap<readonly ActorBinding[], Map<string, string | null>>();

/**
 * Computes a permission cache key for an actor's access in one organization (matching roles and access scopes).
 * Two actors with the same key receive identical responses from routes whose rows do not vary per user.
 * @returns null when the actor has no read access or holds an `own` row condition (rows are actor-specific).
 */
export function permissionCacheKeyOf(access: Access<ActorBinding>, entityType: ProductEntityType, organizationId: string): string | null {
  if ('visitor' in access) return null;
  const cachedByScope = access.scopes === null ? (permissionCacheKeys.get(access.bindings) ?? new Map<string, string | null>()) : null;
  const memoKey = `${organizationId}|${entityType}`;
  const known = cachedByScope?.get(memoKey);
  if (known !== undefined) return known;

  const grants = readGrants(access, entityType, organizationId);
  const personal = grants.some(({ condition }) => condition === 'own');
  const roles = access.bindings
    .filter((binding) => binding.organizationId === organizationId)
    .map(({ channelType, channelId, role }) => `${channelType}:${channelId}:${role}`);
  const parts = [access.scopes?.toSorted().join() ?? 'unmasked', roles.sort().join('|')];
  const cacheKey = grants.length === 0 || personal ? null : createHash('sha256').update(parts.join('\n')).digest('base64url');

  if (cachedByScope) permissionCacheKeys.set(access.bindings, cachedByScope.set(memoKey, cacheKey));
  return cacheKey;
}
