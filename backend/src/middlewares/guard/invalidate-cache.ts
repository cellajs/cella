// review:unreviewed

import { dropCachedApiKeys } from '#/middlewares/guard/api-key-cache';
import { dropArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { dropCachedOrganization } from '#/middlewares/guard/org-cache';
import { dropCachedSessions } from '#/middlewares/guard/session-cache';
import { dropCachedTenant } from '#/middlewares/guard/tenant-cache';
import { dropCachedTokenGrant, dropCachedTokenGrantsInOrganization, dropCachedTokenGrantsOfUser } from '#/middlewares/guard/token-grant-cache';
import { dropCachedActorRef } from '#/modules/actors/actor-refs';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';

/** After a write to the user's row or memberships: sessions carry the row, system role and bindings version. */
const user = (userId: string): void => {
  dropCachedSessions(userId);
  dropCachedTokenGrantsOfUser(userId);
  dropCachedActorRef(userId);
};

/** After an organization's name or settings change, its deletion, or an archive or unarchive of a channel in it. */
const org = (organizationId: string): void => {
  dropCachedOrganization(organizationId);
  dropArchivedChannelIds(organizationId);
};

/** After tenant updates or deletion. */
const tenant = (organizationId: string): void => {
  dropCachedTenant(organizationId);
  dropCachedOrganization(organizationId);
  dropCachedTokenGrantsInOrganization(organizationId);
};

/** After a service account's status or API keys change. */
const serviceAccount = ({ id, organizationId, oauthClientId }: Pick<ServiceAccountModel, 'id' | 'organizationId' | 'oauthClientId'>): void => {
  dropCachedApiKeys(id);
  dropCachedActorRef(id);
  // An installed app: its users' grants in the tenant rest on the installation (`grantRejection`).
  if (oauthClientId) dropCachedTokenGrantsInOrganization(organizationId, oauthClientId);
};

/** After a grant is deleted: the verdicts on the tokens of the user who consented. */
const grant = (userId: string, grantId: string): void => dropCachedTokenGrant(userId, grantId);

/**
 * Drops what a write changed from this process's guard caches; call it once the write commits.
 * A read in flight at the drop stores nothing.
 * Other processes keep an entry until its TTL ends, a minute for an organization: no decision reads more than its id.
 */
export const invalidateCache = { user, org, tenant, serviceAccount, grant };
