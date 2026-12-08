import { createHash } from 'node:crypto';
import type { Access, ProductEntityType } from 'shared';
import type { ActorBinding } from '#/core/context';
import { readGrantsOf, readsNothing } from '#/permissions/read-grants';

/** Read classes of unmasked access, by its memberships array: a membership change replaces the array. */
const readClasses = new WeakMap<readonly ActorBinding[], Map<string, string | null>>();

/**
 * The read class of an access for one product type in one organization: equal for two accesses that hold the same
 * roles in the organization, the same system role and the same access scopes, which decide the read grants, and so get the
 * same answer from a route whose rows carry no field that differs per user.
 * @returns null for an access that reads nothing there, or whose grants name the actor (`own`): its rows are its alone.
 */
export function readClassOf(access: Access<ActorBinding>, entityType: ProductEntityType, organizationId: string): string | null {
  if ('visitor' in access) return null;
  const classes = access.scopes === null ? (readClasses.get(access.memberships) ?? new Map<string, string | null>()) : null;
  const memoKey = `${access.isSystemAdmin}|${organizationId}|${entityType}`;
  const known = classes?.get(memoKey);
  if (known !== undefined) return known;

  const grants = readGrantsOf(access, entityType, organizationId);
  const personal = grants !== 'all' && grants.some(({ condition }) => condition === 'own');
  const roles = access.memberships
    .filter((binding) => binding.organizationId === organizationId)
    .map(({ channelType, channelId, role }) => `${channelType}:${channelId}:${role}`);
  const parts = [String(access.isSystemAdmin === true), access.scopes?.toSorted().join() ?? 'unmasked', roles.sort().join('|')];
  const readClass = readsNothing(grants) || personal ? null : createHash('sha256').update(parts.join('\n')).digest('base64url');

  if (classes) readClasses.set(access.memberships, classes.set(memoKey, readClass));
  return readClass;
}
