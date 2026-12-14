// review:unreviewed

import type { EntityActionType, EntityType } from '../../types.ts';
import { objectKeys } from '../utils/object-keys.ts';
import type { PolicyMatrix } from './types.ts';

/** The only verbs a key or token can be narrowed to; `write` implies `read`. */
const scopeVerbs = ['read', 'write'] as const;
type ScopeVerb = (typeof scopeVerbs)[number];

/** Entity types a key or token can be narrowed to with both verbs: every type with a policy but people. */
export type AccessScopedEntityType = Exclude<EntityType, 'user'>;

/** `attachment:read`, `task:write`, …: one pair per entity type that carries a policy, and `user:read` for people. */
export type AccessScope = `${AccessScopedEntityType}:${ScopeVerb}` | 'user:read';

export interface AccessScopes {
  /** Every derivable scope, which a token may carry and a route declare; empty only for a config without a policy. */
  all: readonly AccessScope[];
  /** What API keys, consent screens and discovery offer: every scope but `user:read`, kept for LTI tools. */
  offered: readonly AccessScope[];
  /** The scope a key or token needs for an action on an entity type: `read` for reads, `write` for everything else. */
  required: (entityType: AccessScopedEntityType, action: EntityActionType) => AccessScope;
  /** The scopes in a space-separated `scope` value that this vocabulary knows; anything else is dropped. */
  parse: (value: string | undefined | null) => AccessScope[];
  /** Whether `held` holds `scope`: the scope itself, or the `write` scope of its type for a `read` one. */
  covers: (held: readonly AccessScope[], scope: AccessScope) => boolean;
  /**
   * `null` or absent scopes allow every action; a scoped key or token reads people only with `user:read`
   * and never changes them.
   */
  allows: (scopes: readonly AccessScope[] | null | undefined, entityType: EntityType, action: EntityActionType) => boolean;
}

/**
 * One `read` and one `write` scope per type with a policy; a scoped key or token with neither cannot reach that type.
 * People take `user:read` alone: their policy grants only `read`.
 * A key or token still holding a renamed type's old scope fails closed (403, like any denied action).
 */
export const deriveAccessScopes = (policyMatrix: PolicyMatrix): AccessScopes => {
  const types = objectKeys(policyMatrix).filter((type): type is AccessScopedEntityType => type !== 'user');
  const people: AccessScope[] = Object.hasOwn(policyMatrix, 'user') ? ['user:read'] : [];
  const offered: AccessScopes['offered'] = types.flatMap((type) => scopeVerbs.map((verb): AccessScope => `${type}:${verb}`));
  const all: AccessScopes['all'] = [...offered, ...people];
  const known = new Set<string>(all);
  const required: AccessScopes['required'] = (type, action) => `${type}:${action === 'read' ? 'read' : 'write'}`;
  const writeOfRead = new Map(types.map((type): [AccessScope, AccessScope] => [`${type}:read`, `${type}:write`]));
  const covers: AccessScopes['covers'] = (held, scope) => {
    const write = writeOfRead.get(scope);
    return held.includes(scope) || (!!write && held.includes(write));
  };
  return {
    all,
    offered,
    required,
    parse: (value) => (value ?? '').split(' ').filter((scope): scope is AccessScope => known.has(scope)),
    covers,
    allows: (scopes, type, action) => {
      if (scopes == null) return true;
      if (type === 'user') return action === 'read' && scopes.includes('user:read');
      return covers(scopes, required(type, action));
    },
  };
};
