import { createHash } from 'node:crypto';
import type { Access, ProductEntityType } from 'shared';
import type { ActorBinding } from '#/core/context';
import { resolveCollectionReadFilter } from '#/permissions/collection-scope';

/** Read classes of unmasked access, by its memberships array: a membership change replaces the array. */
const readClasses = new WeakMap<readonly ActorBinding[], Map<string, string | null>>();

/**
 * The read class of an access for one product type in one organization: equal for two accesses that take the same
 * read scope, hold the same roles in the organization, the same system role and the same scope mask, and so get the
 * same answer from a route whose rows carry no field that differs per user.
 * @returns null for an access that reads nothing there, or whose scope names the actor (`own`): its rows are its alone.
 */
export function readClassOf(access: Access<ActorBinding>, entityType: ProductEntityType, organizationId: string): string | null {
  if ('visitor' in access) return null;
  const classes = access.scopes === null ? (readClasses.get(access.memberships) ?? new Map<string, string | null>()) : null;
  const memoKey = `${access.isSystemAdmin}|${organizationId}|${entityType}`;
  const known = classes?.get(memoKey);
  if (known !== undefined) return known;

  const { orgWide, scopes } = resolveCollectionReadFilter(access, entityType, organizationId);
  const personal = scopes.some(({ condition }) => condition === 'own');
  const scopeTexts = orgWide
    ? ['all']
    : scopes.map(({ channelType, channelIds, condition, deeperChannels }) =>
        [channelType, condition ?? '', deeperChannels?.join() ?? '', [...channelIds].sort().join()].join(':'),
      );
  const roles = access.memberships
    .filter((binding) => binding.organizationId === organizationId)
    .map(({ channelType, channelId, role }) => `${channelType}:${channelId}:${role}`);
  const parts = [
    String(access.isSystemAdmin === true),
    access.scopes?.toSorted().join() ?? 'unmasked',
    scopeTexts.sort().join('|'),
    roles.sort().join('|'),
  ];
  const readClass = (!orgWide && scopes.length === 0) || personal ? null : createHash('sha256').update(parts.join('\n')).digest('base64url');

  if (classes) readClasses.set(access.memberships, classes.set(memoKey, readClass));
  return readClass;
}
