// review:flipvanhaaren status:reviewed (2026-12-13, e171e0c8)

import { createHash } from 'node:crypto';
import { benchTenantId, benchUuidPrefix } from '#/utils/bench-identity';

/** The fourth UUID group per id name, kept to refuse two names that hash alike. */
const idGroups = new Map<string, string>();

/** 14 bits of the name's hash under the two variant bits a UUID check asks for. */
function idGroup(name: string): string {
  const known = idGroups.get(name);
  if (known) return known;
  const group = (0x8000 | (createHash('sha256').update(name).digest().readUInt16BE(0) & 0x3fff)).toString(16);
  for (const [other, taken] of idGroups) {
    if (taken === group) throw new Error(`bench ids '${other}' and '${name}' share the UUID group ${group}: rename one`);
  }
  idGroups.set(name, group);
  return group;
}

/**
 * Deterministic id of bench row `index` of `name`, an entity type or a table of your own: the name alone sets its group.
 * @public
 */
export const benchUuid = (name: string, index: number) => `${benchUuidPrefix}${idGroup(name)}-${index.toString(16).padStart(12, '0')}`;

/** Finds every bench id in a table's `id` column, whatever its name: the `cleanupWhere` of a seed whose rows take `benchUuid`. */
export const benchIdsWhere = `id BETWEEN '${benchUuidPrefix}8000-000000000000'::uuid AND '${benchUuidPrefix}bfff-ffffffffffff'::uuid`;

export const totalUsers = 1200;
export const totalAttachments = 500;

export const benchOrgId = benchUuid('organization', 0);
export const benchOrgPath = `/tenants/${benchTenantId}/organizations/${benchOrgId}`;

export const userId = (i: number) => benchUuid('user', i);
export const userEmail = (i: number) => `xbench-user-${String(i).padStart(4, '0')}@xbench.local`;
export const emailId = (i: number) => benchUuid('email', i);
export const sessionId = (i: number) => benchUuid('session', i);
export const sessionToken = (i: number) => `xbench-session-token-${String(i).padStart(12, '0')}`;
export const attachmentId = (i: number) => benchUuid('attachment', i);
