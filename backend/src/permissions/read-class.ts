import { createHash } from 'node:crypto';
import { type Access, type ProductEntityType, readGrants } from 'shared';
import type { ActorBinding } from '#/core/context';

/** Read classes of unmasked access, keyed by its `bindings` array: a membership change replaces the array. */
const readClasses = new WeakMap<readonly ActorBinding[], Map<string, string | null>>();

/**
 * The read class of an access in one organization: equal for the same roles there, system role and access scopes.
 * Two accesses of one class get the same answer from a route whose rows carry no field that differs per user.
 * @returns null for an access that reads nothing there, or whose grants name the actor (`own`): its rows are its alone.
 */
export function readClassOf(access: Access<ActorBinding>, entityType: ProductEntityType, organizationId: string): string | null {
  if ('visitor' in access) return null;
  const classes = access.scopes === null ? (readClasses.get(access.bindings) ?? new Map<string, string | null>()) : null;
  const memoKey = `${access.isSystemAdmin}|${organizationId}|${entityType}`;
  const known = classes?.get(memoKey);
  if (known !== undefined) return known;

  const grants = readGrants(access, entityType, organizationId);
  const personal = grants.some(({ condition }) => condition === 'own');
  const roles = access.bindings
    .filter((binding) => binding.organizationId === organizationId)
    .map(({ channelType, channelId, role }) => `${channelType}:${channelId}:${role}`);
  const parts = [String(access.isSystemAdmin === true), access.scopes?.toSorted().join() ?? 'unmasked', roles.sort().join('|')];
  const readClass = grants.length === 0 || personal ? null : createHash('sha256').update(parts.join('\n')).digest('base64url');

  if (classes) readClasses.set(access.bindings, classes.set(memoKey, readClass));
  return readClass;
}
